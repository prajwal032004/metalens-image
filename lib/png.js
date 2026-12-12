// PNG chunk parser and writer.
import { fourCC, u32be, latin1, utf8, inflate, concatBytes, encodeLatin1, encodeUtf8, writeU32be, startsWith } from './bytes.js';
import { crc32 } from './hash.js';

const CHUNK_INFO = {
  IHDR: 'Image header', PLTE: 'Palette', IDAT: 'Image data', IEND: 'Image end', tRNS: 'Transparency',
  cHRM: 'Primary chromaticities', gAMA: 'Gamma', iCCP: 'Embedded ICC profile', sBIT: 'Significant bits',
  sRGB: 'Standard RGB color space', cICP: 'Coding-independent code points (HDR)', mDCv: 'Mastering display color volume',
  cLLi: 'Content light level', tEXt: 'Text', zTXt: 'Compressed text', iTXt: 'International text', bKGD: 'Background color',
  hIST: 'Histogram', pHYs: 'Physical pixel dimensions', sPLT: 'Suggested palette', eXIf: 'EXIF', tIME: 'Last modification time',
  acTL: 'Animation control (APNG)', fcTL: 'Frame control (APNG)', fdAT: 'Frame data (APNG)', caBX: 'C2PA / JUMBF manifest',
  iDOT: 'Apple parallel-decoding info', vpAg: 'Virtual page', orNT: 'Orientation', CgBI: 'Apple iOS optimized PNG',
};

const COLOR_TYPES = { 0: 'Grayscale', 2: 'Truecolor (RGB)', 3: 'Indexed (palette)', 4: 'Grayscale + alpha', 6: 'Truecolor + alpha (RGBA)' };

export function isPng(u8) {
  return startsWith(u8, '\x89PNG\r\n\x1a\n');
}

export async function parsePng(u8) {
  const chunks = [];
  const texts = [];
  const info = { ihdr: null, frames: 0, animation: null, physical: null, time: null, gamma: null, srgb: null, chrm: null, sbit: null, cicp: null };
  let exif = null;
  let iccp = null;
  let cabx = [];
  let o = 8;
  while (o + 8 <= u8.length) {
    const len = u32be(u8, o);
    const type = fourCC(u8, o + 4);
    const dataStart = o + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > u8.length) {
      chunks.push({ type, length: len, offset: o, dataStart, dataEnd: u8.length, truncated: true });
      break;
    }
    const storedCrc = u32be(u8, dataEnd);
    const crcOk = crc32(u8.subarray(o + 4, dataEnd)) === storedCrc;
    const chunk = { type, length: len, offset: o, dataStart, dataEnd, crcOk, desc: CHUNK_INFO[type] || '' };
    chunks.push(chunk);
    const d = u8.subarray(dataStart, dataEnd);
    try {
      switch (type) {
        case 'IHDR':
          info.ihdr = {
            width: u32be(d, 0), height: u32be(d, 4), bitDepth: d[8], colorType: COLOR_TYPES[d[9]] || d[9], colorTypeId: d[9],
            compression: d[10], filter: d[11], interlace: d[12] ? 'Adam7 interlaced' : 'Non-interlaced',
          };
          break;
        case 'tEXt': {
          const z = d.indexOf(0);
          texts.push({ type, keyword: latin1(d, 0, z), text: latin1(d, z + 1), chunkOffset: o });
          break;
        }
        case 'zTXt': {
          const z = d.indexOf(0);
          let text = '';
          try {
            text = latin1(await inflate(d.subarray(z + 2)));
          } catch (e) {
            text = `[compressed text could not be inflated: ${e.message}]`;
          }
          texts.push({ type, keyword: latin1(d, 0, z), text, compressed: true, chunkOffset: o });
          break;
        }
        case 'iTXt': {
          const z = d.indexOf(0);
          const keyword = latin1(d, 0, z);
          const compFlag = d[z + 1];
          let p = z + 3;
          const langEnd = d.indexOf(0, p);
          const lang = latin1(d, p, langEnd);
          p = langEnd + 1;
          const tkEnd = d.indexOf(0, p);
          const translated = utf8(d, p, tkEnd);
          p = tkEnd + 1;
          let text;
          if (compFlag) {
            try {
              text = utf8(await inflate(d.subarray(p)));
            } catch (e) {
              text = `[compressed: ${e.message}]`;
            }
          } else text = utf8(d, p);
          texts.push({ type, keyword, text, lang, translated, compressed: !!compFlag, chunkOffset: o });
          break;
        }
        case 'eXIf':
          exif = d;
          break;
        case 'iCCP': {
          const z = d.indexOf(0);
          iccp = { name: latin1(d, 0, z), compressed: d.subarray(z + 2) };
          try {
            iccp.data = await inflate(iccp.compressed);
          } catch {
            /* ignore */
          }
          break;
        }
        case 'pHYs': {
          const unit = d[8];
          const x = u32be(d, 0);
          const y = u32be(d, 4);
          info.physical = { x, y, unit: unit === 1 ? 'meter' : 'unknown', dpiX: unit === 1 ? Math.round(x * 0.0254) : null, dpiY: unit === 1 ? Math.round(y * 0.0254) : null };
          break;
        }
        case 'tIME':
          info.time = `${(d[0] << 8) | d[1]}-${String(d[2]).padStart(2, '0')}-${String(d[3]).padStart(2, '0')} ${String(d[4]).padStart(2, '0')}:${String(d[5]).padStart(2, '0')}:${String(d[6]).padStart(2, '0')} UTC`;
          break;
        case 'gAMA':
          info.gamma = (u32be(d, 0) / 100000).toFixed(5);
          break;
        case 'sRGB':
          info.srgb = ['Perceptual', 'Relative colorimetric', 'Saturation', 'Absolute colorimetric'][d[0]] || d[0];
          break;
        case 'cHRM': {
          const v = [];
          for (let i = 0; i < 8; i++) v.push(u32be(d, i * 4) / 100000);
          info.chrm = { white: [v[0], v[1]], red: [v[2], v[3]], green: [v[4], v[5]], blue: [v[6], v[7]] };
          break;
        }
        case 'sBIT':
          info.sbit = Array.from(d).join(', ');
          break;
        case 'cICP':
          info.cicp = { primaries: d[0], transfer: d[1], matrix: d[2], fullRange: d[3] };
          break;
        case 'acTL':
          info.animation = { frames: u32be(d, 0), plays: u32be(d, 4) || 'infinite' };
          break;
        case 'fcTL':
          info.frames++;
          break;
        case 'caBX':
          cabx.push(d);
          break;
        default:
      }
    } catch (e) {
      chunk.error = e.message;
    }
    o = dataEnd + 4;
    if (type === 'IEND') break;
  }
  const iendEnd = o;
  const trailing = u8.length > iendEnd ? u8.length - iendEnd : 0;
  return { chunks, texts, info, exif, iccp, cabx, trailing, iendEnd };
}

export function makeChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  writeU32be(out, 0, data.length);
  out.set(encodeLatin1(type), 4);
  out.set(data, 8);
  writeU32be(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function makeTextChunk(keyword, text) {
  // Use tEXt for Latin-1 safe text, iTXt otherwise
  const isLatin1 = /^[\x00-\xff]*$/.test(text);
  if (isLatin1) return makeChunk('tEXt', concatBytes([encodeLatin1(keyword), new Uint8Array([0]), encodeLatin1(text)]));
  return makeChunk('iTXt', concatBytes([encodeLatin1(keyword), new Uint8Array([0, 0, 0, 0, 0]), encodeUtf8(text)]));
}

/** Rebuild PNG: remove chunks matching `remove`, insert `insert` chunks before the first IDAT (or after IHDR). */
export function rebuildPng(u8, parsed, { remove = () => false, insert = [], dropTrailing = false } = {}) {
  const parts = [u8.subarray(0, 8)];
  let inserted = false;
  for (const c of parsed.chunks) {
    if (c.type === 'IDAT' && !inserted) {
      parts.push(...insert);
      inserted = true;
    }
    if (c.type === 'IEND' && !inserted) {
      parts.push(...insert);
      inserted = true;
    }
    if (remove(c)) continue;
    parts.push(u8.subarray(c.offset, c.dataEnd + 4));
  }
  if (!dropTrailing && parsed.trailing) parts.push(u8.subarray(parsed.iendEnd));
  return concatBytes(parts);
}

/** ImageMagick style "Raw profile type xxx" hex text → bytes */
export function decodeRawProfile(text) {
  const m = text.match(/^\s*\n?\s*([a-z0-9]+)\s*\n\s*(\d+)\s*\n([\s\S]*)$/i);
  if (!m) return null;
  const hex = m[3].replace(/[^0-9a-f]/gi, '');
  const out = new Uint8Array(Math.min(Number(m[2]), hex.length >> 1));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return { kind: m[1].toLowerCase(), data: out };
}
