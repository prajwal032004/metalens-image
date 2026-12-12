// ICC color profile parser.
import { u32be, u16be, fourCC, latin1, decodeUtf16, toHex } from './bytes.js';

const CLASSES = { scnr: 'Input device (scanner/camera)', mntr: 'Display device', prtr: 'Output device (printer)', link: 'Device link', spac: 'Color space conversion', abst: 'Abstract', nmcl: 'Named color' };
const PLATFORMS = { APPL: 'Apple', MSFT: 'Microsoft', SGI: 'Silicon Graphics', SUNW: 'Sun Microsystems', TGNT: 'Taligent' };
const INTENTS = ['Perceptual', 'Media-relative colorimetric', 'Saturation', 'ICC-absolute colorimetric'];
const TAG_NAMES = {
  desc: 'Profile description', cprt: 'Copyright', dmnd: 'Device manufacturer', dmdd: 'Device model', wtpt: 'Media white point',
  bkpt: 'Media black point', rXYZ: 'Red colorant', gXYZ: 'Green colorant', bXYZ: 'Blue colorant', rTRC: 'Red TRC', gTRC: 'Green TRC',
  bTRC: 'Blue TRC', kTRC: 'Gray TRC', chad: 'Chromatic adaptation', lumi: 'Luminance', meas: 'Measurement', tech: 'Technology',
  view: 'Viewing conditions', vued: 'Viewing cond. description', A2B0: 'A→B 0', A2B1: 'A→B 1', A2B2: 'A→B 2', B2A0: 'B→A 0', B2A1: 'B→A 1',
  B2A2: 'B→A 2', gamt: 'Gamut', chrm: 'Chromaticity', vcgt: 'Video card gamma table', ndin: 'Apple display native info', mmod: 'Apple make & model',
  cicp: 'CICP', lumt: 'Luminance', MS00: 'Microsoft WCS', dscm: 'Apple localized description', clrt: 'Colorant table', ciis: 'Colorimetric intent',
};

function s15(u8, o) {
  return ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) / 65536;
}

function readText(u8, off, size) {
  const type = fourCC(u8, off);
  if (type === 'desc') {
    const n = u32be(u8, off + 8);
    return latin1(u8, off + 12, off + 12 + n).replace(/\0+$/, '');
  }
  if (type === 'text') return latin1(u8, off + 8, off + size).replace(/\0+$/, '');
  if (type === 'mluc') {
    const count = u32be(u8, off + 8);
    const recSize = u32be(u8, off + 12);
    let best = null;
    for (let i = 0; i < count; i++) {
      const r = off + 16 + i * recSize;
      const lang = latin1(u8, r, r + 2);
      const len = u32be(u8, r + 4);
      const o2 = u32be(u8, r + 8);
      const s = decodeUtf16(u8.subarray(off + o2, off + o2 + len), false).replace(/\0+$/, '');
      if (!best || lang === 'en') best = s;
      if (lang === 'en') break;
    }
    return best;
  }
  return null;
}

export function parseIcc(u8) {
  if (u8.length < 132) return null;
  const v = u8[8];
  const out = {
    size: u32be(u8, 0),
    cmm: fourCC(u8, 4).replace(/\0/g, '').trim(),
    version: `${v}.${u8[9] >> 4}.${u8[9] & 15}`,
    class: CLASSES[fourCC(u8, 12)] || fourCC(u8, 12),
    colorSpace: fourCC(u8, 16).trim(),
    pcs: fourCC(u8, 20).trim(),
    created: `${u16be(u8, 24)}-${String(u16be(u8, 26)).padStart(2, '0')}-${String(u16be(u8, 28)).padStart(2, '0')} ${String(u16be(u8, 30)).padStart(2, '0')}:${String(u16be(u8, 32)).padStart(2, '0')}:${String(u16be(u8, 34)).padStart(2, '0')}`,
    signature: fourCC(u8, 36),
    platform: PLATFORMS[fourCC(u8, 40)] || fourCC(u8, 40).replace(/\0/g, '') || '—',
    flags: u32be(u8, 44),
    manufacturer: fourCC(u8, 48).replace(/\0/g, ''),
    model: u32be(u8, 52),
    intent: INTENTS[u32be(u8, 64)] || u32be(u8, 64),
    illuminant: [s15(u8, 68), s15(u8, 72), s15(u8, 76)].map((x) => x.toFixed(4)).join(', '),
    creator: fourCC(u8, 80).replace(/\0/g, ''),
    profileId: toHex(u8.subarray(84, 100)),
    tags: [],
  };
  if (/^0+$/.test(out.profileId)) out.profileId = '(not set)';
  const n = u32be(u8, 128);
  for (let i = 0; i < n && i < 200; i++) {
    const t = 132 + i * 12;
    if (t + 12 > u8.length) break;
    const sig = fourCC(u8, t);
    const off = u32be(u8, t + 4);
    const size = u32be(u8, t + 8);
    const tag = { sig, name: TAG_NAMES[sig] || sig, size, offset: off };
    if (off + size <= u8.length) {
      const type = fourCC(u8, off);
      tag.type = type;
      if (['desc', 'cprt', 'dmnd', 'dmdd', 'vued', 'dscm'].includes(sig)) tag.value = readText(u8, off, size);
      else if (type === 'XYZ ') tag.value = [s15(u8, off + 8), s15(u8, off + 12), s15(u8, off + 16)].map((x) => x.toFixed(4)).join(', ');
      else if (type === 'curv') {
        const cnt = u32be(u8, off + 8);
        tag.value = cnt === 0 ? 'Linear (gamma 1.0)' : cnt === 1 ? `Gamma ${(u16be(u8, off + 12) / 256).toFixed(3)}` : `${cnt}-point curve`;
      } else if (type === 'para') {
        const fn = u16be(u8, off + 8);
        tag.value = `Parametric curve type ${fn}, γ ${s15(u8, off + 12).toFixed(3)}`;
      } else if (type === 'sig ') tag.value = fourCC(u8, off + 8);
      else tag.value = `${type} · ${size} bytes`;
    }
    out.tags.push(tag);
  }
  out.description = out.tags.find((t) => t.sig === 'desc')?.value || '';
  out.copyright = out.tags.find((t) => t.sig === 'cprt')?.value || '';
  out.deviceMfg = out.tags.find((t) => t.sig === 'dmnd')?.value || '';
  out.deviceModel = out.tags.find((t) => t.sig === 'dmdd')?.value || '';
  out.gamut = guessGamut(out.description);
  return out;
}

function guessGamut(desc = '') {
  const d = desc.toLowerCase();
  if (d.includes('display p3') || d.includes('p3')) return 'Display P3 (wide gamut)';
  if (d.includes('adobe rgb')) return 'Adobe RGB (1998) (wide gamut)';
  if (d.includes('prophoto')) return 'ProPhoto RGB (very wide gamut)';
  if (d.includes('srgb')) return 'sRGB (standard gamut)';
  if (d.includes('rec2020') || d.includes('2020')) return 'Rec. 2020 (HDR/wide)';
  if (d.includes('cmyk') || d.includes('fogra') || d.includes('swop')) return 'CMYK print profile';
  if (d.includes('gray') || d.includes('grey')) return 'Grayscale';
  return '';
}

/** Reassemble ICC from JPEG APP2 chunks. */
export function assembleJpegIcc(payloads) {
  const parts = payloads
    .map((p) => ({ seq: p.data[12], data: p.data.subarray(14) }))
    .sort((a, b) => a.seq - b.seq);
  const total = parts.reduce((s, p) => s + p.data.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p.data, o);
    o += p.data.length;
  }
  return out;
}
