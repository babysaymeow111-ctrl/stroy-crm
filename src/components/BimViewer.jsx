import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getToken, getApiBase, isNative } from '../api/client.js';

// 3D-прогулка по объекту: модель glTF (.glb, выгрузка из Archicad/BIMx).
// .bimx браузер не рисует — для него отдельная кнопка «открыть в BIMx».
// Управление: мышь — вращение, колесо — приближение, правая кнопка — сдвиг.
export default function BimViewer({ path, withAuth = true }) {
  const mountRef = useRef(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let disposed = false;
    let renderer = null;
    let controls = null;
    let frame = 0;
    let onResize = null;

    const start = async () => {
      try {
        const headers = {};
        if (withAuth && getToken()) headers.Authorization = 'Bearer ' + getToken();
        if (isNative()) headers['X-Client'] = 'android';
        const r = await fetch(getApiBase() + '/api' + path, { headers });
        if (!r.ok) throw new Error('Файл модели не загружен (' + r.status + ')');
        const buf = await r.arrayBuffer();
        if (disposed) return;

        const mount = mountRef.current;
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0xf4f4f0);
        const camera = new THREE.PerspectiveCamera(
          60,
          Math.max(mount.clientWidth, 1) / Math.max(mount.clientHeight, 1),
          0.1,
          5000
        );
        renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        mount.appendChild(renderer.domElement);

        scene.add(new THREE.HemisphereLight(0xffffff, 0x999999, 1.4));
        const dir = new THREE.DirectionalLight(0xffffff, 1.0);
        dir.position.set(1, 2, 1);
        scene.add(dir);
        scene.add(new THREE.GridHelper(40, 40, 0xbbbbbb, 0xe0e0e0));

        new GLTFLoader().parse(
          buf,
          '',
          (gltf) => {
            if (disposed) return;
            scene.add(gltf.scene);
            const box = new THREE.Box3().setFromObject(gltf.scene);
            const size = box.getSize(new THREE.Vector3()).length() || 1;
            const center = box.getCenter(new THREE.Vector3());
            camera.position.set(
              center.x + size * 0.6,
              center.y + size * 0.45,
              center.z + size * 0.6
            );
            camera.near = size / 1000;
            camera.far = size * 20;
            camera.updateProjectionMatrix();
            controls = new OrbitControls(camera, renderer.domElement);
            controls.target.copy(center);
            controls.enableDamping = true;
            controls.update();
            setLoading(false);
            const loop = () => {
              frame = requestAnimationFrame(loop);
              controls.update();
              renderer.render(scene, camera);
            };
            loop();
          },
          () => {
            if (!disposed) {
              setError('Не удалось прочитать 3D-модель (нужен формат .glb)');
              setLoading(false);
            }
          }
        );

        onResize = () => {
          if (!mountRef.current || !renderer) return;
          const w = mountRef.current.clientWidth;
          const h = mountRef.current.clientHeight;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        };
        window.addEventListener('resize', onResize);
      } catch (e) {
        if (!disposed) {
          setError(e.message || 'Ошибка загрузки модели');
          setLoading(false);
        }
      }
    };
    start();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      if (onResize) window.removeEventListener('resize', onResize);
      if (controls) controls.dispose();
      if (renderer) {
        renderer.dispose();
        if (renderer.domElement.parentNode) {
          renderer.domElement.parentNode.removeChild(renderer.domElement);
        }
      }
    };
  }, [path, withAuth]);

  return (
    <div className="bim-viewer">
      <div className="bim-viewer-mount" ref={mountRef} />
      {loading && <div className="bim-viewer-note">Загружаю 3D-модель…</div>}
      {error && <div className="bim-viewer-note bim-viewer-error">{error}</div>}
      {!loading && !error && (
        <div className="bim-viewer-note">
          Прогулка: мышь — вращение, колесо — приближение, правая кнопка — сдвиг
        </div>
      )}
    </div>
  );
}