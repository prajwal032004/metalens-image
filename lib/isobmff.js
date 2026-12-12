// ISO Base Media File Format parser (HEIC/HEIF, AVIF, Canon CR3, JPEG XL container).
import { fourCC, u32be, u16be, u64be, latin1, utf8, toHex } from './bytes.js';

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'udta', 'iprp', 'ipco', 'moof', 'traf', 'edts', 'mvex', 'grpl']);
const FULLBOX_CONTAINERS = new Set(['meta']);
const CANON_UUID = '85c0b687820f11e08111f4ce462b6a48';
const CANON_PRVW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16';

export function isIsoBmff(u8) {
  return u8.length > 12 && (fourCC(u8, 4) === 'ftyp' || fourCC(u8, 4) === 'JXL ');
}

export const BRANDS = {
  heic: 'HEIC (HEVC image)', heix: 'HEIC (HEVC 10-bit+)', hevc: 'HEVC image sequence', hevx: 'HEVC sequence', heim: 'HEIF multi-layer',
  heis: 'HEIF scalable', mif1: 'HEIF image', msf1: 'HEIF sequence', avif: 'AVIF (AV1 image)', avis: 'AVIF sequence',
  crx: 'Canon CR3 RAW', jxl: 'JPEG XL', 'jxl ': 'JPEG XL', MiHE: 'HEIF', MiPr: 'HEIF progressive', miaf: 'MIAF', isom: 'ISO MP4', mp41: 'MP4 v1', mp42: 'MP4 v2', qt: 'QuickTime',
};

export function parseIsoBmff(u8) {
  const boxes = [];
  const out = {
    ftyp: null, items: [], locations: {}, refs: [], props: [], assoc: {}, primary: null, idat: null,
    canon: [], boxes, warnings: [],
  };

  function walk(start, end, depth, parentPath) {
    let o = start;
    let guard = 0;
    while (o + 8 <= end && guard++ < 5000) {
      let size = u32be(u8, o);
      let type = fourCC(u8, o + 4);
      let header = 8;
      if (size === 1) {
        size = u64be(u8, o + 8);
        header = 16;
      } else if (size === 0) size = end - o;
      if (size < header || o + size > end + 8) {
        out.warnings.push(`Bad box size at ${o} (${type})`);
        break;
      }
      const boxEnd = Math.min(o + size, end);
      let uuid = null;
      if (type === 'uuid') {
        uuid = toHex(u8.subarray(o + header, o + header + 16));
        header += 16;
      }
      const path = parentPath ? `${parentPath}/${type}` : type;
      const box = { type, offset: o, size, depth, path, uuid };
      if (boxes.length < 600) boxes.push(box);
      const ds = o + header;
      handle(box, ds, boxEnd, depth);
      o = boxEnd;
    }
  }

  function handle(box, ds, be, depth) {
    const t = box.type;
    if (CONTAINERS.has(t)) return walk(ds, be, depth + 1, box.path);
    if (FULLBOX_CONTAINERS.has(t)) {
      // QuickTime 'meta' is sometimes not a full box
      const maybeSize = u32be(u8, ds);
      const looksPlain = maybeSize > 8 && maybeSize < be - ds && /^[a-z]{4}$/i.test(fourCC(u8, ds + 4));
      return walk(looksPlain ? ds : ds + 4, be, depth + 1, box.path);
    }
    if (t === 'uuid' && (box.uuid === CANON_UUID || box.uuid === CANON_PRVW_UUID)) {
      return walk(ds, be, depth + 1, box.path);
    }
    switch (t) {
      case 'ftyp': {
        const compat = [];
        for (let p = ds + 8; p + 4 <= be; p += 4) compat.push(fourCC(u8, p).trim());
        out.ftyp = { major: fourCC(u8, ds).trim(), minor: u32be(u8, ds + 4), compatible: compat };
        break;
      }
      case 'pitm':
        out.primary = u8[ds] === 0 ? u16be(u8, ds + 4) : u32be(u8, ds + 4);
        break;
      case 'iinf': {
        const v = u8[ds];
        const start = ds + 4 + (v === 0 ? 2 : 4);
        walk(start, be, depth + 1, box.path);
        break;
      }
      case 'infe': {
        const v = u8[ds];
        let p = ds + 4;
        if (v >= 2) {
          const id = v === 2 ? u16be(u8, p) : u32be(u8, p);
          p += v === 2 ? 2 : 4;
          p += 2; // protection index
          const itemType = fourCC(u8, p);
          p += 4;
          const nz = u8.indexOf(0, p);
          const name = utf8(u8, p, nz < 0 || nz > be ? be : nz);
          p = nz + 1;
          let contentType = '';
          if (itemType === 'mime' && p < be) {
            const z2 = u8.indexOf(0, p);
            contentType = latin1(u8, p, z2 < 0 || z2 > be ? be : z2);
          }
          out.items.push({ id, type: itemType, name, contentType });
        }
        break;
      }
      case 'iloc':
        parseIloc(ds, be);
        break;
      case 'iref': {
        const v = u8[ds];
        let p = ds + 4;
        while (p + 8 <= be) {
          const size = u32be(u8, p);
          const rt = fourCC(u8, p + 4);
          let q = p + 8;
          const from = v === 0 ? u16be(u8, q) : u32be(u8, q);
          q += v === 0 ? 2 : 4;
          const n = u16be(u8, q);
          q += 2;
          const to = [];
          for (let i = 0; i < n; i++) {
            to.push(v === 0 ? u16be(u8, q) : u32be(u8, q));
            q += v === 0 ? 2 : 4;
          }
          out.refs.push({ type: rt, from, to });
          if (size < 8) break;
          p += size;
        }
        break;
      }
      case 'ipma': {
        const v = u8[ds];
        const flags = (u8[ds + 1] << 16) | (u8[ds + 2] << 8) | u8[ds + 3];
        let p = ds + 4;
        const n = u32be(u8, p);
        p += 4;
        for (let i = 0; i < n && p < be; i++) {
          const id = v < 1 ? u16be(u8, p) : u32be(u8, p);
          p += v < 1 ? 2 : 4;
          const cnt = u8[p++];
          const list = [];
          for (let j = 0; j < cnt; j++) {
            if (flags & 1) {
              list.push(u16be(u8, p) & 0x7fff);
              p += 2;
            } else {
              list.push(u8[p] & 0x7f);
              p += 1;
            }
          }
          out.assoc[id] = list;
        }
        break;
      }
      case 'idat':
        out.idat = { start: ds, end: be };
        break;
      case 'Exif':
        out.exifBox = { start: ds, end: be };
        break;
      case 'xml ':
        out.xmlBox = { start: ds, end: be };
        break;
      case 'jumb':
        out.jumbBoxes = out.jumbBoxes || [];
        out.jumbBoxes.push({ start: box.offset, end: be });
        break;
      case 'jxlc':
      case 'jxlp':
        out.jxl = true;
        break;
      default:
        if (box.path.includes('ipco')) out.props.push(parseProp(t, ds, be));
        if (/^CMT[1-4]$/.test(t)) out.canon.push({ name: t, start: ds, end: be });
        if (t === 'THMB' || t === 'PRVW') out.canon.push({ name: t, start: ds, end: be });
    }
  }

  function parseProp(t, ds, be) {
    const p = { type: t };
    try {
      if (t === 'ispe') {
        p.width = u32be(u8, ds + 4);
        p.height = u32be(u8, ds + 8);
      } else if (t === 'auxC') {
        const z = u8.indexOf(0, ds + 4);
        p.auxType = latin1(u8, ds + 4, z < 0 || z > be ? be : z);
      } else if (t === 'colr') {
        p.colourType = fourCC(u8, ds);
        if (p.colourType === 'nclx') {
          p.primaries = u16be(u8, ds + 4);
          p.transfer = u16be(u8, ds + 6);
          p.matrix = u16be(u8, ds + 8);
          p.fullRange = !!(u8[ds + 10] & 0x80);
        } else if (p.colourType === 'prof' || p.colourType === 'rICC') {
          p.icc = u8.subarray(ds + 4, be);
        }
      } else if (t === 'pixi') {
        const n = u8[ds + 4];
        p.bits = Array.from(u8.subarray(ds + 5, ds + 5 + n));
      } else if (t === 'irot') {
        p.angle = (u8[ds] & 3) * 90;
      } else if (t === 'imir') {
        p.axis = u8[ds] & 1 ? 'horizontal' : 'vertical';
      } else if (t === 'clli') {
        p.maxCLL = u16be(u8, ds);
        p.maxFALL = u16be(u8, ds + 2);
      } else if (t === 'hvcC') {
        p.profile = u8[ds + 1] & 0x1f;
        p.level = u8[ds + 12] / 30;
        p.chroma = ['4:0:0', '4:2:0', '4:2:2', '4:4:4'][u8[ds + 16] & 3];
        p.bitDepth = (u8[ds + 17] & 7) + 8;
      } else if (t === 'av1C') {
        p.profile = (u8[ds + 1] >> 5) & 7;
        p.bitDepth = u8[ds + 2] & 0x40 ? (u8[ds + 2] & 0x20 ? 12 : 10) : 8;
        p.mono = !!(u8[ds + 2] & 0x10);
      }
    } catch {
      /* ignore */
    }
    return p;
  }

  function readN(p, n) {
    if (n === 0) return 0;
    if (n === 2) return u16be(u8, p);
    if (n === 4) return u32be(u8, p);
    if (n === 8) return u64be(u8, p);
    return 0;
  }

  function parseIloc(ds, be) {
    const v = u8[ds];
    let p = ds + 4;
    const offSize = u8[p] >> 4;
    const lenSize = u8[p] & 15;
    const baseSize = u8[p + 1] >> 4;
    const idxSize = v === 1 || v === 2 ? u8[p + 1] & 15 : 0;
    p += 2;
    const count = v < 2 ? u16be(u8, p) : u32be(u8, p);
    p += v < 2 ? 2 : 4;
    for (let i = 0; i < count && p < be; i++) {
      const id = v < 2 ? u16be(u8, p) : u32be(u8, p);
      p += v < 2 ? 2 : 4;
      let method = 0;
      if (v === 1 || v === 2) {
        method = u16be(u8, p) & 15;
        p += 2;
      }
      p += 2; // data reference index
      const base = readN(p, baseSize);
      p += baseSize;
      const ec = u16be(u8, p);
      p += 2;
      const extents = [];
      for (let j = 0; j < ec; j++) {
        if (idxSize) p += idxSize;
        const off = readN(p, offSize);
        p += offSize;
        const len = readN(p, lenSize);
        p += lenSize;
        extents.push({ offset: base + off, length: len });
      }
      out.locations[id] = { method, extents };
    }
  }

  walk(0, u8.length, 0, '');
  return out;
}

/** Get the bytes of a HEIF item (concatenating extents). */
export function itemData(u8, iso, id) {
  const loc = iso.locations[id];
  if (!loc) return null;
  const parts = [];
  let total = 0;
  for (const e of loc.extents) {
    const base = loc.method === 1 && iso.idat ? iso.idat.start : 0;
    const start = base + e.offset;
    const len = e.length || (u8.length - start);
    if (start + len > u8.length) return null;
    parts.push(u8.subarray(start, start + len));
    total += len;
  }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function itemProps(iso, id) {
  const idx = iso.assoc[id] || [];
  return idx.map((i) => iso.props[i - 1]).filter(Boolean);
}

export const AUX_TYPES = {
  'urn:mpeg:hevc:2015:auxid:1': 'Alpha plane',
  'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha': 'Alpha plane',
  'urn:mpeg:hevc:2015:auxid:2': 'Depth map',
  'urn:mpeg:mpegB:cicp:systems:auxiliary:depth': 'Depth map',
  'urn:com:apple:photo:2018:aux:portraiteffectsmatte': 'Apple Portrait effects matte',
  'urn:com:apple:photo:2019:aux:semanticskinmatte': 'Apple Semantic skin matte',
  'urn:com:apple:photo:2019:aux:semantichairmatte': 'Apple Semantic hair matte',
  'urn:com:apple:photo:2019:aux:semanticteethmatte': 'Apple Semantic teeth matte',
  'urn:com:apple:photo:2020:aux:semanticskymatte': 'Apple Semantic sky matte',
  'urn:com:apple:photo:2020:aux:hdrgainmap': 'Apple HDR gain map',
  'urn:com:apple:photo:2023:aux:hdrgainmap': 'Apple HDR gain map',
  'urn:iso:std:iso:ts:21496:-1': 'ISO 21496-1 gain map',
};
