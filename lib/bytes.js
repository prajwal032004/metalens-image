// Low-level byte helpers shared by every parser.

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const utf16le = new TextDecoder('utf-16le');
const utf16be = new TextDecoder('utf-16be');

export function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (ArrayBuffer.isView(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error('Unsupported buffer');
}

export function latin1(u8, start = 0, end = u8.length) {
  let s = '';
  const e = Math.min(end, u8.length);
  for (let i = start; i < e; i++) s += String.fromCharCode(u8[i]);
  return s;
}

export function utf8(u8, start = 0, end = u8.length) {
  return utf8Decoder.decode(u8.subarray(start, Math.min(end, u8.length)));
}

/** Decode as UTF-8 if valid, otherwise Latin-1. */
export function smartText(u8) {
  try {
    return utf8Strict.decode(u8);
  } catch {
    return latin1(u8);
  }
}

export function decodeUtf16(u8, le = true) {
  return (le ? utf16le : utf16be).decode(u8);
}

export function encodeUtf8(str) {
  return new TextEncoder().encode(str);
}

export function encodeLatin1(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

export function fourCC(u8, o) {
  return latin1(u8, o, o + 4);
}

export function startsWith(u8, str, offset = 0) {
  if (offset + str.length > u8.length) return false;
  for (let i = 0; i < str.length; i++) if (u8[offset + i] !== str.charCodeAt(i)) return false;
  return true;
}

export function indexOfBytes(u8, pattern, from = 0, to = u8.length) {
  const p = typeof pattern === 'string' ? encodeLatin1(pattern) : pattern;
  const end = Math.min(to, u8.length) - p.length;
  const first = p[0];
  outer: for (let i = from; i <= end; i++) {
    if (u8[i] !== first) continue;
    for (let j = 1; j < p.length; j++) if (u8[i + j] !== p[j]) continue outer;
    return i;
  }
  return -1;
}

export function concatBytes(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function u16be(u8, o) {
  return (u8[o] << 8) | u8[o + 1];
}
export function u16le(u8, o) {
  return u8[o] | (u8[o + 1] << 8);
}
export function u32be(u8, o) {
  return ((u8[o] << 24) >>> 0) + ((u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]);
}
export function u32le(u8, o) {
  return ((u8[o + 3] << 24) >>> 0) + ((u8[o + 2] << 16) | (u8[o + 1] << 8) | u8[o]);
}
export function u64be(u8, o) {
  return u32be(u8, o) * 4294967296 + u32be(u8, o + 4);
}

export function writeU32be(arr, o, v) {
  arr[o] = (v >>> 24) & 255;
  arr[o + 1] = (v >>> 16) & 255;
  arr[o + 2] = (v >>> 8) & 255;
  arr[o + 3] = v & 255;
}
export function writeU32le(arr, o, v) {
  arr[o] = v & 255;
  arr[o + 1] = (v >>> 8) & 255;
  arr[o + 2] = (v >>> 16) & 255;
  arr[o + 3] = (v >>> 24) & 255;
}
export function writeU16be(arr, o, v) {
  arr[o] = (v >>> 8) & 255;
  arr[o + 1] = v & 255;
}

export function toHex(u8, max = Infinity, sep = '') {
  const n = Math.min(u8.length, max);
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(u8[i].toString(16).padStart(2, '0'));
  return parts.join(sep) + (u8.length > max ? '…' : '');
}

export function fromHex(hex) {
  const clean = hex.replace(/[^0-9a-f]/gi, '');
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

export function fmtBytes(n) {
  if (n == null || isNaN(n)) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
}

export function base64ToBytes(b64) {
  const clean = b64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    return encodeLatin1(bin);
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

export function bytesToBase64(u8) {
  if (typeof btoa === 'function') {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  return Buffer.from(u8).toString('base64');
}

/** Printable ASCII strings (min length) found in a byte range – used for opaque blobs. */
export function printableStrings(u8, min = 5, limit = 200) {
  const out = [];
  let cur = '';
  for (let i = 0; i < u8.length && out.length < limit; i++) {
    const c = u8[i];
    if (c >= 32 && c < 127) cur += String.fromCharCode(c);
    else {
      if (cur.length >= min) out.push(cur);
      cur = '';
    }
  }
  if (cur.length >= min && out.length < limit) out.push(cur);
  return out;
}

export function detectImageMime(u8) {
  if (u8[0] === 0xff && u8[1] === 0xd8) return 'image/jpeg';
  if (startsWith(u8, '\x89PNG')) return 'image/png';
  if (startsWith(u8, 'RIFF') && startsWith(u8, 'WEBP', 8)) return 'image/webp';
  if (startsWith(u8, 'GIF8')) return 'image/gif';
  if (startsWith(u8, 'BM')) return 'image/bmp';
  return 'application/octet-stream';
}

export async function inflate(u8, format = 'deflate') {
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream unavailable');
  const ds = new DecompressionStream(format);
  const stream = new Blob([u8]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

export async function deflate(u8, format = 'deflate') {
  const cs = new CompressionStream(format);
  const stream = new Blob([u8]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
