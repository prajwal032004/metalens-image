// JPEG segment parser, quality estimator and segment-level writer.
import { latin1, startsWith, u16be, u32be, concatBytes, encodeLatin1, writeU16be, smartText } from './bytes.js';

const MARKER_NAMES = {
  0xc0: 'SOF0 Baseline DCT', 0xc1: 'SOF1 Extended sequential DCT', 0xc2: 'SOF2 Progressive DCT', 0xc3: 'SOF3 Lossless',
  0xc5: 'SOF5 Differential sequential', 0xc6: 'SOF6 Differential progressive', 0xc7: 'SOF7 Differential lossless',
  0xc9: 'SOF9 Extended sequential (arithmetic)', 0xca: 'SOF10 Progressive (arithmetic)', 0xcb: 'SOF11 Lossless (arithmetic)',
  0xc4: 'DHT Huffman table', 0xcc: 'DAC Arithmetic coding', 0xdb: 'DQT Quantization table', 0xdd: 'DRI Restart interval',
  0xda: 'SOS Start of scan', 0xd8: 'SOI Start of image', 0xd9: 'EOI End of image', 0xfe: 'COM Comment',
};
for (let i = 0; i < 16; i++) MARKER_NAMES[0xe0 + i] = `APP${i}`;

const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const STD_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];

export function identifyApp(u8, seg) {
  const d = seg.dataStart;
  const m = seg.marker;
  if (m === 0xe0 && startsWith(u8, 'JFIF\0', d)) return 'JFIF';
  if (m === 0xe0 && startsWith(u8, 'JFXX\0', d)) return 'JFXX (thumbnail)';
  if (m === 0xe1 && startsWith(u8, 'Exif\0', d)) return 'EXIF';
  if (m === 0xe1 && startsWith(u8, 'http://ns.adobe.com/xap/1.0/\0', d)) return 'XMP';
  if (m === 0xe1 && startsWith(u8, 'http://ns.adobe.com/xmp/extension/\0', d)) return 'Extended XMP';
  if (m === 0xe2 && startsWith(u8, 'ICC_PROFILE\0', d)) return 'ICC Profile';
  if (m === 0xe2 && startsWith(u8, 'MPF\0', d)) return 'MPF (Multi-Picture)';
  if (m === 0xe2 && startsWith(u8, 'FPXR\0', d)) return 'FlashPix';
  if (m === 0xe3 && startsWith(u8, 'Meta\0', d)) return 'Kodak Meta';
  if (m === 0xeb && startsWith(u8, 'JP', d)) return 'JUMBF (C2PA)';
  if (m === 0xec && startsWith(u8, 'Ducky', d)) return 'Ducky (Save for Web)';
  if (m === 0xed && startsWith(u8, 'Photoshop 3.0\0', d)) return 'Photoshop IRB';
  if (m === 0xee && startsWith(u8, 'Adobe', d)) return 'Adobe';
  if (m === 0xe8 && startsWith(u8, 'SPIFF', d)) return 'SPIFF';
  if (m === 0xe9 && startsWith(u8, 'Mdl', d)) return 'Samsung';
  if (m === 0xea && startsWith(u8, 'AROT', d)) return 'Apple AROT';
  if (m === 0xe4 && startsWith(u8, 'PreviewImage', d)) return 'Preview image';
  if (m === 0xe7 && startsWith(u8, 'Qualcomm', d)) return 'Qualcomm';
  if (m === 0xfe) return 'Comment';
  return '';
}

/** Walk all JPEG segments. Returns segments + end-of-image position. */
export function parseJpeg(u8) {
  const segments = [];
  const info = { sof: null, dqt: [], comments: [], progressive: false, scans: 0, restartInterval: 0, adobe: null, jfif: null };
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  segments.push({ marker: 0xd8, name: 'SOI Start of image', offset: 0, length: 2, dataStart: 2, dataEnd: 2 });
  let o = 2;
  let eoi = -1;
  let guard = 0;
  while (o < u8.length - 1 && guard++ < 100000) {
    if (u8[o] !== 0xff) {
      // garbage – try to resync
      o++;
      continue;
    }
    let m = u8[o + 1];
    if (m === 0xff) {
      o++;
      continue;
    }
    if (m === 0xd9) {
      segments.push({ marker: m, name: MARKER_NAMES[m], offset: o, length: 2, dataStart: o + 2, dataEnd: o + 2 });
      eoi = o + 2;
      break;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      o += 2;
      continue;
    }
    const len = u16be(u8, o + 2);
    const seg = { marker: m, name: MARKER_NAMES[m] || `0xFF${m.toString(16).toUpperCase()}`, offset: o, length: len + 2, dataStart: o + 4, dataEnd: o + 2 + len };
    seg.kind = identifyApp(u8, seg);
    segments.push(seg);
    const d = seg.dataStart;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const comps = [];
      const n = u8[d + 5];
      for (let i = 0; i < n; i++) {
        const c = d + 6 + i * 3;
        comps.push({ id: u8[c], h: u8[c + 1] >> 4, v: u8[c + 1] & 15, tq: u8[c + 2] });
      }
      if (!info.sof) {
        info.sof = { marker: m, process: MARKER_NAMES[m], precision: u8[d], height: u16be(u8, d + 1), width: u16be(u8, d + 3), components: comps };
        info.progressive = m === 0xc2 || m === 0xc6 || m === 0xca;
      }
    } else if (m === 0xdb) {
      let p = d;
      while (p < seg.dataEnd) {
        const pq = u8[p] >> 4;
        const tq = u8[p] & 15;
        const vals = [];
        for (let i = 0; i < 64; i++) vals.push(pq ? u16be(u8, p + 1 + i * 2) : u8[p + 1 + i]);
        info.dqt.push({ id: tq, precision: pq ? 16 : 8, values: vals });
        p += 1 + 64 * (pq ? 2 : 1);
      }
    } else if (m === 0xfe) {
      info.comments.push(smartText(u8.subarray(d, seg.dataEnd)));
    } else if (m === 0xdd) {
      info.restartInterval = u16be(u8, d);
    } else if (seg.kind === 'Adobe') {
      info.adobe = { version: u16be(u8, d + 5), transform: { 0: 'Unknown (RGB/CMYK)', 1: 'YCbCr', 2: 'YCCK' }[u8[d + 11]] ?? u8[d + 11] };
    } else if (seg.kind === 'JFIF') {
      info.jfif = {
        version: `${u8[d + 5]}.${String(u8[d + 6]).padStart(2, '0')}`,
        units: { 0: 'aspect ratio', 1: 'dpi', 2: 'dpcm' }[u8[d + 7]],
        xDensity: u16be(u8, d + 8),
        yDensity: u16be(u8, d + 10),
        thumbW: u8[d + 12],
        thumbH: u8[d + 13],
      };
    }
    if (m === 0xda) {
      info.scans++;
      // skip entropy-coded data
      let p = seg.dataEnd;
      while (p < u8.length - 1) {
        if (u8[p] === 0xff) {
          const n = u8[p + 1];
          if (n !== 0 && !(n >= 0xd0 && n <= 0xd7) && n !== 0xff) break;
        }
        p++;
      }
      seg.scanEnd = p;
      o = p;
      continue;
    }
    o = seg.dataEnd;
  }
  info.eoi = eoi;
  info.trailing = eoi > 0 ? u8.length - eoi : 0;
  info.subsampling = subsampling(info.sof);
  info.quality = estimateQuality(info.dqt);
  return { segments, info };
}

function subsampling(sof) {
  if (!sof) return null;
  const c = sof.components;
  if (c.length === 1) return 'Grayscale (1 component)';
  if (c.length === 4) return 'CMYK / YCCK (4 components)';
  if (c.length < 3) return null;
  const [y, cb] = c;
  const h = y.h / cb.h;
  const v = y.v / cb.v;
  if (h === 1 && v === 1) return '4:4:4 (no chroma subsampling)';
  if (h === 2 && v === 1) return '4:2:2';
  if (h === 2 && v === 2) return '4:2:0';
  if (h === 1 && v === 2) return '4:4:0';
  if (h === 4 && v === 1) return '4:1:1';
  return `${y.h}x${y.v},${cb.h}x${cb.v}`;
}

export function estimateQuality(dqt) {
  if (!dqt || !dqt.length) return null;
  const est = (table, std) => {
    let sum = 0;
    let sumStd = 0;
    for (let i = 0; i < 64; i++) {
      sum += table[i];
      sumStd += std[i];
    }
    const scale = (sum / sumStd) * 100;
    const q = scale <= 100 ? (200 - scale) / 2 : 5000 / scale;
    return Math.max(1, Math.min(100, Math.round(q)));
  };
  // DQT values are stored in zig-zag order; sums are order-independent
  const luma = dqt.find((t) => t.id === 0) || dqt[0];
  const chroma = dqt.find((t) => t.id === 1);
  const ql = est(luma.values, STD_LUMA);
  const qc = chroma ? est(chroma.values, STD_CHROMA) : null;
  return { luma: ql, chroma: qc, estimate: qc ? Math.round((ql * 2 + qc) / 3) : ql, tables: dqt.length };
}

/** Return payload of APP segments of a given kind. */
export function appPayloads(u8, parsed, kind) {
  return parsed.segments.filter((s) => s.kind === kind).map((s) => ({ seg: s, data: u8.subarray(s.dataStart, s.dataEnd) }));
}

/** Rebuild a JPEG from a list of segments to keep plus optional inserts after SOI/APP0. */
export function rebuildJpeg(u8, parsed, { remove = () => false, insert = [], dropTrailing = false } = {}) {
  const parts = [u8.subarray(0, 2)];
  const segs = parsed.segments.filter((s) => s.marker !== 0xd8);
  let inserted = false;
  const doInsert = () => {
    if (inserted) return;
    inserted = true;
    for (const ins of insert) parts.push(ins);
  };
  // Insert after JFIF APP0 (if first) else right after SOI
  const first = segs[0];
  if (!(first && first.kind === 'JFIF')) doInsert();
  let i = 0;
  for (const s of segs) {
    if (s.marker === 0xd9) break;
    const keep = !remove(s);
    if (s.marker === 0xda) {
      // SOS + entropy data up to the next marker
      parts.push(u8.subarray(s.offset, s.scanEnd));
    } else if (keep) {
      parts.push(u8.subarray(s.offset, s.dataEnd));
    }
    if (i === 0 && s.kind === 'JFIF') doInsert();
    i++;
  }
  doInsert();
  const eoi = parsed.info.eoi > 0 ? parsed.info.eoi : u8.length;
  parts.push(new Uint8Array([0xff, 0xd9]));
  if (!dropTrailing && eoi < u8.length) parts.push(u8.subarray(eoi));
  return concatBytes(parts);
}

export function makeSegment(marker, payload) {
  if (payload.length + 2 > 0xffff) throw new Error(`Segment too large (${payload.length} bytes, max 65533)`);
  const out = new Uint8Array(payload.length + 4);
  out[0] = 0xff;
  out[1] = marker;
  writeU16be(out, 2, payload.length + 2);
  out.set(payload, 4);
  return out;
}

export function makeExifSegment(tiff) {
  return makeSegment(0xe1, concatBytes([encodeLatin1('Exif\0\0'), tiff]));
}

/** Scan a byte range for complete embedded JPEG streams (thumbnails, previews, MPF images, RAW previews). */
export function scanEmbeddedJpegs(u8, { skipOffsets = [], minSize = 2000, limit = 12 } = {}) {
  const found = [];
  for (let i = 0; i < u8.length - 4 && found.length < limit; i++) {
    if (u8[i] !== 0xff || u8[i + 1] !== 0xd8 || u8[i + 2] !== 0xff) continue;
    const m = u8[i + 3];
    if (!(m >= 0xc0 && m <= 0xfe)) continue;
    if (skipOffsets.includes(i)) continue;
    const sub = u8.subarray(i);
    let parsed;
    try {
      parsed = parseJpeg(sub);
    } catch {
      continue;
    }
    if (!parsed || !parsed.info.sof || parsed.info.eoi < 0) continue;
    const len = parsed.info.eoi;
    if (len < minSize) continue;
    found.push({ offset: i, length: len, width: parsed.info.sof.width, height: parsed.info.sof.height });
    i += len - 1;
  }
  return found;
}

export function readU32(u8, o) {
  return u32be(u8, o);
}
export { latin1 };
