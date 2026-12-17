// Конвертация Collada (.dae) в бинарный glTF (.glb) — с нуля, без библиотек.
// Поддерживаемое подмножество: геометрия mesh (источники float_array, вершины с
// POSITION/NORMAL/TEXCOORD, triangles/polylists), материалы (phong/lambert/blinn:
// diffuse color/texture, transparency), изображения (base64 или файл рядом),
// иерархия узлов с матрицами/translate/rotate/scale, единицы измерения.
//
// Экспорт: daeToGlb(daeText, texturesDir) -> { glb: ArrayBuffer, warnings: [] }
import { readFileSync } from 'fs';

// ---------- минимальный XML-парсер ----------
function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    const top = stack[stack.length - 1];
    top.text += text.slice(i, lt);
    if (text.startsWith('<?', lt)) {
      i = text.indexOf('?>', lt) + 2;
      continue;
    }
    if (text.startsWith('<!', lt)) {
      i = text.indexOf('>', lt) + 1;
      continue;
    }
    const gt = findTagEnd(text, lt);
    if (gt < 0) break;
    const inner = text.slice(lt + 1, gt);
    if (inner.startsWith('/')) {
      if (stack.length > 1) stack.pop();
      i = gt + 1;
      continue;
    }
    const selfClose = inner.endsWith('/');
    const body = selfClose ? inner.slice(0, -1) : inner;
    const sp = body.search(/[\s]/);
    const name = sp < 0 ? body : body.slice(0, sp);
    const attrs = {};
    if (sp >= 0) {
      const re = /([^\s=]+)\s*=\s*"([^"]*)"|([^\s=]+)\s*=\s*'([^']*)'/g;
      let m;
      while ((m = re.exec(body.slice(sp + 1)))) {
        attrs[m[1] || m[3]] = decodeEntities(m[2] !== undefined ? m[2] : m[4]);
      }
    }
    const el = { name: localName(name), attrs, children: [], text: '' };
    top.children.push(el);
    if (!selfClose) stack.push(el);
    i = gt + 1;
  }
  return root;
}

function findTagEnd(text, lt) {
  // '>' вне кавычек
  let q = null;
  for (let k = lt + 1; k < text.length; k++) {
    const c = text[k];
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '>') return k;
  }
  return -1;
}

function localName(name) {
  const h = name.indexOf(':');
  return h < 0 ? name : name.slice(h + 1);
}

function findAll(node, name, out = []) {
  for (const ch of node.children) {
    if (ch.name === name) out.push(ch);
    findAll(ch, name, out);
  }
  return out;
}
function findChild(node, name) {
  for (const ch of node.children) if (ch.name === name) return ch;
  return null;
}
function textOf(node) {
  let s = node.text || '';
  for (const ch of node.children) s += ch.text || '';
  return s;
}

// ---------- матрицы (column-major, как в glTF) ----------
function mul(a, b) {
  const r = new Array(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let rr = 0; rr < 4; rr++)
      for (let k = 0; k < 4; k++) r[c * 4 + rr] += a[k * 4 + rr] * b[c * 4 + k];
  return r;
}
function identity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
function fromTranslate(t) {
  const m = identity();
  m[12] = t[0] || 0;
  m[13] = t[1] || 0;
  m[14] = t[2] || 0;
  return m;
}
function fromScale(s) {
  const m = identity();
  m[0] = s[0] || 1;
  m[5] = s[1] || 1;
  m[10] = s[2] || 1;
  return m;
}
function fromRotateXYZ(r) {
  // угол в градусах, порядок X→Y→Z
  const cx = Math.cos((r[0] * Math.PI) / 180);
  const sx = Math.sin((r[0] * Math.PI) / 180);
  const cy = Math.cos((r[1] * Math.PI) / 180);
  const sy = Math.sin((r[1] * Math.PI) / 180);
  const cz = Math.cos((r[2] * Math.PI) / 180);
  const sz = Math.sin((r[2] * Math.PI) / 180);
  const rx = [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1];
  const ry = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
  const rz = [cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return mul(mul(rx, ry), rz);
}
const ZUP_TO_YUP = (() => {
  const m = identity();
  const c = Math.cos(-Math.PI / 2);
  const s = Math.sin(-Math.PI / 2);
  // rotX(-90): (x,y,z) -> (x, z, -y)
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  return m;
})();

function nodeMatrix(node) {
  let m = identity();
  for (const ch of node.children) {
    if (ch.name === 'matrix') {
      const v = textOf(ch).trim().split(/[\s,]+/).map(Number);
      if (v.length >= 12 && v.every((x) => isFinite(x))) m = mul(m, v.slice(0, 16).length === 16 ? v : v.slice(0, 12));
    } else if (ch.name === 'translate') {
      const v = textOf(ch).trim().split(/[\s,]+/).map(Number);
      m = mul(m, fromTranslate([v[0], v[1], v[2]]));
    } else if (ch.name === 'scale') {
      const v = textOf(ch).trim().split(/[\s,]+/).map(Number);
      m = mul(m, fromScale([v[0], v[1], v[2]]));
    } else if (ch.name === 'rotate') {
      const v = textOf(ch).trim().split(/[\s,]+/).map(Number);
      m = mul(m, fromRotateXYZ([v[0], v[1], v[2]]));
    }
  }
  return m;
}
function applyMatrix(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}
function applyDir(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
}

// ---------- чтение DAE ----------
export function daeToGlb(daeText, texturesDir = null, opts = {}) {
  const warnings = [];
  const pdoc = parseXml(daeText);
  // parseXml отдаёт псевдо-корень #root; реальное начало — <COLLADA>
  const doc = findChild(pdoc, 'COLLADA') || pdoc;
  let unitMeter = 1;
  const asset = findChild(doc, 'asset');
  const upAxisEl = asset ? findChild(asset, 'up_axis') : null;
  const upAxis = upAxisEl ? textOf(upAxisEl).trim() : 'Y_UP';
  // opts.rotateZup: игнорировать up_axis (для отладки)
  const ROT = opts.rotateZup === false ? identity() : upAxis === 'Z_UP' ? ZUP_TO_YUP : identity();
  for (const u of findAll(doc, 'unit')) {
    const m = parseFloat(u.attrs.meter);
    if (isFinite(m) && m > 0) unitMeter = m;
  }

  const images = {}; // id -> { mime, bytes }
  for (const img of findAll(doc, 'image')) {
    const init = findChild(img, 'init_from');
    if (!init) continue;
    const raw = textOf(init).trim();
    const id = img.attrs.id;
    if (raw.startsWith('data:')) {
      const comma = raw.indexOf(',');
      const meta = raw.slice(5, comma);
      const mime = (meta.split(';')[0] || 'image/png').trim();
      const b64 = raw.slice(comma + 1);
      images[id] = { mime, bytes: Buffer.from(b64, 'base64') };
    } else if (texturesDir) {
      // файл относительно папки DAE ('./textures/x.jpg' и т.п.)
      try {
        const rel = raw.replace(/^file:\/\//, '').replace(/\\/g, '/').replace(/^\.\//, '');
        const p = texturesDir.replace(/\/+$/, '') + '/' + rel;
        images[id] = { mime: guessMime(p), bytes: readFileSync(p) };
      } catch (e) {
        warnings.push('текстура не найдена: ' + raw);
      }
    }
  }

  const effects = {}; // id -> material info
  for (const eff of findAll(doc, 'effect')) {
    const info = { color: [0.8, 0.8, 0.8, 1], texImage: null };
    const prof = findAll(eff, 'profile_COMMON')
      .concat(findAll(eff, 'profile_GLSL'));
    for (const pr of prof) {
      const tech = findChild(pr, 'technique');
      for (const t of findAll(pr, 'phong').concat(findAll(pr, 'lambert'), findAll(pr, 'blinn'))) {
        const diff = findChild(t, 'diffuse');
        if (diff) {
          const col = findChild(diff, 'color');
          const tex = findChild(diff, 'texture');
          if (col) {
            const v = textOf(col).trim().split(/[\s,]+/).map(Number);
            info.color = [v[0] || 0, v[1] || 0, v[2] || 0, v.length > 3 ? v[3] : 1];
          }
          if (tex) info.texImage = tex.attrs.texture;
        }
        const transp = findChild(t, 'transparency');
        if (transp) {
          const c = findChild(transp, 'color');
          if (c) {
            const v = textOf(c).trim().split(/[\s,]+/).map(Number);
            info.color[3] = v.length > 3 ? 1 - v[3] : 1;
          }
        }
      }
    }
    effects[eff.attrs.id] = info;
  }

  const materials = {}; // id -> effect id
  for (const mat of findAll(doc, 'material')) {
    const ie = findChild(mat, 'instance_effect');
    if (ie) materials[mat.attrs.id] = ie.attrs.url;
  }

  // геометрии: id -> данные
  const geometries = {};
  for (const geo of findAll(doc, 'geometry')) {
    const mesh = findChild(geo, 'mesh');
    if (!mesh) continue;
    const sources = {};
    for (const src of findAll(mesh, 'source')) {
      const arr = findChild(src, 'float_array');
      if (!arr) continue;
      const vals = textOf(arr).trim().split(/[\s,]+/).map(Number);
      sources[src.attrs.id] = vals;
    }
    const verts = findChild(mesh, 'vertices');
    if (!verts) continue;
    const inputs = {};
    for (const inp of verts.children) {
      if (inp.name !== 'input') continue;
      const sem = inp.attrs.semantic;
      const src = (inp.attrs.source || '').replace(/^#/, '');
      const set = inp.attrs.semantic === 'TEXCOORD' ? 'TEXCOORD_' + (inp.attrs.set || '0') : sem;
      inputs[set] = { source: sources[src], offset: parseInt(inp.attrs.offset || '0', 10) };
    }
    const vcount = parseInt(verts.attrs.count || '0', 10) || (inputs.POSITION ? inputs.POSITION.source.length / 3 : 0);
    const uv = new Float32Array(vcount * 2);
    let hasUv = false;
    for (let i = 0; i < vcount; i++) {
      const T = inputs.TEXCOORD || inputs.TEXCOORD_0;
      if (T && T.source) {
        hasUv = true;
        uv[i * 2] = T.source[i * 2 + T.offset] || 0;
        uv[i * 2 + 1] = T.source[i * 2 + 1 + T.offset] || 0;
      }
    }
    // примитивы: triangles / polylists; упакованные вершины (vertex+normal индексы)
    const prims = [];
    for (const prim of mesh.children) {
      if (prim.name !== 'triangles' && prim.name !== 'polylists') continue;
      const pinputs = [];
      for (const c of prim.children) {
        if (c.name !== 'input') continue;
        pinputs.push({
          sem: c.attrs.semantic,
          src: (c.attrs.source || '').replace(/^#/, ''),
          off: parseInt(c.attrs.offset || '0', 10),
          size: parseInt(c.attrs.size || '1', 10),
        });
      }
      const per = pinputs.reduce((a, i) => a + i.size, 0) || pinputs.length;
      const vIn = pinputs.find((i) => i.sem === 'VERTEX');
      if (!vIn) continue;
      // ArchiCAD пишет VERTEX-ссылку на «-vertices», которого нет в файле:
      // индексы вершин всё равно ссылаются на массив позиций
      const vSrc = sources[vIn.src] || (inputs.POSITION ? inputs.POSITION.source : null);
      const nIn = pinputs.find((i) => i.sem === 'NORMAL');
      const nSrc = nIn ? sources[nIn.src] : null;
      const pText = textOf(findChild(prim, 'p') || prim).trim();
      const idx = pText.split(/[\s,]+/).map(Number).filter((x) => isFinite(x));
      if (!vSrc) continue;
      const refAt = (k) => idx[k * per + vIn.off];
      const nrefAt = (k) => (nIn ? idx[k * per + nIn.off] : -1);
      const triRefs = [];
      if (prim.name === 'triangles') {
        for (let k = 0; k + 2 < idx.length / per; k += 3) {
          triRefs.push([
            { v: refAt(k), n: nrefAt(k) },
            { v: refAt(k + 1), n: nrefAt(k + 1) },
            { v: refAt(k + 2), n: nrefAt(k + 2) },
          ]);
        }
      } else {
        let group = [];
        const flush = () => {
          for (let k = 0; k + 2 < group.length; k++) {
            triRefs.push([
              { v: group[0].v, n: group[0].n },
              { v: group[k].v, n: group[k].n },
              { v: group[k + 1].v, n: group[k + 1].n },
            ]);
          }
          group = [];
        };
        for (let k = 0; k < idx.length / per; k++) {
          const e = { v: refAt(k), n: nrefAt(k) };
          if (e.v === 0) flush();
          else group.push(e);
        }
        flush();
      }
      if (!triRefs.length) continue;
      const nCorners = triRefs.length * 3;
      const pos = new Float32Array(nCorners * 3);
      const nrm = new Float32Array(nCorners * 3);
      const uvE = hasUv ? new Float32Array(nCorners * 2) : null;
      let c = 0;
      for (const tr of triRefs) {
        const corners = [];
        for (let j = 0; j < 3; j++) {
          const vr = tr[j].v;
          const nr = tr[j].n;
          const x = vSrc[vr * 3] || 0;
          const y = vSrc[vr * 3 + 1] || 0;
          const z = vSrc[vr * 3 + 2] || 0;
          let nx = 0;
          let ny = 0;
          let nz = 0;
          if (nSrc && nr >= 0) {
            nx = nSrc[nr * 3] || 0;
            ny = nSrc[nr * 3 + 1] || 0;
            nz = nSrc[nr * 3 + 2] || 0;
          }
          corners.push([x, y, z, nx, ny, nz, vr]);
        }
        // нормаль грани, если индекс нормали отсутствует
        const [a, b, cc] = corners;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
        const fx = uy * vz - uz * vy;
        const fy = uz * vx - ux * vz;
        const fz = ux * vy - uy * vx;
        const fl = Math.hypot(fx, fy, fz) || 1;
        for (const co of corners) {
          pos[c * 3] = co[0];
          pos[c * 3 + 1] = co[1];
          pos[c * 3 + 2] = co[2];
          const useSrc = co[3] !== 0 || co[4] !== 0 || co[5] !== 0;
          nrm[c * 3] = useSrc ? co[3] : fx / fl;
          nrm[c * 3 + 1] = useSrc ? co[4] : fy / fl;
          nrm[c * 3 + 2] = useSrc ? co[5] : fz / fl;
          if (uvE) {
            uvE[c * 2] = uv[co[6] * 2] || 0;
            uvE[c * 2 + 1] = uv[co[6] * 2 + 1] || 0;
          }
          c++;
        }
      }
      prims.push({ pos, nrm, uv: uvE });
    }
    geometries[geo.attrs.id] = { prims, hasUv };
  }

  // визуальная сцена: узлы → инстансы геометрии с матрицами
  const instances = []; // { geomId, matrix, materialId }
  const scenes = findAll(doc, 'visual_scene');
  const scene = scenes[0];
  if (scene) {
    const visit = (node, parent) => {
      const m = mul(parent, nodeMatrix(node));
      for (const ch of node.children) {
        if (ch.name !== 'node') continue;
        visit(ch, m);
      }
      for (const ig of node.children) {
        if (ig.name !== 'instance_geometry') continue;
        // bind_material вложен внутрь instance_geometry
        let materialId = null;
        for (const ch of ig.children) {
          if (ch.name !== 'bind_material') continue;
          for (const inst of findAll(ch, 'instance_material')) materialId = (inst.attrs.target || '').replace(/^#/, '');
        }
        instances.push({
          geomId: (ig.attrs.url || '').replace(/^#/, ''),
          // up_axis Z_UP → glTF Y-вверх: поворот -90° вокруг X
          matrix: mul(ROT, m),
          materialId,
        });
      }
    };
    for (const ch of scene.children) if (ch.name === 'node') visit(ch, identity());
  }
  // если сцены нет — все геометрии без матриц
  if (!instances.length) {
    for (const gid of Object.keys(geometries)) instances.push({ geomId: gid, matrix: ROT, materialId: null });
  }
  if (process.env.DAE_DEBUG) {
    console.log('geometries:', Object.keys(geometries).length, 'instances:', instances.length);
    const g0 = Object.values(geometries)[0];
    if (g0) console.log('g0 prims:', g0.prims.length, 'corners0:', g0.prims[0] && g0.prims[0].pos.length / 3, 'hasUv:', g0.hasUv);
    console.log('inst0:', JSON.stringify(instances[0] && { geomId: instances[0].geomId, mat: instances[0].materialId }));
  }

  // ---------- сборка glTF ----------
  const gltf = {
    asset: { version: '2.0', generator: 'stroy-crm dae2glb' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
    materials: [],
    textures: [],
    images: [],
  };
  const chunks = [];
  let byteLength = 0;
  const addBufferView = (buf, target) => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      byteLength += pad;
    }
    const view = { buffer: 0, byteOffset: byteLength, byteLength: buf.length };
    if (target) view.target = target;
    chunks.push(buf);
    byteLength += buf.length;
    gltf.bufferViews.push(view);
    return gltf.bufferViews.length - 1;
  };
  const addAccessor = (arr, componentType, type, minMax) => {
    const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    const view = addBufferView(buf, componentType === 5125 ? 34963 : 34962);
    const acc = { bufferView: view, componentType, count: arr.length / (type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1), type };
    if (minMax) {
      acc.min = minMax.min;
      acc.max = minMax.max;
    }
    gltf.accessors.push(acc);
    return gltf.accessors.length - 1;
  };

  const matCache = new Map();
  const texCache = new Map();
  // текстуру подключаем только если в файле есть UV-координаты
  const anyUv = Object.values(geometries).some((g) => g.prims.some((p) => p.uv));

  // внешние стены одним цветом: тонкие по X/Y стены длиной от 1.5 м
  // на периметре площадки, начинающиеся у уровня земли
  const extWalls = new Set();
  {
    const boxes = new Map();
    let fx0 = 1e9;
    let fx1 = -1e9;
    let fy0 = 1e9;
    let fy1 = -1e9;
    for (const [gid, g] of Object.entries(geometries)) {
      const b = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
      for (const p of g.prims)
        for (let i = 0; i < p.pos.length; i++) {
          const k = i % 3;
          b.min[k] = Math.min(b.min[k], p.pos[i]);
          b.max[k] = Math.max(b.max[k], p.pos[i]);
        }
      boxes.set(gid, b);
      fx0 = Math.min(fx0, b.min[0]);
      fx1 = Math.max(fx1, b.max[0]);
      fy0 = Math.min(fy0, b.min[1]);
      fy1 = Math.max(fy1, b.max[1]);
    }
    for (const [gid, b] of boxes) {
      const thX = b.max[0] - b.min[0];
      const thY = b.max[1] - b.min[1];
      const thin = thX <= 0.35 ? 'X' : thY <= 0.35 ? 'Y' : null;
      if (!thin) continue;
      const len = thin === 'X' ? thY : thX;
      if (len < 1.5) continue;
      if (b.min[2] > 1.0) continue;
      const border =
        b.min[0] <= fx0 + 0.6 || b.max[0] >= fx1 - 0.6 || b.min[1] <= fy0 + 0.6 || b.max[1] >= fy1 - 0.6;
      if (border) extWalls.add(gid);
    }
  }
  let extMatIdx = -1;

  for (const inst of instances) {
    const geo = geometries[inst.geomId];
    if (!geo || !geo.prims.length) continue;
    const primitives = [];
    for (const prim of geo.prims) {
      if (!prim.pos.length) continue;
      const pos = new Float32Array(prim.pos.length);
      const nrm = new Float32Array(prim.nrm.length);
      const min = [1e9, 1e9, 1e9];
      const max = [-1e9, -1e9, -1e9];
      for (let i = 0; i < prim.pos.length / 3; i++) {
        const v = applyMatrix(inst.matrix, prim.pos[i * 3] * unitMeter, prim.pos[i * 3 + 1] * unitMeter, prim.pos[i * 3 + 2] * unitMeter);
        pos[i * 3] = v[0];
        pos[i * 3 + 1] = v[1];
        pos[i * 3 + 2] = v[2];
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], v[k]);
          max[k] = Math.max(max[k], v[k]);
        }
        const nv = applyDir(inst.matrix, prim.nrm[i * 3], prim.nrm[i * 3 + 1], prim.nrm[i * 3 + 2]);
        const l = Math.hypot(nv[0], nv[1], nv[2]) || 1;
        nrm[i * 3] = nv[0] / l;
        nrm[i * 3 + 1] = nv[1] / l;
        nrm[i * 3 + 2] = nv[2] / l;
      }
      const attrs = { POSITION: addAccessor(pos, 5126, 'VEC3', { min, max }), NORMAL: addAccessor(nrm, 5126, 'VEC3') };
      if (prim.uv) attrs.TEXCOORD_0 = addAccessor(prim.uv, 5126, 'VEC2');

      // материал: внешние стены — единый цвет штукатурки
      let matIdx = 0;
    if (extWalls.has(inst.geomId)) {
      if (extMatIdx < 0) {
        gltf.materials.push({
          doubleSided: true,
          pbrMetallicRoughness: {
            baseColorFactor: [0.77, 0.66, 0.37, 1],
            metallicFactor: 0,
            roughnessFactor: 0.9,
          },
        });
        extMatIdx = gltf.materials.length - 1;
      }
      matIdx = extMatIdx;
    } else if (inst.materialId && materials[inst.materialId]) {
      const eff = effects[materials[inst.materialId].replace(/^#/, '')];
      const key = materials[inst.materialId];
      if (!matCache.has(key)) {
        const gm = {
          doubleSided: true,
          pbrMetallicRoughness: {
            baseColorFactor: eff ? [...eff.color] : [0.8, 0.8, 0.8, 1],
            metallicFactor: 0,
            roughnessFactor: 0.85,
          },
        };
        if (eff && eff.texImage && anyUv) {
          const img = images[eff.texImage];
          if (img) {
            if (!texCache.has(eff.texImage)) {
              const view = addBufferView(img.bytes);
              const imageAcc = { bufferView: view, mimeType: img.mime };
              gltf.images.push(imageAcc);
              gltf.textures.push({ source: gltf.images.length - 1 });
              texCache.set(eff.texImage, gltf.textures.length - 1);
            }
            gm.pbrMetallicRoughness.baseColorTexture = { index: texCache.get(eff.texImage) };
            gm.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1];
            if (eff.color[3] < 1) {
              gm.alphaMode = 'BLEND';
            }
          } else warnings.push('текстура материала отсутствует: ' + eff.texImage);
        }
        gltf.materials.push(gm);
        matCache.set(key, gltf.materials.length - 1);
      }
      matIdx = matCache.get(key);
    } else {
      const key = '__default__';
      if (!matCache.has(key)) {
        gltf.materials.push({
          doubleSided: true,
          pbrMetallicRoughness: {
            baseColorFactor: [0.75, 0.75, 0.72, 1],
            metallicFactor: 0,
            roughnessFactor: 0.85,
          },
        });
        matCache.set(key, gltf.materials.length - 1);
      }
      matIdx = matCache.get(key);
    }

      primitives.push({ attributes: attrs, material: matIdx, mode: 4 });
    }
    if (!primitives.length) continue;
    gltf.meshes.push({ primitives });
    gltf.nodes.push({ mesh: gltf.meshes.length - 1, name: inst.geomId });
    gltf.scenes[0].nodes.push(gltf.nodes.length - 1);
  }

  if (!gltf.meshes.length) throw new Error('В .dae не найдено ни одной геометрии');

  const bin = Buffer.concat(chunks);
  gltf.buffers.push({ byteLength: bin.length });
  const jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const out = Buffer.alloc(total);
  let o = 0;
  out.write('glTF', o); o += 4;
  out.writeUInt32LE(2, o); o += 4;
  out.writeUInt32LE(total, o); o += 4;
  out.writeUInt32LE(jsonChunk.length, o); o += 4;
  out.writeUInt32LE(0x4e4f534a, o); o += 4;
  jsonChunk.copy(out, o); o += jsonChunk.length;
  out.writeUInt32LE(binChunk.length, o); o += 4;
  out.writeUInt32LE(0x004e4942, o); o += 4;
  binChunk.copy(out, o);
  return { glb: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength), warnings };
}

function guessMime(p) {
  if (/\.jpe?g$/i.test(p)) return 'image/jpeg';
  if (/\.tga$/i.test(p)) return 'image/tga';
  return 'image/png';
}