// TIFF / EXIF IFD reader + writer. Used for EXIF in JPEG/PNG/WebP/HEIC and TIFF-based RAW files.
import { TYPE_SIZES, TYPE_NAMES, tagInfo, ENUMS, flashText } from './tags.js';
import { decodeUtf16, latin1, smartText, toHex, encodeUtf8 } from './bytes.js';

const POINTER_TAGS = { 0x8769: 'Exif', 0x8825: 'GPS', 0xa005: 'Interop' };

export function isTiffHeader(u8, o = 0) {
  return (
    (u8[o] === 0x49 && u8[o + 1] === 0x49 && (u8[o + 2] === 0x2a || u8[o + 2] === 0x52 || u8[o + 2] === 0x55) ) ||
    (u8[o] === 0x4d && u8[o + 1] === 0x4d && u8[o + 3] === 0x2a)
  );
}

/**
 * Parse a TIFF structure that starts at `start` inside `u8`.
 * Offsets inside the TIFF are relative to `start`.
 */
export function parseTiff(u8, start = 0, opts = {}) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const le = u8[start] === 0x49;
  const len = u8.length - start;
  const r16 = (o) => view.getUint16(start + o, le);
  const r32 = (o) => view.getUint32(start + o, le);
  const entries = [];
  const errors = [];
  const visited = new Set();
  const groupsOrder = [];
  const maxChain = opts.maxChain ?? 12;
  const tagGroupOverride = opts.group; // e.g. 'MPF'

  function decode(type, count, off) {
    const abs = start + off;
    switch (type) {
      case 1: case 6: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(type === 6 ? view.getInt8(abs + i) : u8[abs + i]);
        return a;
      }
      case 2: {
        let s = latin1(u8, abs, abs + count);
        // decode as utf8 when valid (common in the wild)
        s = smartText(u8.subarray(abs, abs + count));
        return s.replace(/\0+$/, '').replace(/\0/g, ' / ');
      }
      case 7:
        return u8.slice(abs, abs + count);
      case 3: case 8: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(type === 8 ? view.getInt16(abs + i * 2, le) : view.getUint16(abs + i * 2, le));
        return a;
      }
      case 4: case 9: case 13: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(type === 9 ? view.getInt32(abs + i * 4, le) : view.getUint32(abs + i * 4, le));
        return a;
      }
      case 5: case 10: {
        const a = [];
        for (let i = 0; i < count; i++) {
          const n = type === 10 ? view.getInt32(abs + i * 8, le) : view.getUint32(abs + i * 8, le);
          const d = type === 10 ? view.getInt32(abs + i * 8 + 4, le) : view.getUint32(abs + i * 8 + 4, le);
          a.push([n, d]);
        }
        return a;
      }
      case 11: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(view.getFloat32(abs + i * 4, le));
        return a;
      }
      case 12: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(view.getFloat64(abs + i * 8, le));
        return a;
      }
      default:
        return null;
    }
  }

  const queue = [];

  function readIFD(off, group) {
    if (!off || off < 8 || off + 2 > len || visited.has(off)) return 0;
    visited.add(off);
    const n = r16(off);
    if (n === 0 || n > 1000 || off + 2 + n * 12 > len) {
      errors.push(`${group}: invalid IFD at ${off}`);
      return 0;
    }
    if (!groupsOrder.includes(group)) groupsOrder.push(group);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const tag = r16(e);
      const type = r16(e + 2);
      const count = r32(e + 4);
      const size = TYPE_SIZES[type];
      if (!size) continue;
      const total = size * count;
      if (total > 64 * 1024 * 1024) continue;
      const valOff = total <= 4 ? e + 8 : r32(e + 8);
      if (valOff + total > len) {
        errors.push(`${group}: tag 0x${tag.toString(16)} points outside data`);
        continue;
      }
      const value = decode(type, count, valOff);
      entries.push({ group, tag, type, count, value, offset: start + valOff });
      if (!tagGroupOverride) {
        if (POINTER_TAGS[tag] && Array.isArray(value)) queue.push([value[0], POINTER_TAGS[tag]]);
        if (tag === 0x014a && Array.isArray(value)) value.forEach((v, k) => queue.push([v, `SubIFD${k + 1}`]));
      }
    }
    return r32(off + 2 + n * 12);
  }

  if (len < 8) return { le, entries, errors: ['TIFF too short'], groups: [] };
  let next = r32(4);
  // IFD chain
  for (let i = 0; i < maxChain && next; i++) {
    const gname = tagGroupOverride || (i === 0 ? 'IFD0' : `IFD${i}`);
    next = readIFD(next, gname);
  }
  while (queue.length) {
    const [off, group] = queue.shift();
    readIFD(off, group);
  }

  let thumbnail = null;
  const ti = entries.find((e) => e.group === 'IFD1' && e.tag === 0x0201);
  const tl = entries.find((e) => e.group === 'IFD1' && e.tag === 0x0202);
  if (ti && tl) {
    const o = ti.value[0];
    const l = tl.value[0];
    if (o + l <= len && l > 0) thumbnail = { offset: start + o, length: l };
  }
  return { le, entries, errors, groups: groupsOrder, thumbnail, start };
}

// ---------- Formatting -----------

const ratNum = (r) => (Array.isArray(r) ? (r[1] ? r[0] / r[1] : 0) : r);
const round = (v, d = 4) => {
  const s = Number(v.toFixed(d));
  return Number.isFinite(s) ? String(s) : String(v);
};

export function rationalToNumber(r) {
  return ratNum(r);
}

export function dmsToDecimal(arr, ref) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const [d, m = [0, 1], s = [0, 1]] = arr;
  let v = ratNum(d) + ratNum(m) / 60 + ratNum(s) / 3600;
  if (ref === 'S' || ref === 'W') v = -v;
  return Number.isFinite(v) ? v : null;
}

export function formatDMS(arr, ref) {
  if (!Array.isArray(arr)) return String(arr);
  const [d, m = [0, 1], s = [0, 1]] = arr;
  const total = ratNum(d) + ratNum(m) / 60 + ratNum(s) / 3600;
  const deg = Math.floor(total);
  const minF = (total - deg) * 60;
  const min = Math.floor(minF);
  const sec = (minF - min) * 60;
  return `${deg}° ${min}' ${sec.toFixed(2)}"${ref ? ' ' + ref : ''}`;
}

function charsetText(u8) {
  if (!(u8 instanceof Uint8Array)) return String(u8);
  if (u8.length < 8) return smartText(u8).replace(/\0+$/, '');
  const head = latin1(u8, 0, 8);
  const body = u8.subarray(8);
  if (head.startsWith('ASCII')) return smartText(body).replace(/\0+$/, '').trim();
  if (head.startsWith('UNICODE')) {
    // Could be either endianness; guess by zero bytes
    const le = body.length > 1 && body[1] === 0;
    return decodeUtf16(body, le).replace(/\0+$/, '').trim();
  }
  if (head.startsWith('JIS')) return smartText(body).trim();
  if (head === '\0\0\0\0\0\0\0\0') return smartText(body).replace(/\0+$/, '').trim();
  return smartText(u8).replace(/\0+$/, '').trim();
}

export function decodeXP(value) {
  const arr = value instanceof Uint8Array ? value : Uint8Array.from(value || []);
  return decodeUtf16(arr, true).replace(/\0+$/, '');
}

function isPrintable(u8) {
  if (!u8.length) return false;
  let ok = 0;
  for (const c of u8) if ((c >= 32 && c < 127) || c === 10 || c === 13 || c === 9 || c === 0) ok++;
  return ok / u8.length > 0.92;
}

export function formatEntryValue(entry, name) {
  const { value, type, tag } = entry;
  name = name || tagInfo(entry.group, tag).name;
  const v0 = Array.isArray(value) ? value[0] : value;

  if (value == null) return '';
  if (name === 'Flash') return flashText(v0);
  if (ENUMS[name] && (typeof v0 === 'number' || typeof v0 === 'string') && (Array.isArray(value) ? value.length === 1 : true)) {
    const label = ENUMS[name][typeof value === 'string' ? value.trim() : v0];
    if (label) return `${label}`;
  }
  switch (name) {
    case 'ExposureTime': {
      const t = ratNum(v0);
      if (!t) return '0';
      return t >= 1 ? `${round(t, 2)} s` : `1/${Math.round(1 / t)} s`;
    }
    case 'FNumber':
      return `f/${round(ratNum(v0), 1)}`;
    case 'FocalLength':
      return `${round(ratNum(v0), 1)} mm`;
    case 'FocalLengthIn35mmFilm':
      return `${v0} mm`;
    case 'ApertureValue':
    case 'MaxApertureValue':
      return `f/${round(Math.pow(Math.SQRT2, ratNum(v0)), 1)} (APEX ${round(ratNum(v0), 2)})`;
    case 'ShutterSpeedValue': {
      const t = Math.pow(2, -ratNum(v0));
      return `${t >= 1 ? round(t, 2) : '1/' + Math.round(1 / t)} s (APEX ${round(ratNum(v0), 2)})`;
    }
    case 'ExposureBiasValue': {
      const e = ratNum(v0);
      return `${e > 0 ? '+' : ''}${round(e, 2)} EV`;
    }
    case 'SubjectDistance':
      return `${round(ratNum(v0), 2)} m`;
    case 'GPSLatitude':
    case 'GPSLongitude':
    case 'GPSDestLatitude':
    case 'GPSDestLongitude':
      return formatDMS(value);
    case 'GPSAltitude':
      return `${round(ratNum(v0), 2)} m`;
    case 'GPSHPositioningError':
      return `${round(ratNum(v0), 2)} m`;
    case 'GPSImgDirection':
    case 'GPSTrack':
    case 'GPSDestBearing':
      return `${round(ratNum(v0), 2)}°`;
    case 'GPSTimeStamp':
      if (Array.isArray(value) && value.length === 3) {
        const [h, m, s] = value.map(ratNum);
        return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor(m)).padStart(2, '0')}:${s.toFixed(s % 1 ? 2 : 0).padStart(2, '0')} UTC`;
      }
      break;
    case 'GPSVersionID':
      return Array.isArray(value) ? value.join('.') : String(value);
    case 'GPSProcessingMethod':
    case 'GPSAreaInformation':
    case 'UserComment':
      return charsetText(value);
    case 'ExifVersion':
    case 'FlashpixVersion':
    case 'InteropVersion':
    case 'MPFVersion': {
      const s = value instanceof Uint8Array ? latin1(value) : String(value);
      return /^\d{4}$/.test(s) ? `${Number(s.slice(0, 2))}.${s.slice(2)}` : s;
    }
    case 'ComponentsConfiguration': {
      const map = ['-', 'Y', 'Cb', 'Cr', 'R', 'G', 'B'];
      return Array.from(value).map((c) => map[c] ?? '?').join(' ');
    }
    case 'FileSource':
      return { 1: 'Film scanner', 2: 'Reflection print scanner', 3: 'Digital camera' }[value[0]] || String(value[0]);
    case 'SceneType':
      return value[0] === 1 ? 'Directly photographed' : String(value[0]);
    case 'XPTitle':
    case 'XPComment':
    case 'XPAuthor':
    case 'XPKeywords':
    case 'XPSubject':
      return decodeXP(value);
    case 'LensSpecification':
    case 'DNGLensInfo':
      if (Array.isArray(value) && value.length === 4) {
        const [a, b, c, d] = value.map(ratNum);
        const fl = a === b ? `${round(a, 1)} mm` : `${round(a, 1)}–${round(b, 1)} mm`;
        const ap = !c ? '' : c === d || !d ? ` f/${round(c, 1)}` : ` f/${round(c, 1)}–${round(d, 1)}`;
        return fl + ap;
      }
      break;
    case 'XResolution':
    case 'YResolution':
      return `${round(ratNum(v0), 2)}`;
    case 'MakerNote': {
      const strs = latin1(value, 0, Math.min(value.length, 12)).replace(/[^\x20-\x7e]/g, '');
      return `${value.length.toLocaleString()} bytes of maker-specific data${strs ? ` (header "${strs}")` : ''}`;
    }
    case 'DNGVersion':
    case 'DNGBackwardVersion':
      return Array.isArray(value) ? value.join('.') : String(value);
    default:
  }

  if (type === 2) return String(value);
  if (value instanceof Uint8Array) {
    if (isPrintable(value)) return smartText(value).replace(/\0+$/, '');
    return `${value.length.toLocaleString()} bytes · ${toHex(value, 24, ' ')}`;
  }
  if (Array.isArray(value)) {
    if (type === 1 && name.startsWith('Tag ') && value.length > 4 && isPrintable(Uint8Array.from(value))) {
      return smartText(Uint8Array.from(value));
    }
    const items = value.slice(0, 16).map((x) => (Array.isArray(x) ? (x[1] === 1 ? String(x[0]) : x[1] === 0 ? '0' : round(x[0] / x[1])) : typeof x === 'number' ? round(x) : String(x)));
    const extra = value.length > 16 ? ` … (+${value.length - 16} more)` : '';
    return items.join(', ') + extra;
  }
  return String(value);
}

export function typeName(t) {
  return TYPE_NAMES[t] || `type ${t}`;
}

// ---------- Writer -----------

function encodeValue(type, value, le) {
  if (type === 2) {
    const b = encodeUtf8(String(value ?? ''));
    const out = new Uint8Array(b.length + 1);
    out.set(b);
    return out;
  }
  if (type === 7) return value instanceof Uint8Array ? value : Uint8Array.from(value || []);
  const arr = Array.isArray(value) ? value : value instanceof Uint8Array ? Array.from(value) : [value];
  const size = TYPE_SIZES[type];
  const out = new Uint8Array(size * arr.length);
  const dv = new DataView(out.buffer);
  arr.forEach((v, i) => {
    const o = i * size;
    switch (type) {
      case 1: out[o] = v & 255; break;
      case 6: dv.setInt8(o, v); break;
      case 3: dv.setUint16(o, v, le); break;
      case 8: dv.setInt16(o, v, le); break;
      case 4: case 13: dv.setUint32(o, v >>> 0, le); break;
      case 9: dv.setInt32(o, v, le); break;
      case 5: dv.setUint32(o, v[0] >>> 0, le); dv.setUint32(o + 4, v[1] >>> 0, le); break;
      case 10: dv.setInt32(o, v[0], le); dv.setInt32(o + 4, v[1], le); break;
      case 11: dv.setFloat32(o, v, le); break;
      case 12: dv.setFloat64(o, v, le); break;
      default:
    }
  });
  return out;
}

function countOf(type, bytes) {
  return bytes.length / TYPE_SIZES[type];
}

const STRIP_FROM_ALL = new Set([0x8769, 0x8825, 0xa005, 0x014a, 0x0201, 0x0202, 0x0111, 0x0117, 0x0144, 0x0145]);

/**
 * Build a TIFF/EXIF block (without the "Exif\0\0" prefix).
 * groups: { IFD0: [{tag,type,value}], Exif: [...], GPS: [...], Interop: [...], IFD1: [...] }
 */
export function buildTiff(groups, { le = false, thumbnail = null } = {}) {
  const clean = (list) =>
    (list || [])
      .filter((e) => !STRIP_FROM_ALL.has(e.tag) && TYPE_SIZES[e.type])
      .map((e) => ({ tag: e.tag, type: e.type, bytes: encodeValue(e.type, e.value, le) }))
      .filter((e) => e.bytes.length > 0)
      .sort((a, b) => a.tag - b.tag);

  const ifd0 = clean(groups.IFD0);
  const exif = clean(groups.Exif);
  const interop = clean(groups.Interop);
  const gps = clean(groups.GPS);
  let ifd1 = clean(groups.IFD1);

  const ptr = (tag) => ({ tag, type: 4, bytes: new Uint8Array(4), pointer: true });
  if (interop.length) exif.push(ptr(0xa005));
  if (exif.length) ifd0.push(ptr(0x8769));
  if (gps.length) ifd0.push(ptr(0x8825));
  if (thumbnail && thumbnail.length) {
    if (!ifd1.some((e) => e.tag === 0x0103)) ifd1.push({ tag: 0x0103, type: 3, bytes: encodeValue(3, [6], le) });
    ifd1.push(ptr(0x0201));
    ifd1.push(ptr(0x0202));
  } else if (ifd1.length && !ifd1.some((e) => e.tag !== 0x0103 && e.tag !== 0x011a && e.tag !== 0x011b && e.tag !== 0x0128)) {
    // IFD1 without a thumbnail is useless
    ifd1 = [];
  }
  [ifd0, exif, gps, ifd1].forEach((l) => l.sort((a, b) => a.tag - b.tag));
  if (!ifd0.length) ifd0.push({ tag: 0x0112, type: 3, bytes: encodeValue(3, [1], le) });

  const ifds = [
    { name: 'IFD0', list: ifd0 },
    { name: 'Exif', list: exif },
    { name: 'Interop', list: interop },
    { name: 'GPS', list: gps },
    { name: 'IFD1', list: ifd1 },
  ].filter((x) => x.list.length);

  const pad = (n) => n + (n & 1);
  let cursor = 8;
  for (const ifd of ifds) {
    ifd.offset = cursor;
    const dataSize = ifd.list.reduce((s, e) => s + (e.bytes.length > 4 ? pad(e.bytes.length) : 0), 0);
    cursor += 2 + ifd.list.length * 12 + 4 + dataSize;
  }
  let thumbOffset = 0;
  if (thumbnail && thumbnail.length && ifds.find((i) => i.name === 'IFD1')) {
    thumbOffset = cursor;
    cursor += thumbnail.length;
  }
  const total = cursor;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out[0] = out[1] = le ? 0x49 : 0x4d;
  dv.setUint16(2, 42, le);
  dv.setUint32(4, 8, le);

  const offsetOf = (name) => ifds.find((i) => i.name === name)?.offset || 0;
  const setPtr = (e, v) => (e.bytes = encodeValue(4, [v], le));
  for (const ifd of ifds) {
    for (const e of ifd.list) {
      if (!e.pointer) continue;
      if (e.tag === 0x8769) setPtr(e, offsetOf('Exif'));
      if (e.tag === 0x8825) setPtr(e, offsetOf('GPS'));
      if (e.tag === 0xa005) setPtr(e, offsetOf('Interop'));
      if (e.tag === 0x0201) setPtr(e, thumbOffset);
      if (e.tag === 0x0202) setPtr(e, thumbnail.length);
    }
  }

  ifds.forEach((ifd, idx) => {
    let o = ifd.offset;
    dv.setUint16(o, ifd.list.length, le);
    let data = o + 2 + ifd.list.length * 12 + 4;
    ifd.list.forEach((e, i) => {
      const eo = o + 2 + i * 12;
      dv.setUint16(eo, e.tag, le);
      dv.setUint16(eo + 2, e.type, le);
      dv.setUint32(eo + 4, countOf(e.type, e.bytes), le);
      if (e.bytes.length <= 4) out.set(e.bytes, eo + 8);
      else {
        dv.setUint32(eo + 8, data, le);
        out.set(e.bytes, data);
        data += pad(e.bytes.length);
      }
    });
    // next-IFD link: only IFD0 -> IFD1
    const nextOff = ifd.name === 'IFD0' ? offsetOf('IFD1') : 0;
    dv.setUint32(o + 2 + ifd.list.length * 12, nextOff, le);
    void idx;
  });
  if (thumbOffset) out.set(thumbnail, thumbOffset);
  return out;
}

/** Convert parsed entries into writer groups (only the standard EXIF groups). */
export function entriesToGroups(entries) {
  const groups = { IFD0: [], Exif: [], GPS: [], Interop: [], IFD1: [] };
  for (const e of entries) if (groups[e.group]) groups[e.group].push({ tag: e.tag, type: e.type, value: e.value });
  return groups;
}
