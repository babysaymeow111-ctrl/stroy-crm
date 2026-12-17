import { readFileSync } from 'fs';

const buf = readFileSync('C:/Users/User/Desktop/Дома/8x8 декабрь 26.bimx');
const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
let pos = u8.length - 16 - dv.getUint32(u8.length - 12, true);
const count = dv.getUint32(u8.length - 16, true);
let sda = null;
for (let e = 0; e < count; e++) {
  const nlen = dv.getUint32(pos, true);
  const name = Buffer.from(u8.subarray(pos + 4, pos + 4 + nlen)).toString('ascii');
  pos += 4 + nlen + 8;
  const size = dv.getUint32(pos, true) + dv.getUint32(pos + 4, true) * 4294967296;
  const off = dv.getUint32(pos + 8, true) + dv.getUint32(pos + 12, true) * 4294967296;
  pos += 56;
  if (name.endsWith('.sda')) sda = u8.subarray(off, off + size);
}
const N = sda.length;
const metaOff = dv.getUint32(sda.byteOffset + 8, true);
function frameAt(p) {
  const f = sda[p];
  if ((f & 1) === 0 || (f & 2) === 0) return null;
  const cs = dv.getUint32(sda.byteOffset + p + 1, true);
  const ds = dv.getUint32(sda.byteOffset + p + 5, true);
  if (!(cs >= 9 && cs <= N && ds > 0 && ds <= 1048576) || p + cs > N) return null;
  return { p, cs, ds, level: ((f >> 2) & 3) === 3 ? 3 : 1 };
}
let start = -1;
for (let p = 16; p < metaOff - 9; p++) {
  if (!frameAt(p)) continue;
  let q = p;
  let frames = 0;
  while (q < metaOff) {
    const g = frameAt(q);
    if (!g) break;
    q += g.cs;
    frames++;
  }
  if (frames > 2 && q >= metaOff - 64) { start = p; break; }
}
const BITLUT = [4, 0, 1, 0, 2, 0, 1, 0, 3, 0, 1, 0, 2, 0, 1, 0];
function readLe(src, i, nb) {
  let v = 0;
  for (let k = nb - 1; k >= 0; k--) v = v * 256 + src[i + k];
  return v >>> 0;
}
let total = 0;
for (let q = start; q < metaOff; ) {
  const g = frameAt(q);
  if (!g) break;
  total += g.ds;
  q += g.cs;
}
const stream = new Uint8Array(total);
const hashtable = new Int32Array(4096);
let out = 0;
for (let q = start; q < metaOff; ) {
  const g = frameAt(q);
  if (!g) break;
  const level = g.level;
  let src_i = q + 9;
  let dst = out;
  let cwordVal = 1;
  let fetch = 0;
  let lastHashed = -1;
  const lastMatchstart = dst + g.ds - 11;
  for (;;) {
    if (cwordVal === 1) {
      cwordVal = readLe(sda, src_i, 4);
      src_i += 4;
      if (dst <= lastMatchstart) fetch = level === 1 ? readLe(sda, src_i, 3) : readLe(sda, src_i, 4);
    }
    if ((cwordVal & 1) === 1) {
      let matchlen;
      let off2;
      cwordVal >>>= 1;
      if (level === 1) {
        const h = (fetch >>> 4) & 0xfff;
        off2 = hashtable[h];
        if ((fetch & 0xf) !== 0) { matchlen = (fetch & 0xf) + 2; src_i += 2; }
        else { matchlen = sda[src_i + 2]; src_i += 3; }
      } else {
        let offset;
        if ((fetch & 3) === 0) { offset = (fetch & 0xff) >> 2; matchlen = 3; src_i += 1; }
        else if ((fetch & 2) === 0) { offset = (fetch & 0xffff) >> 2; matchlen = 3; src_i += 2; }
        else if ((fetch & 1) === 0) { offset = (fetch & 0xffff) >> 6; matchlen = ((fetch >>> 2) & 15) + 3; src_i += 2; }
        else if ((fetch & 127) !== 3) { offset = (fetch >>> 7) & 0x1ffff; matchlen = ((fetch >>> 2) & 0x1f) + 2; src_i += 3; }
        else { offset = fetch >>> 15; matchlen = ((fetch >>> 7) & 255) + 3; src_i += 4; }
        off2 = dst - offset;
      }
      for (let m = 0; m < matchlen; m++) stream[dst + m] = stream[off2 + m];
      dst += matchlen;
      if (level === 1) {
        let f = readLe(stream, lastHashed + 1, 3);
        while (lastHashed < dst - matchlen) {
          lastHashed++;
          const h = ((f >>> 12) ^ f) & 4095;
          hashtable[h] = lastHashed;
          f = ((f >>> 8) & 0xffff) | (stream[lastHashed + 3] << 16);
        }
        fetch = readLe(sda, src_i, 3);
      } else fetch = readLe(sda, src_i, 4);
      lastHashed = dst - 1;
    } else {
      if (dst <= lastMatchstart) {
        const nb = BITLUT[cwordVal & 0xf];
        for (let k = 0; k < nb; k++) stream[dst + k] = sda[src_i + k];
        dst += nb;
        src_i += nb;
        cwordVal >>>= nb;
        if (level === 1) {
          let f = readLe(stream, lastHashed + 1, 3);
          while (lastHashed < dst - 3) {
            lastHashed++;
            const h = ((f >>> 12) ^ f) & 4095;
            hashtable[h] = lastHashed;
            f = readLe(stream, lastHashed, 3);
          }
          fetch = ((fetch >> 8) & 0xffff) | (sda[src_i + 2] << 16);
        } else fetch = ((fetch >> 8) & 0xffff) | (sda[src_i + 2] << 16) | (sda[src_i + 3] << 24);
      } else {
        const lastByte = dst + g.ds - 1;
        while (dst <= lastByte) {
          if (cwordVal === 1) { src_i += 4; cwordVal = 0x80000000; }
          stream[dst] = sda[src_i];
          dst++;
          src_i++;
          cwordVal >>>= 1;
        }
        break;
      }
    }
  }
  out += g.ds;
  q += g.cs;
}
const sv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
// строгая сигнатура вершины: pad0 + xyz + нормаль + uv
const isV = (p) => {
  if (p < 0 || p + 20 > stream.length) return false;
  if (stream[p + 15] !== 0) return false;
  for (let k = 0; k < 3; k++) {
    const x = sv.getFloat32(p + k * 4, true);
    if (!isFinite(x) || Math.abs(x) > 100) return false;
  }
  const nx = (stream[p + 12] - 128) / 127;
  const ny = (stream[p + 13] - 128) / 127;
  const nz = (stream[p + 14] - 128) / 127;
  if (Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz)) < 0.7) return false;
  for (let k = 0; k < 2; k++) {
    const h = sv.getUint16(p + 16 + k * 2, true);
    const e = (h & 0x7c00) >> 10;
    if (e === 31) return false;
    const u = (h & 0x4000 ? -1 : 1) * Math.pow(2, e - 15) * (1 + (h & 0x3ff) / 1024);
    if (!isFinite(u) || Math.abs(u) > 200) return false;
  }
  return true;
};
// пик шага: сколько пар (p, p+s) обе вершины
for (let s = 12; s <= 96; s += 4) {
  let c = 0;
  for (let p = 0; p + s + 20 < stream.length; p++) {
    if (isV(p) && isV(p + s)) c++;
  }
  console.log('stride', s, 'pairs', c);
}
// где вообще плотность вершин: гистограмма по 1000 байт
const hist = new Array(Math.ceil(stream.length / 1000)).fill(0);
for (let p = 0; p + 20 < stream.length; p++) if (isV(p)) hist[(p / 1000) | 0]++;
console.log('hist:', hist.join(','));