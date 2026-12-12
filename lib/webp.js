// WebP (RIFF) parser + writer.
import { fourCC, u32le, u16le, startsWith, concatBytes, encodeLatin1, writeU32le } from './bytes.js';

export function isWebp(u8) {
  return startsWith(u8, 'RIFF') && startsWith(u8, 'WEBP', 8);
}

const CHUNK_DESC = {
  VP8X: 'Extended header', 'VP8 ': 'Lossy bitstream', VP8L: 'Lossless bitstream', ALPH: 'Alpha channel',
  ANIM: 'Animation parameters', ANMF: 'Animation frame', ICCP: 'ICC profile', EXIF: 'EXIF metadata', 'XMP ': 'XMP metadata',
  C2PA: 'C2PA / JUMBF manifest',
};

export function parseWebp(u8) {
  const chunks = [];
  const info = { format: null, width: null, height: null, alpha: false, animated: false, frames: 0, loop: null, flags: null };
  let exif = null, xmp = null, icc = null, c2pa = null;
  let o = 12;
  const end = Math.min(u8.length, 8 + u32le(u8, 4));
  while (o + 8 <= end) {
    const type = fourCC(u8, o);
    const size = u32le(u8, o + 4);
    const ds = o + 8;
    const de = Math.min(ds + size, u8.length);
    chunks.push({ type, length: size, offset: o, dataStart: ds, dataEnd: de, desc: CHUNK_DESC[type] || '' });
    const d = u8.subarray(ds, de);
    switch (type) {
      case 'VP8X': {
        const f = d[0];
        info.flags = { icc: !!(f & 0x20), alpha: !!(f & 0x10), exif: !!(f & 0x08), xmp: !!(f & 0x04), animation: !!(f & 0x02) };
        info.width = 1 + (d[4] | (d[5] << 8) | (d[6] << 16));
        info.height = 1 + (d[7] | (d[8] << 8) | (d[9] << 16));
        info.alpha = info.flags.alpha;
        info.animated = info.flags.animation;
        break;
      }
      case 'VP8 ': {
        info.format = info.format || 'Lossy (VP8)';
        if (!info.width && d[3] === 0x9d && d[4] === 0x01 && d[5] === 0x2a) {
          info.width = u16le(d, 6) & 0x3fff;
          info.height = u16le(d, 8) & 0x3fff;
        }
        break;
      }
      case 'VP8L': {
        info.format = info.format || 'Lossless (VP8L)';
        if (!info.width && d[0] === 0x2f) {
          const b = d[1] | (d[2] << 8) | (d[3] << 16) | (d[4] << 24);
          info.width = (b & 0x3fff) + 1;
          info.height = ((b >>> 14) & 0x3fff) + 1;
          info.alpha = info.alpha || !!((b >>> 28) & 1);
        }
        break;
      }
      case 'ANIM':
        info.loop = u16le(d, 4) || 'infinite';
        break;
      case 'ANMF':
        info.frames++;
        break;
      case 'EXIF':
        exif = d;
        break;
      case 'XMP ':
        xmp = d;
        break;
      case 'ICCP':
        icc = d;
        break;
      case 'C2PA':
        c2pa = d;
        break;
      default:
    }
    o = ds + size + (size & 1);
  }
  if (info.animated) info.format = 'Animated WebP';
  return { chunks, info, exif, xmp, icc, c2pa };
}

function makeChunk(type, data) {
  const pad = data.length & 1;
  const out = new Uint8Array(8 + data.length + pad);
  out.set(encodeLatin1(type), 0);
  writeU32le(out, 4, data.length);
  out.set(data, 8);
  return out;
}

/**
 * Rebuild a WebP with chunk replacements.
 * replace: { EXIF: Uint8Array|null, 'XMP ': Uint8Array|null, ICCP: Uint8Array|null, C2PA: null }
 * (null => remove, undefined => keep)
 */
export function rebuildWebp(u8, parsed, replace = {}) {
  const { info } = parsed;
  const get = (t) => (t in replace ? replace[t] : (parsed.chunks.find((c) => c.type === t) ? u8.subarray(parsed.chunks.find((c) => c.type === t).dataStart, parsed.chunks.find((c) => c.type === t).dataEnd) : null));
  const exif = get('EXIF');
  const xmp = get('XMP ');
  const icc = get('ICCP');
  const c2pa = get('C2PA');
  const imageChunks = parsed.chunks.filter((c) => !['VP8X', 'EXIF', 'XMP ', 'ICCP', 'C2PA'].includes(c.type));
  const needX = !!(exif || xmp || icc || info.animated || info.alpha && parsed.chunks.some((c) => c.type === 'ALPH') || parsed.chunks.some((c) => c.type === 'VP8X'));
  const parts = [];
  if (needX) {
    const x = new Uint8Array(10);
    let f = 0;
    if (icc) f |= 0x20;
    if (info.alpha) f |= 0x10;
    if (exif) f |= 0x08;
    if (xmp) f |= 0x04;
    if (info.animated) f |= 0x02;
    x[0] = f;
    const w = (info.width || 1) - 1;
    const h = (info.height || 1) - 1;
    x[4] = w & 255; x[5] = (w >> 8) & 255; x[6] = (w >> 16) & 255;
    x[7] = h & 255; x[8] = (h >> 8) & 255; x[9] = (h >> 16) & 255;
    parts.push(makeChunk('VP8X', x));
  }
  if (icc) parts.push(makeChunk('ICCP', icc));
  for (const c of imageChunks) parts.push(u8.subarray(c.offset, c.dataStart + c.length + (c.length & 1)));
  if (exif) parts.push(makeChunk('EXIF', exif));
  if (xmp) parts.push(makeChunk('XMP ', xmp));
  if (c2pa) parts.push(makeChunk('C2PA', c2pa));
  const body = concatBytes(parts);
  const header = new Uint8Array(12);
  header.set(encodeLatin1('RIFF'), 0);
  writeU32le(header, 4, body.length + 4);
  header.set(encodeLatin1('WEBP'), 8);
  return concatBytes([header, body]);
}
