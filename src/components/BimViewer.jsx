import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getToken, getApiBase, isNative } from '../api/client.js';
import { parseBimx } from '../bimx/bimxParser.js';

// 3D-прогулка по объекту: .glb (glTF) или .bimx (формат BIMx, парсится здесь).
// Управление: мышь — вращение, колесо — приближение, правая кнопка — сдвиг.
export default function BimViewer({ path, withAuth = true, format = 'glb' }) {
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

        const finish = (object) => {
          scene.add(object);
          const box = object.userData.fitBox || new THREE.Box3().setFromObject(object);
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
        };

        if (format === 'bimx') {
          const parsed = parseBimx(buf);
          finish(buildBimxObject(parsed));
        } else {
          new GLTFLoader().parse(
            buf,
            '',
            (gltf) => {
              if (!disposed) finish(gltf.scene);
            },
            () => {
              if (!disposed) {
                setError('Не удалось прочитать 3D-модель (нужен формат .glb или .bimx)');
                setLoading(false);
              }
            }
          );
        }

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
  }, [path, withAuth, format]);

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

// Сборка THREE-объекта из разобранного .bimx: единая геометрия с группами
// по элементам; координаты ArchiCAD Z-вверх → поворот на -90° вокруг X.
function buildBimxObject(parsed) {
  const { mesh, materials } = parsed;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));

  const matList = [];
  const matIndex = new Map();
  const indices = [];
  const groups = [];
  const getMaterial = (key) => {
    const existing = matIndex.get(key);
    if (existing !== undefined) return existing;
    const m = (key && materials[key]) || null;
    const sum = m ? m.color[0] + m.color[1] + m.color[2] : 0;
    const col = !m || sum < 0.02 ? [0.72, 0.72, 0.7] : m.color;
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(col[0], col[1], col[2]),
      roughness: 0.85,
      metalness: 0,
      transparent: m ? m.alpha < 0.99 : false,
      opacity: m && m.alpha < 0.99 ? Math.max(0.2, m.alpha) : 1,
      side: THREE.DoubleSide,
    });
    const idx = matList.length;
    matList.push(mat);
    matIndex.set(key, idx);
    return idx;
  };

  const pos = mesh.positions;
  // дом целиком укладывается в десятки метров; «мусорные» вершины дают
  // треугольники с очень длинными рёбрами — отбрасываем их
  const triOk = (a, b, c) => {
    const dx = [pos[a * 3] - pos[b * 3], pos[b * 3] - pos[c * 3], pos[c * 3] - pos[a * 3]];
    const dy = [pos[a * 3 + 1] - pos[b * 3 + 1], pos[b * 3 + 1] - pos[c * 3 + 1], pos[c * 3 + 1] - pos[a * 3 + 1]];
    const dz = [pos[a * 3 + 2] - pos[b * 3 + 2], pos[b * 3 + 2] - pos[c * 3 + 2], pos[c * 3 + 2] - pos[a * 3 + 2]];
    for (let k = 0; k < 3; k++) {
      const e2 = dx[k] * dx[k] + dy[k] * dy[k] + dz[k] * dz[k];
      if (e2 > 1600) return false; // ребро > 40 м
      if (e2 < 1e-10) return false; // вырожденное ребро
    }
    const ux = dx[0], uy = dy[0], uz = dz[0];
    const vx = -dx[1], vy = -dy[1], vz = -dz[1];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    return cx * cx + cy * cy + cz * cz > 1e-10;
  };

  for (const part of mesh.parts) {
    const partGroups = part.groups && part.groups.length
      ? part.groups
      : [{ start: 0, count: part.nT, material: null }];
    for (const g of partGroups) {
      const mi = getMaterial(g.material);
      const start = indices.length;
      const base = g.start * 3;
      for (let t = 0; t < g.count; t++) {
        const i0 = (base + t * 3) | 0;
        const a = part.indices[i0];
        const b = part.indices[i0 + 1];
        const c = part.indices[i0 + 2];
        // вырожденные и «длиннополосные» треугольники пропускаем
        if (!triOk(a, b, c)) continue;
        indices.push(a, b, c);
      }
      const cnt = indices.length - start;
      if (cnt > 0) groups.push({ start, count: cnt, material: mi });
    }
  }

  geo.setIndex(indices);
  for (const g of groups) geo.addGroup(g.start, g.count, g.material);
  const meshObj = new THREE.Mesh(geo, matList.length ? matList : undefined);
  // облако точек по всем вершинам: форма дома видна даже при неполной сетке
  const pointGeo = new THREE.BufferGeometry();
  pointGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(
    pointGeo,
    new THREE.PointsMaterial({ size: 0.05, color: 0x8a8a8a })
  );
  const object = new THREE.Group();
  object.add(meshObj);
  object.add(points);
  object.rotation.x = -Math.PI / 2; // Z-вверх (ArchiCAD) → Y-вверх
  // камера по вершинам реальных треугольников — без «мусорных» выбросов
  const fitBox = new THREE.Box3();
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    const x = pos[v * 3];
    const y = pos[v * 3 + 1];
    const z = pos[v * 3 + 2];
    fitBox.expandByPoint(new THREE.Vector3(x, z, -y)); // с учётом поворота -90°X
  }
  object.userData.fitBox = fitBox.isEmpty() ? undefined : fitBox;
  return object;
}