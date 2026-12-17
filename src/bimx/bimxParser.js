// Парсер файлов BIMx (.bimx) — порт реверс-инжиниринга piclez/bimx2blender
// (формат BIMx 2.0, ArchiCAD 27) на JavaScript.
// Конвейер: KPXB-контейнер → QuickLZ-декомпрессия сцены → геометрия +
// таблицы материалов и текстур (DXT1). Формат описан в FORMAT.md репозитория.

// ---------- QuickLZ 1.4.1, уровень 3 (декомпрессия) ----------

const BITLUT = [4, 0, 1, 0, 2, 0, 1, 0, 3, 0, 1, 0, 2, 0, 1, 0];

function readLe(src, i, n) {
  let v = 0;
  for (let k = n - 1; k >= 0; k--) v = (v * 256) + src[i + k];
  return v >>> 0;
}

// Декомпрессия кадра QuickLZ (уровни 1 и 3) в общий выходной буфер.
// Состояние (хеш-таблица, last_hashed) общее для потока кадров — как
// QLZ_STREAMING_BUFFER в оригинале: совпадения могут ссылаться на
// предыдущие кадры.
function qlzDecompressFrame(src, srcStart, dstBuf, dstStart, size, level, state) {
  let src_i = srcStart;
  let dst = dstStart;
  let cwordVal = 1;
  let fetch = 0;
  const hashtable = state.hashtable;
  const lastMatchstart = dstStart + size - 1 - 6 - 4;

  for (;;) {
    if (cwordVal === 1) {
      cwordVal = readLe(src, src_i, 4);
      src_i += 4;
      if (dst <= lastMatchstart) {
        fetch = level === 1 ? readLe(src, src_i, 3) : readLe(src, src_i, 4);
      }
    }

    if ((cwordVal & 1) === 1) {
      // совпадение
      let matchlen;
      let off2;
      cwordVal = cwordVal >>> 1;
      if (level === 1) {
        const hash = (fetch >>> 4) & 0xfff;
        off2 = hashtable[hash];
        if ((fetch & 0xf) !== 0) {
          matchlen = (fetch & 0xf) + 2;
          src_i += 2;
        } else {
          matchlen = src[src_i + 2];
          src_i += 3;
        }
      } else {
        let offset;
        if ((fetch & 3) === 0) {
          offset = (fetch & 0xff) >> 2;
          matchlen = 3;
          src_i += 1;
        } else if ((fetch & 2) === 0) {
          offset = (fetch & 0xffff) >> 2;
          matchlen = 3;
          src_i += 2;
        } else if ((fetch & 1) === 0) {
          offset = (fetch & 0xffff) >> 6;
          matchlen = ((fetch >>> 2) & 15) + 3;
          src_i += 2;
        } else if ((fetch & 127) !== 3) {
          offset = (fetch >>> 7) & 0x1ffff;
          matchlen = ((fetch >>> 2) & 0x1f) + 2;
          src_i += 3;
        } else {
          offset = fetch >>> 15;
          matchlen = ((fetch >>> 7) & 255) + 3;
          src_i += 4;
        }
        off2 = dst - offset;
      }
      for (let m = 0; m < matchlen; m++) dstBuf[dst + m] = dstBuf[off2 + m];
      dst += matchlen;

      if (level === 1) {
        let f = readLe(dstBuf, state.lastHashed + 1, 3);
        while (state.lastHashed < dst - matchlen) {
          state.lastHashed++;
          const h = ((f >>> 12) ^ f) & 4095;
          hashtable[h] = state.lastHashed;
          f = ((f >>> 8) & 0xffff) | (dstBuf[state.lastHashed + 3] << 16);
        }
        fetch = readLe(src, src_i, 3);
      } else {
        fetch = readLe(src, src_i, 4);
      }
      state.lastHashed = dst - 1;
    } else {
      // литералы
      if (dst <= lastMatchstart) {
        const n = BITLUT[cwordVal & 0xf];
        for (let k = 0; k < n; k++) dstBuf[dst + k] = src[src_i + k];
        dst += n;
        src_i += n;
        cwordVal = cwordVal >>> n;

        if (level === 1) {
          let f = readLe(dstBuf, state.lastHashed + 1, 3);
          while (state.lastHashed < dst - 3) {
            state.lastHashed++;
            const h = ((f >>> 12) ^ f) & 4095;
            hashtable[h] = state.lastHashed;
            f = readLe(dstBuf, state.lastHashed, 3);
          }
          fetch = ((fetch >> 8) & 0xffff) | (src[src_i + 2] << 16);
        } else {
          fetch =
            ((fetch >> 8) & 0xffff) |
            ((src[src_i + 2] << 16) >>> 0) |
            (src[src_i + 3] << 24);
        }
      } else {
        // хвост потока: по байту до конца буфера
        const lastByte = dstStart + size - 1;
        while (dst <= lastByte) {
          if (cwordVal === 1) {
            src_i += 4;
            cwordVal = 0x80000000;
          }
          dstBuf[dst] = src[src_i];
          dst++;
          src_i++;
          cwordVal = cwordVal >>> 1;
        }
        return dst;
      }
    }
  }
}

// ---------- поиск подпоследовательностей байтов ----------

function findAll(hay, needle, from) {
  const out = [];
  let i = from;
  while (i >= 0) {
    let j = -1;
    for (let k = i; k + needle.length <= hay.length; k++) {
      let ok = true;
      for (let m = 0; m < needle.length; m++) {
        if (hay[k + m] !== needle[m]) { ok = false; break; }
      }
      if (ok) { j = k; break; }
    }
    if (j < 0) break;
    out.push(j);
    i = j + 1;
  }
  return out;
}

const hexOf = (u8, p, n) => {
  let s = '';
  for (let i = 0; i < n; i++) s += u8[p + i].toString(16).padStart(2, '0');
  return s;
};

// ---------- контейнер KPXB ----------

function unpackContainer(u8) {
  const n = u8.length;
  if (hexOf(u8, n - 4, 4) !== '4b505842') throw new Error('Файл не контейнер BIMx (KPXB)');
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const count = view.getUint32(n - 16, true);
  const dirsize = view.getUint32(n - 12, true);
  let pos = n - 16 - dirsize;
  const files = {};
  while (pos < n - 16) {
    const nlen = view.getUint32(pos, true);
    pos += 4;
    const name = new TextDecoder().decode(u8.subarray(pos, pos + nlen));
    pos += nlen + 8;
    const lo = view.getUint32(pos, true);
    const hi = view.getUint32(pos + 4, true);
    const size = lo + hi * 4294967296;
    const olo = view.getUint32(pos + 8, true);
    const ohi = view.getUint32(pos + 12, true);
    const off = olo + ohi * 4294967296;
    pos += 16 + 40;
    files[name] = { off, size };
  }
  return { files, count };
}

// ---------- сцена .sda ----------

const GEOM_GUID = Uint8Array.from(
  [0xe0, 0x91, 0x39, 0x08, 0xc3, 0xf8, 0xe3, 0xaa, 0x2e, 0x43, 0x3d, 0x60, 0xf5, 0xc2, 0xf6, 0x4c]
);
const TEX_CLASS = Uint8Array.from(
  [0x8f, 0xe7, 0x62, 0x46, 0x8c, 0xba, 0x70, 0xa1, 0x91, 0x4b, 0x7c, 0xb0, 0x6e, 0xd8, 0xa0, 0xa3]
);

// В файлах ArchiCAD 29+ цепочка кадров начинается не сразу после
// заголовка ADS. — ищем начало, где цепочка покрывает область до таблиц.
function findFrameChain(sda, limit) {
  const view = new DataView(sda.buffer, sda.byteOffset, sda.byteLength);
  const frameAt = (p) => {
    if (p + 9 > sda.length) return null;
    const flags = sda[p];
    if ((flags & 1) === 0 || (flags & 2) === 0) return null;
    const ll = (flags >> 2) & 3;
    const cs = view.getUint32(p + 1, true);
    const ds = view.getUint32(p + 5, true);
    if (!(cs >= 9 && cs <= sda.length) || !(ds > 0 && ds <= 1048576)) return null;
    if (p + cs > sda.length) return null;
    return { pos: p, cs, ds, level: ll === 3 ? 3 : 1 };
  };
  for (let p = 16; p < limit - 9; p++) {
    const first = frameAt(p);
    if (!first) continue;
    let q = p;
    let frames = 0;
    let total = 0;
    while (q < limit) {
      const g = frameAt(q);
      if (!g) break;
      q += g.cs;
      total += g.ds;
      frames++;
    }
    if (frames > 2 && q >= limit - 64) {
      const list = [];
      q = p;
      while (q < limit) {
        const g = frameAt(q);
        if (!g) break;
        list.push(g);
        q += g.cs;
      }
      return { frames: list, total };
    }
  }
  return null;
}

function decompressSda(sda) {
  if (hexOf(sda, 0, 4) !== '4144532e') throw new Error('Не сцена SDA (ADS.)');
  const metaOff =
    new DataView(sda.buffer, sda.byteOffset, sda.byteLength).getUint32(8, true) +
    new DataView(sda.buffer, sda.byteOffset, sda.byteLength).getUint32(12, true) * 4294967296;
  const limit = metaOff > 16 && metaOff < sda.length ? metaOff : sda.length;
  const chain = findFrameChain(sda, limit);
  if (!chain) throw new Error('Не найдена цепочка сжатых кадров в сцене');
  const stream = new Uint8Array(chain.total);
  const state = { hashtable: new Int32Array(4096) };
  let out = 0;
  for (const f of chain.frames) {
    state.lastHashed = -1; // как в оригинале: локально на кадр
    qlzDecompressFrame(sda, f.pos + 9, stream, out, f.ds, f.level, state);
    out += f.ds;
  }
  return stream;
}

function halfToFloat(h) {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : (s ? -1 : 1) * Infinity;
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

// ArchiCAD 29 не пишет якорь geometry-class GUID — ищем меши по паттерну
// вершин в потоке: 20 байт (f32 xyz, u8 нормаль, pad=0, f16 uv). Индексы
// глобальные (ссылаются на всех вершин потока), поэтому два прохода:
// сначала собираем все вершинные острова, потом индексы после каждого.
function scanMeshes(stream) {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const isVert = (p) => {
    if (p + 20 > stream.length) return false;
    if (stream[p + 15] !== 0) return false;
    for (let k = 0; k < 3; k++) {
      const x = view.getFloat32(p + k * 4, true);
      if (!isFinite(x) || Math.abs(x) > 1000) return false;
    }
    // нормаль: хотя бы одна компоненто close к ±1 (стены/перекрытия)
    const nx = (stream[p + 12] - 128) / 127;
    const ny = (stream[p + 13] - 128) / 127;
    const nz = (stream[p + 14] - 128) / 127;
    const mx = Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz));
    if (mx < 0.7) return false;
    // uv: конечные и разумного размера (0 допустим — планарная развёртка)
    for (let k = 0; k < 2; k++) {
      const h = view.getUint16(p + 16 + k * 2, true);
      const e = (h & 0x7c00) >> 10;
      if (e === 31) return false;
      const u = halfToFloat(h);
      if (!isFinite(u) || Math.abs(u) > 200) return false;
    }
    return true;
  };
  const runs = [];
  let p = 0;
  while (p + 20 <= stream.length) {
    if (!isVert(p)) {
      p++;
      continue;
    }
    let nV = 0;
    while (isVert(p + nV * 20)) nV++;
    runs.push([p, nV]);
    p += nV * 20;
  }
  let total = 0;
  for (const [, c] of runs) total += c;
  if (!total) return [];
  // общий буфер вершин
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const meshes = [];
  let vOff = 0;
  for (const [rp, nV] of runs) {
    for (let i = 0; i < nV; i++) {
      const q = rp + i * 20;
      positions[(vOff + i) * 3] = view.getFloat32(q, true);
      positions[(vOff + i) * 3 + 1] = view.getFloat32(q + 4, true);
      positions[(vOff + i) * 3 + 2] = view.getFloat32(q + 8, true);
      normals[(vOff + i) * 3] = (stream[q + 12] - 128) / 127;
      normals[(vOff + i) * 3 + 1] = (stream[q + 13] - 128) / 127;
      normals[(vOff + i) * 3 + 2] = (stream[q + 14] - 128) / 127;
      uvs[(vOff + i) * 2] = halfToFloat(view.getUint16(q + 16, true));
      uvs[(vOff + i) * 2 + 1] = 1 - halfToFloat(view.getUint16(q + 18, true));
    }
    vOff += nV;
  }
  // блоки индексов лежат отдельными u16-рангами по всему потоку;
  // подряд идущие значения (v, v+1, v+2, …) — три-стрипы
  const blocks = [];
  let o = 0;
  while (o + 6 <= stream.length) {
    if (view.getUint16(o, true) < total) {
      let n = 0;
      while (o + n * 2 + 2 <= stream.length && view.getUint16(o + n * 2, true) < total) n++;
      if (n >= 24) blocks.push([o, n]);
      o += n * 2;
    } else o++;
  }
  for (const [bo, bn] of blocks) {
    const seq = new Uint16Array(bn);
    for (let i = 0; i < bn; i++) seq[i] = view.getUint16(bo + i * 2, true);
    let consec = 0;
    for (let i = 0; i + 1 < bn; i++) if (seq[i + 1] === seq[i] + 1) consec++;
    const out = [];
    if (bn - 2 > 0 && consec / (bn - 1) > 0.6) {
      for (let k = 0; k + 2 < bn; k++) {
        if (k % 2 === 0) out.push(seq[k], seq[k + 1], seq[k + 2]);
        else out.push(seq[k + 2], seq[k + 1], seq[k]);
      }
    } else {
      for (let k = 0; k + 2 < bn; k += 3) out.push(seq[k], seq[k + 1], seq[k + 2]);
    }
    if (out.length >= 3) {
      meshes.push({ j: bo, vOffset: 0, nV: total, nT: out.length / 3, indices: new Uint32Array(out) });
    }
  }
  if (!meshes.length) return [];
  return [
    {
      j: 0,
      vOffset: 0,
      nV: total,
      nT: meshes.reduce((a, m) => a + m.nT, 0),
      indices: null,
      positions,
      normals,
      uvs,
      parts: meshes,
    },
  ];
}

function parseScene(sda, stream) {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const locs = findAll(sda, GEOM_GUID, Math.max(0, sda.length - 200000));
  const meshes = [];
  for (const j of locs) {
    if (j - 12 < 0) continue;
    const nV = view.getUint32(j - 12, true);
    const nT = view.getUint32(j - 8, true);
    const nE = view.getUint32(j - 4, true);
    const off = view.getUint32(j + 16, true) + view.getUint32(j + 24, true) * 4294967296;
    const size = nV * 20 + nT * 6 + nE * 4;
    if (!(nV > 0 && nV <= 65535) || off + size > stream.length) continue;
    const idxStart = off + nV * 20;
    const indices = new Uint32Array(nT * 3);
    let bad = false;
    for (let t = 0; t < nT * 3; t++) {
      const v = view.getUint16(idxStart + t * 2, true);
      if (v >= nV) { bad = true; break; }
      indices[t] = v;
    }
    if (bad) continue;
    // геометрия вершин
    const positions = new Float32Array(nV * 3);
    const normals = new Float32Array(nV * 3);
    const uvs = new Float32Array(nV * 2);
    const sv = new DataView(stream.buffer, stream.byteOffset + off, nV * 20);
    for (let i = 0; i < nV; i++) {
      const p = i * 20;
      positions[i * 3] = sv.getFloat32(p, true);
      positions[i * 3 + 1] = sv.getFloat32(p + 4, true);
      positions[i * 3 + 2] = sv.getFloat32(p + 8, true);
      normals[i * 3] = (stream[off + p + 12] - 128) / 127;
      normals[i * 3 + 1] = (stream[off + p + 13] - 128) / 127;
      normals[i * 3 + 2] = (stream[off + p + 14] - 128) / 127;
      uvs[i * 2] = halfToFloat(view.getUint16(off + p + 16, true));
      uvs[i * 2 + 1] = 1 - halfToFloat(view.getUint16(off + p + 18, true));
    }
    meshes.push({ j, nV, nT, positions, normals, uvs, indices });
  }
  // ArchiCAD 29: якорей нет — ищем геометрию напрямую в потоке
  let partList;
  let combined = null;
  if (meshes.length) {
    partList = meshes;
  } else {
    const comb = scanMeshes(stream);
    if (!comb.length) return [];
    combined = comb[0];
    partList = combined.parts;
  }
  if (!partList.length) return [];
  let total = 0;
  let triTotal = 0;
  for (const pm of partList) {
    total += pm.nV;
    triTotal += pm.nT;
  }
  let positions;
  let normals;
  let uvs;
  if (combined) {
    positions = combined.positions;
    normals = combined.normals;
    uvs = combined.uvs;
  } else {
    positions = new Float32Array(total * 3);
    normals = new Float32Array(total * 3);
    uvs = new Float32Array(total * 2);
    let vOff = 0;
    for (const pm of partList) {
      positions.set(pm.positions, vOff * 3);
      normals.set(pm.normals, vOff * 3);
      uvs.set(pm.uvs, vOff * 2);
      for (let i = 0; i < pm.indices.length; i++) pm.indices[i] += vOff;
      vOff += pm.nV;
    }
  }
  let vOff = 0;
  for (const pm of partList) {
    pm.vOffset = vOff;
    vOff += pm.nV;
  }
  return [{ positions, normals, uvs, parts: partList, nV: total, nT: triTotal }];
}

// ---------- таблицы текстур и материалов ----------

function parseTextureTable(sda) {
  const entries = findAll(sda, TEX_CLASS, Math.max(0, sda.length - 200000));
  if (!entries.length) return { groups: [], tableStart: 16 };
  const runs = [];
  let cur = [entries[0]];
  for (let i = 0; i < entries.length - 1; i++) {
    if (entries[i + 1] - entries[i] === 26) cur.push(entries[i + 1]);
    else { runs.push(cur); cur = [entries[i + 1]]; }
  }
  runs.push(cur);
  const view = new DataView(sda.buffer, sda.byteOffset, sda.byteLength);
  const groups = [];
  for (const run of runs) {
    const dimsAt = run[0] - 2 - 28;
    if (dimsAt < 16) continue;
    const guid = hexOf(sda, dimsAt - 16, 16);
    const w = view.getUint32(dimsAt + 4, true);
    const h = view.getUint32(dimsAt + 8, true);
    const ents = run.map((e) => ({ tag: sda[e - 2], off: view.getUint32(e + 16, true) + view.getUint32(e + 20, true) * 4294967296 }));
    if (w > 0 && h > 0) groups.push({ guid, w, h, ents });
  }
  return { groups, tableStart: entries[entries.length - 1] + 16 + 8 };
}

// DXT1 в режиме «всегда 4 цвета», как в тегах 0x16
function decodeDxt1(u8, off, w, h) {
  const rgba = new Uint8Array(w * h * 4);
  let pos = off;
  const expand = (c) => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
  for (let by = 0; by < h / 4; by++) {
    for (let bx = 0; bx < w / 4; bx++) {
      const c0 = u8[pos] | (u8[pos + 1] << 8);
      const c1 = u8[pos + 2] | (u8[pos + 3] << 8);
      const bits = u8[pos + 4] | (u8[pos + 5] << 8) | (u8[pos + 6] << 16) | (u8[pos + 7] << 24);
      pos += 8;
      const [r0, g0, b0] = expand(c0);
      const [r1, g1, b1] = expand(c1);
      const pal = [
        [r0, g0, b0],
        [r1, g1, b1],
        [(2 * r0 + r1) / 3, (2 * g0 + g1) / 3, (2 * b0 + b1) / 3],
        [(r0 + 2 * r1) / 3, (g0 + 2 * g1) / 3, (b0 + 2 * b1) / 3],
      ];
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const sel = (bits >>> ((py * 4 + px) * 2)) & 3;
          const o = (((by * 4 + py) * w) + bx * 4 + px) * 4;
          rgba[o] = pal[sel][0];
          rgba[o + 1] = pal[sel][1];
          rgba[o + 2] = pal[sel][2];
          rgba[o + 3] = 255;
        }
      }
    }
  }
  return rgba;
}

function parseTextures(sda, groups) {
  const texes = [];
  for (const g of groups) {
    const e = g.ents.find((x) => x.tag === 0x16);
    if (!e) continue;
    try {
      const bytes = g.w * g.h / 2;
      if (e.off + 2 + bytes > sda.length) continue;
      const rgba = decodeDxt1(sda, e.off + 2, g.w, g.h);
      texes.push({ guid: g.guid, w: g.w, h: g.h, rgba });
    } catch {
      /* пропускаем битые текстуры */
    }
  }
  return texes;
}

function parseMaterials(sda, tableStart, texGuids) {
  const view = new DataView(sda.buffer, sda.byteOffset, sda.byteLength);
  const colorsOk = (p) => {
    if (p + 94 > sda.length) return false;
    for (let i = 0; i < 3; i++) {
      const x = view.getFloat32(p + 16 + i * 4, true);
      if (!(x >= 0 && x <= 1.0001)) return false;
    }
    return true;
  };
  const runLen = (cand) => {
    let n = 0;
    while (cand + 94 <= sda.length && colorsOk(cand)) { n++; cand += 94; }
    return n;
  };
  // в AC29 таблицу текстур может не быть — ищем начало таблицы материалов
  // сканированием всего хвоста на самую длинную цепочку 94-байтных записей
  let start = tableStart;
  let best = -1;
  const scanFrom = Math.max(16, tableStart);
  for (let c = scanFrom; c < Math.min(scanFrom + 8192, sda.length - 94); c++) {
    const n = runLen(c);
    if (n > best) { best = n; start = c; }
  }
  const mats = {};
  let p = start;
  while (colorsOk(p)) {
    const guid = hexOf(sda, p, 16);
    const f = [];
    for (let i = 0; i < 14; i++) f.push(view.getFloat32(p + 16 + i * 4, true));
    const texref = hexOf(sda, p + 78, 16);
    mats[guid] = {
      color: [f[0], f[1], f[2]],
      alpha: 1 - Math.max(0, Math.min(1, f[12])),
      texture: texGuids.includes(texref) ? texref : null,
    };
    p += 94;
  }
  return mats;
}

// материалы привязываются к мешам: секция слотов сериализуется перед
// маркером СЛЕДУЮЩЕЙ записи
function bindMaterials(sda, meshes, mats) {
  const view = new DataView(sda.buffer, sda.byteOffset, sda.byteLength);
  const ordered = [...meshes].sort((a, b) => a.j - b.j);
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const jprev = i > 0 ? ordered[i - 1].j : ordered[ordered.length - 1].j;
    const jcur = m.j;
    let slots = null;
    const lim = Math.min(jcur - 44, sda.length - 20);
    for (let q = jprev + 108; q < lim; q += 4) {
      const z = view.getUint32(q, true);
      const one = view.getUint32(q + 4, true) + view.getUint32(q + 8, true) * 4294967296;
      const x = view.getUint32(q + 12, true);
      if (z !== 0 || one !== 1 || x < 1 || x > 8) continue;
      if (q + 20 + x * 24 > sda.length) continue;
      const cand = [];
      let good = true;
      for (let s = 0; s < x; s++) {
        const g = hexOf(sda, q + 20 + s * 24, 16);
        const cnt = view.getUint32(q + 40 + s * 24, true);
        if (!mats[g]) { good = false; break; }
        cand.push({ g, cnt });
      }
      if (good && cand.reduce((a, c) => a + c.cnt, 0) === m.nT) { slots = cand; break; }
    }
    if (!slots) {
      let g = null;
      const lim2 = Math.min(jcur - 16, sda.length - 16);
      for (let q = jprev + 108; q < lim2; q += 4) {
        if (mats[hexOf(sda, q, 16)]) { g = hexOf(sda, q, 16); break; }
      }
      if (!g) {
        const keys = Object.keys(mats);
        g = keys.length ? keys[0] : null;
      }
      slots = [{ g, cnt: m.nT }];
    }
    // группы треугольников для three.js
    const groups = [];
    let start = 0;
    for (const s of slots) {
      groups.push({ start, count: s.cnt, material: s.g });
      start += s.cnt;
    }
    m.groups = groups;
  }
}

// ---------- публичный API ----------

export function parseBimx(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const { files } = unpackContainer(u8);
  const sdaName = Object.keys(files).find((n) => n.endsWith('.sda'));
  if (!sdaName) throw new Error('Внутри BIMx нет сцены (.sda)');
  const f = files[sdaName];
  const sda = u8.subarray(f.off, f.off + f.size);
  const stream = decompressSda(sda);
  const meshes = parseScene(sda, stream);
  if (!meshes.length) throw new Error('Не найдено ни одной модели в сцене');
  const comb = meshes[0];
  const { groups: texGroups, tableStart } = parseTextureTable(sda);
  const textures = parseTextures(sda, texGroups);
  const texGuids = textures.map((t) => t.guid);
  const mats = parseMaterials(sda, tableStart, texGuids);
  bindMaterials(sda, comb.parts, mats);
  return { mesh: comb, materials: mats, textures, stream };
}