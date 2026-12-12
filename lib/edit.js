// Lossless metadata editing for JPEG / PNG / WebP.
import { parseTiff, buildTiff, entriesToGroups } from './tiff.js';
import { parseJpeg, rebuildJpeg, makeExifSegment, makeSegment } from './jpeg.js';
import { parsePng, rebuildPng, makeChunk, makeTextChunk } from './png.js';
import { parseWebp, rebuildWebp } from './webp.js';
import { startsWith, encodeUtf8, encodeLatin1, concatBytes, isTiffAt } from './editutil.js';
import { findTag, tagInfo } from './tags.js';

// ---------- value parsing ----------
export function toRational(x, signed = false, maxDen = 100000) {
  if (!Number.isFinite(x)) throw new Error('Not a number');
  if (!signed && x < 0) throw new Error('Value must be positive');
  if (Number.isInteger(x)) return [x, 1];
  const sign = x < 0 ? -1 : 1;
  let v = Math.abs(x);
  let [h1, h0, k1, k0] = [1, 0, 0, 1];
  let b = v;
  for (let i = 0; i < 40; i++) {
    const a = Math.floor(b);
    [h1, h0] = [a * h1 + h0, h1];
    [k1, k0] = [a * k1 + k0, k1];
    if (k1 > maxDen) {
      [h1, k1] = [h0, k0];
      break;
    }
    if (Math.abs(v - h1 / k1) < 1e-9) break;
    b = 1 / (b - a);
    if (!Number.isFinite(b)) break;
  }
  return [sign * h1, k1];
}

export function decimalToDms(dec) {
  const v = Math.abs(dec);
  const d = Math.floor(v);
  const mF = (v - d) * 60;
  const m = Math.floor(mF);
  const s = (mF - m) * 60;
  return [[d, 1], [m, 1], [Math.round(s * 10000), 10000]];
}

const CHARSET_TAGS = new Set(['UserComment', 'GPSProcessingMethod', 'GPSAreaInformation']);
const XP_TAGS = new Set(['XPTitle', 'XPComment', 'XPAuthor', 'XPKeywords', 'XPSubject']);
const GPS_DMS = new Set(['GPSLatitude', 'GPSLongitude', 'GPSDestLatitude', 'GPSDestLongitude']);

export function parseValueInput(type, input, name = '') {
  const str = String(input ?? '').trim();
  if (XP_TAGS.has(name)) {
    const out = [];
    for (const ch of String(input)) {
      const c = ch.charCodeAt(0);
      out.push(c & 255, c >> 8);
    }
    out.push(0, 0);
    return out;
  }
  if (CHARSET_TAGS.has(name)) {
    const ascii = /^[\x00-\x7f]*$/.test(input);
    if (ascii) return concatBytes([encodeLatin1('ASCII\0\0\0'), encodeLatin1(String(input))]);
    // UNICODE (UTF-16BE is the most widely read)
    const body = new Uint8Array(String(input).length * 2);
    for (let i = 0; i < String(input).length; i++) {
      const c = String(input).charCodeAt(i);
      body[i * 2] = c >> 8;
      body[i * 2 + 1] = c & 255;
    }
    return concatBytes([encodeLatin1('UNICODE\0'), body]);
  }
  if (type === 2) return String(input);
  if (type === 7) {
    if (/^(ExifVersion|FlashpixVersion|InteropVersion)$/.test(name)) return encodeLatin1(str.replace('.', '').padStart(4, '0').slice(0, 4));
    return encodeUtf8(String(input));
  }
  if (GPS_DMS.has(name)) {
    if (/^-?\d+(\.\d+)?$/.test(str)) return decimalToDms(Number(str));
    const m = str.match(/(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
    if (m) return [toRational(Number(m[1])), toRational(Number(m[2])), toRational(Number(m[3]))];
  }
  if (name === 'GPSTimeStamp') {
    const m = str.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2}(?:\.\d+)?)/);
    if (!m) throw new Error('Use HH:MM:SS');
    return [[Number(m[1]), 1], [Number(m[2]), 1], toRational(Number(m[3]))];
  }
  if (!str) throw new Error('Value is empty');
  const parts = str.split(/[,;\s]+/).filter(Boolean);
  if (type === 5 || type === 10) {
    return parts.map((p) => {
      const clean = p.replace(/^f\//i, '').replace(/(mm|s|m|°|ev)$/i, '');
      if (clean.includes('/')) {
        const [a, b] = clean.split('/').map(Number);
        if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) throw new Error(`Invalid fraction "${p}"`);
        return [Math.round(a), Math.round(b)];
      }
      return toRational(Number(clean), type === 10);
    });
  }
  if (type === 11 || type === 12) return parts.map(Number);
  const nums = parts.map((p) => {
    const n = Number(p);
    if (!Number.isInteger(n)) throw new Error(`"${p}" is not an integer`);
    if ((type === 1 && (n < 0 || n > 255)) || (type === 3 && (n < 0 || n > 65535)) || (type === 4 && n < 0)) throw new Error(`"${p}" is out of range`);
    return n;
  });
  return nums;
}

// ---------- reading current EXIF ----------
async function locateExif(u8) {
  if (u8[0] === 0xff && u8[1] === 0xd8) {
    const p = parseJpeg(u8);
    const seg = p.segments.find((s) => s.kind === 'EXIF');
    return { fmt: 'jpeg', parsed: p, start: seg ? seg.dataStart + 6 : -1 };
  }
  if (startsWith(u8, '\x89PNG')) {
    const p = await parsePng(u8);
    const c = p.chunks.find((x) => x.type === 'eXIf');
    let start = c ? c.dataStart : -1;
    if (c && startsWith(u8, 'Exif\0\0', start)) start += 6;
    return { fmt: 'png', parsed: p, start };
  }
  if (startsWith(u8, 'RIFF') && startsWith(u8, 'WEBP', 8)) {
    const p = parseWebp(u8);
    const c = p.chunks.find((x) => x.type === 'EXIF');
    let start = c ? c.dataStart : -1;
    if (c && startsWith(u8, 'Exif\0\0', start)) start += 6;
    return { fmt: 'webp', parsed: p, start };
  }
  throw new Error('Editing is supported for JPEG, PNG and WebP');
}

export async function readExifGroups(u8) {
  const loc = await locateExif(u8);
  if (loc.start < 0 || !isTiffAt(u8, loc.start)) return { ...loc, groups: { IFD0: [], Exif: [], GPS: [], Interop: [], IFD1: [] }, le: false, thumbnail: null };
  const t = parseTiff(u8, loc.start);
  const thumbnail = t.thumbnail ? u8.slice(t.thumbnail.offset, t.thumbnail.offset + t.thumbnail.length) : null;
  return { ...loc, groups: entriesToGroups(t.entries), le: t.le, thumbnail };
}

async function writeExif(u8, loc, groups, le, thumbnail) {
  const empty = Object.values(groups).every((l) => !l.length) && !thumbnail;
  let tiff = empty ? null : buildTiff(groups, { le, thumbnail });
  if (tiff && loc.fmt === 'jpeg' && tiff.length > 65527) {
    tiff = buildTiff(groups, { le, thumbnail: null });
    if (tiff.length > 65527) throw new Error('EXIF block is larger than 64 KB, cannot fit in a JPEG APP1 segment');
  }
  if (loc.fmt === 'jpeg') {
    return rebuildJpeg(u8, loc.parsed, { remove: (s) => s.kind === 'EXIF', insert: tiff ? [makeExifSegment(tiff)] : [] });
  }
  if (loc.fmt === 'png') {
    return rebuildPng(u8, loc.parsed, { remove: (c) => c.type === 'eXIf', insert: tiff ? [makeChunk('eXIf', tiff)] : [] });
  }
  return rebuildWebp(u8, loc.parsed, { EXIF: tiff });
}

async function mutateExif(u8, fn) {
  const cur = await readExifGroups(u8);
  const groups = JSON.parse(JSON.stringify(cur.groups, (k, v) => (v instanceof Uint8Array ? { __u8: Array.from(v) } : v)), (k, v) => (v && v.__u8 ? Uint8Array.from(v.__u8) : v));
  let thumb = cur.thumbnail;
  const res = fn(groups, thumb);
  if (res && res.thumbnail !== undefined) thumb = res.thumbnail;
  return writeExif(u8, cur, groups, cur.le, thumb);
}

function upsert(list, tag, type, value) {
  const i = list.findIndex((e) => e.tag === tag);
  const entry = { tag, type, value };
  if (i >= 0) list[i] = entry;
  else list.push(entry);
}

// ---------- public operations ----------
export async function setExifTag(u8, group, tag, type, rawInput) {
  const name = tagInfo(group, tag).name;
  const t = type || tagInfo(group, tag).type || 2;
  const value = parseValueInput(t, rawInput, name);
  return mutateExif(u8, (g) => {
    g[group] = g[group] || [];
    upsert(g[group], tag, t, value);
    if (group === 'GPS' && !g.GPS.some((e) => e.tag === 0)) upsert(g.GPS, 0, 1, [2, 3, 0, 0]);
  });
}

export async function setExifByName(u8, name, rawInput) {
  const f = findTag(name);
  if (!f) throw new Error(`Unknown tag ${name}`);
  return setExifTag(u8, f.group, f.tag, f.type, rawInput);
}

export async function deleteExifTag(u8, group, tag) {
  return mutateExif(u8, (g) => {
    if (g[group]) g[group] = g[group].filter((e) => e.tag !== tag);
    if (group === 'GPS' && g.GPS.length === 1 && g.GPS[0].tag === 0) g.GPS = [];
  });
}

export async function deleteExifGroup(u8, group) {
  return mutateExif(u8, (g) => {
    g[group] = [];
    if (group === 'Exif') g.Interop = [];
    if (group === 'IFD1') return { thumbnail: null };
    return undefined;
  });
}

export async function setGps(u8, { lat, lon, alt }) {
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw new Error('Latitude must be −90…90 and longitude −180…180');
  return mutateExif(u8, (g) => {
    upsert(g.GPS, 0, 1, [2, 3, 0, 0]);
    upsert(g.GPS, 1, 2, lat >= 0 ? 'N' : 'S');
    upsert(g.GPS, 2, 5, decimalToDms(lat));
    upsert(g.GPS, 3, 2, lon >= 0 ? 'E' : 'W');
    upsert(g.GPS, 4, 5, decimalToDms(lon));
    if (alt !== '' && alt != null && Number.isFinite(Number(alt))) {
      upsert(g.GPS, 5, 1, [Number(alt) < 0 ? 1 : 0]);
      upsert(g.GPS, 6, 5, [toRational(Math.abs(Number(alt)))]);
    }
  });
}

export async function removeThumbnail(u8) {
  return mutateExif(u8, (g) => {
    g.IFD1 = [];
    return { thumbnail: null };
  });
}

export async function setJpegComment(u8, text) {
  const p = parseJpeg(u8);
  const ins = text ? [makeSegment(0xfe, encodeUtf8(text))] : [];
  return rebuildJpeg(u8, p, { remove: (s) => s.marker === 0xfe, insert: ins });
}

export async function setPngText(u8, keyword, text, replaceOffset = null) {
  const p = await parsePng(u8);
  if (!keyword || keyword.length > 79) throw new Error('Keyword must be 1–79 characters');
  return rebuildPng(u8, p, {
    remove: (c) => (replaceOffset != null ? c.offset === replaceOffset : false),
    insert: [makeTextChunk(keyword, text)],
  });
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'cICP', 'mDCv', 'cLLi', 'acTL', 'fcTL', 'fdAT', 'CgBI']);

/** Remove everything that is not needed to display the image. */
export async function stripMetadata(u8, { keepIcc = true, keepOrientation = true } = {}) {
  let orientation = 1;
  try {
    const cur = await readExifGroups(u8);
    const o = cur.groups.IFD0.find((e) => e.tag === 0x0112);
    if (o) orientation = Array.isArray(o.value) ? o.value[0] : o.value;
  } catch { /* */ }
  let out;
  if (u8[0] === 0xff && u8[1] === 0xd8) {
    const p = parseJpeg(u8);
    out = rebuildJpeg(u8, p, {
      remove: (s) => s.marker === 0xfe || (s.marker >= 0xe1 && s.marker <= 0xef && s.kind !== 'Adobe' && !(keepIcc && s.kind === 'ICC Profile')),
      dropTrailing: true,
    });
  } else if (startsWith(u8, '\x89PNG')) {
    const p = await parsePng(u8);
    out = rebuildPng(u8, p, { remove: (c) => !(PNG_KEEP.has(c.type) || (keepIcc && c.type === 'iCCP')), dropTrailing: true });
  } else if (startsWith(u8, 'RIFF')) {
    const p = parseWebp(u8);
    out = rebuildWebp(u8, p, { EXIF: null, 'XMP ': null, C2PA: null, ...(keepIcc ? {} : { ICCP: null }) });
  } else throw new Error('Stripping is supported for JPEG, PNG and WebP');
  if (keepOrientation && orientation && orientation !== 1) {
    out = await mutateExif(out, (g) => {
      g.IFD0 = [{ tag: 0x0112, type: 3, value: [orientation] }];
    });
  }
  return out;
}

/** Remove a whole metadata block. kind: exif|xmp|iptc|icc|c2pa|comments|mpf|trailing|segment:<offset>|chunk:<offset> */
export async function deleteBlock(u8, kind) {
  if (u8[0] === 0xff && u8[1] === 0xd8) {
    const p = parseJpeg(u8);
    const map = {
      exif: (s) => s.kind === 'EXIF',
      xmp: (s) => s.kind === 'XMP' || s.kind === 'Extended XMP',
      iptc: (s) => s.kind === 'Photoshop IRB',
      photoshop: (s) => s.kind === 'Photoshop IRB',
      icc: (s) => s.kind === 'ICC Profile',
      c2pa: (s) => s.kind === 'JUMBF (C2PA)',
      comments: (s) => s.marker === 0xfe,
      mpf: (s) => s.kind === 'MPF (Multi-Picture)',
      ducky: (s) => s.kind && s.kind.startsWith('Ducky'),
    };
    if (kind === 'trailing') return rebuildJpeg(u8, p, { dropTrailing: true });
    if (kind.startsWith('segment:')) {
      const off = Number(kind.slice(8));
      return rebuildJpeg(u8, p, { remove: (s) => s.offset === off && ((s.marker >= 0xe0 && s.marker <= 0xef) || s.marker === 0xfe) });
    }
    const fn = map[kind];
    if (!fn) throw new Error(`Cannot delete ${kind} from JPEG`);
    return rebuildJpeg(u8, p, { remove: fn, dropTrailing: kind === 'mpf' });
  }
  if (startsWith(u8, '\x89PNG')) {
    const p = await parsePng(u8);
    const xmpOffsets = new Set(p.texts.filter((t) => t.keyword === 'XML:com.adobe.xmp' || /xmp/i.test(t.keyword)).map((t) => t.chunkOffset));
    const map = {
      exif: (c) => c.type === 'eXIf' || (['tEXt', 'zTXt', 'iTXt'].includes(c.type) && p.texts.some((t) => t.chunkOffset === c.offset && /Raw profile type (exif|APP1)/i.test(t.keyword))),
      xmp: (c) => xmpOffsets.has(c.offset),
      icc: (c) => c.type === 'iCCP',
      c2pa: (c) => c.type === 'caBX',
      comments: (c) => ['tEXt', 'zTXt', 'iTXt'].includes(c.type) && !xmpOffsets.has(c.offset),
      time: (c) => c.type === 'tIME',
      iptc: (c) => ['tEXt', 'zTXt', 'iTXt'].includes(c.type) && p.texts.some((t) => t.chunkOffset === c.offset && /iptc|8bim/i.test(t.keyword)),
    };
    if (kind === 'trailing') return rebuildPng(u8, p, { dropTrailing: true });
    if (kind.startsWith('chunk:')) {
      const off = Number(kind.slice(6));
      return rebuildPng(u8, p, { remove: (c) => c.offset === off && !PNG_KEEP.has(c.type) });
    }
    const fn = map[kind];
    if (!fn) throw new Error(`Cannot delete ${kind} from PNG`);
    return rebuildPng(u8, p, { remove: fn });
  }
  if (startsWith(u8, 'RIFF')) {
    const p = parseWebp(u8);
    const map = { exif: 'EXIF', xmp: 'XMP ', icc: 'ICCP', c2pa: 'C2PA' };
    if (kind.startsWith('chunk:')) {
      const off = Number(kind.slice(6));
      const c = p.chunks.find((x) => x.offset === off);
      if (c && Object.values(map).includes(c.type)) return rebuildWebp(u8, p, { [c.type]: null });
      throw new Error('This chunk cannot be removed');
    }
    if (!map[kind]) throw new Error(`Cannot delete ${kind} from WebP`);
    return rebuildWebp(u8, p, { [map[kind]]: null });
  }
  throw new Error('Unsupported format for editing');
}
