// Orchestrates all parsers into a single report object.
import { toU8, latin1, startsWith, u32be, u16le, u32le, fourCC, indexOfBytes, smartText, utf8, base64ToBytes, printableStrings, toHex, decodeUtf16 } from './bytes.js';
import { parseTiff, isTiffHeader, formatEntryValue, dmsToDecimal, rationalToNumber, decodeXP } from './tiff.js';
import { tagInfo } from './tags.js';
import { parseJpeg, appPayloads, scanEmbeddedJpegs } from './jpeg.js';
import { isPng, parsePng, decodeRawProfile } from './png.js';
import { isWebp, parseWebp } from './webp.js';
import { isGif, parseGif } from './gif.js';
import { isIsoBmff, parseIsoBmff, itemData, itemProps, AUX_TYPES, BRANDS } from './isobmff.js';
import { flattenXmp, scanXmpPackets } from './xmp.js';
import { parseIptc, parsePhotoshop, psThumbnail } from './iptc.js';
import { parseIcc, assembleJpegIcc } from './icc.js';
import { assembleJpegJumbf, findJumbfInBytes, interpretC2pa } from './c2pa.js';
import { detectAi } from './ai.js';
import { computeHashes } from './hash.js';

const RAW_EXT = ['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'orf', 'rw2', 'raf', 'pef', 'srw', '3fr', 'erf', 'kdc', 'dcr', 'mos', 'mrw', 'x3f', 'iiq', 'rwl', 'gpr'];

function detectFormat(u8, name = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (u8[0] === 0xff && u8[1] === 0xd8) return { id: 'jpeg', name: 'JPEG', mime: 'image/jpeg', ext: 'jpg' };
  if (isPng(u8)) return { id: 'png', name: 'PNG', mime: 'image/png', ext: 'png' };
  if (isWebp(u8)) return { id: 'webp', name: 'WebP', mime: 'image/webp', ext: 'webp' };
  if (isGif(u8)) return { id: 'gif', name: 'GIF', mime: 'image/gif', ext: 'gif' };
  if (startsWith(u8, 'FUJIFILMCCD-RAW')) return { id: 'raf', name: 'Fujifilm RAF (RAW)', mime: 'image/x-fuji-raf', ext: 'raf', raw: true };
  if (startsWith(u8, 'FOVb')) return { id: 'x3f', name: 'Sigma X3F (RAW)', mime: 'image/x-sigma-x3f', ext: 'x3f', raw: true };
  if (startsWith(u8, '\0MRM')) return { id: 'mrw', name: 'Minolta MRW (RAW)', mime: 'image/x-minolta-mrw', ext: 'mrw', raw: true };
  if (startsWith(u8, '8BPS')) return { id: 'psd', name: 'Photoshop PSD', mime: 'image/vnd.adobe.photoshop', ext: 'psd' };
  if (startsWith(u8, 'BM')) return { id: 'bmp', name: 'BMP', mime: 'image/bmp', ext: 'bmp' };
  if (u8[0] === 0xff && u8[1] === 0x0a) return { id: 'jxl', name: 'JPEG XL (codestream)', mime: 'image/jxl', ext: 'jxl' };
  if (startsWith(u8, '\0\0\x01\0')) return { id: 'ico', name: 'ICO', mime: 'image/x-icon', ext: 'ico' };
  if (isIsoBmff(u8)) {
    if (fourCC(u8, 4) === 'JXL ') return { id: 'jxl', name: 'JPEG XL (container)', mime: 'image/jxl', ext: 'jxl' };
    const brand = fourCC(u8, 8).trim();
    if (brand === 'crx') return { id: 'cr3', name: 'Canon CR3 (RAW)', mime: 'image/x-canon-cr3', ext: 'cr3', raw: true, iso: true };
    if (brand === 'avif' || brand === 'avis') return { id: 'avif', name: 'AVIF', mime: 'image/avif', ext: 'avif', iso: true };
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'MiHE'].includes(brand)) return { id: 'heic', name: brand === 'mif1' ? 'HEIF' : 'HEIC', mime: 'image/heic', ext: 'heic', iso: true };
    return { id: 'isobmff', name: `ISO-BMFF (${BRANDS[brand] || brand})`, mime: 'application/octet-stream', ext, iso: true };
  }
  if (isTiffHeader(u8)) {
    let kind = { id: 'tiff', name: 'TIFF', mime: 'image/tiff', ext: 'tif' };
    if (startsWith(u8, 'CR', 8)) kind = { id: 'cr2', name: 'Canon CR2 (RAW)', mime: 'image/x-canon-cr2', ext: 'cr2', raw: true };
    else if (u8[2] === 0x52) kind = { id: 'orf', name: 'Olympus ORF (RAW)', mime: 'image/x-olympus-orf', ext: 'orf', raw: true };
    else if (u8[2] === 0x55) kind = { id: 'rw2', name: 'Panasonic RW2 (RAW)', mime: 'image/x-panasonic-rw2', ext: 'rw2', raw: true };
    else if (RAW_EXT.includes(ext)) kind = { id: ext, name: `${ext.toUpperCase()} (RAW)`, mime: `image/x-${ext}`, ext, raw: true };
    return { ...kind, tiff: true };
  }
  const head = latin1(u8, 0, 512);
  if (/<svg[\s>]/i.test(head) || (head.startsWith('<?xml') && latin1(u8, 0, 4096).includes('<svg'))) return { id: 'svg', name: 'SVG', mime: 'image/svg+xml', ext: 'svg' };
  return { id: 'unknown', name: 'Unknown', mime: 'application/octet-stream', ext };
}

function findTiffStart(u8, from, to) {
  for (let i = from; i < Math.min(to, from + 64); i++) if (isTiffHeader(u8, i)) return i;
  return -1;
}

export async function analyzeImage(input, file = {}) {
  const u8 = toU8(input);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const format = detectFormat(u8, file.name || '');
  const R = {
    format,
    size: u8.length,
    file: { name: file.name || 'image', size: u8.length, type: file.type || '', lastModified: file.lastModified || null, relativePath: file.webkitRelativePath || '' },
    tiffBlocks: [],
    exif: { entries: [], le: false, blocks: [] },
    xmpPackets: [],
    xmp: { props: [], namespaces: {}, toolkit: null },
    iptc: [],
    photoshop: [],
    icc: null,
    iccSource: null,
    c2pa: null,
    jumbf: [],
    previews: [],
    aux: [],
    structure: { items: [], info: {} },
    raw: null,
    comments: [],
    pngTexts: [],
    trailing: null,
    warnings: [],
    dims: null,
    editable: { exif: ['jpeg', 'png', 'webp'].includes(format.id), pngText: format.id === 'png', jpegComment: format.id === 'jpeg', strip: ['jpeg', 'png', 'webp'].includes(format.id) },
    raw_u8: u8,
  };
  const xmpStrings = [];
  let iptcBytes = null;
  let psBytes = null;
  let iccBytes = null;
  const jumbfBlobs = [];
  const knownJpegOffsets = [0];
  const addPreview = (p) => R.previews.push(p);

  try {
    switch (format.id) {
      case 'jpeg':
        await parseJpegFile();
        break;
      case 'png':
        await parsePngFile();
        break;
      case 'webp':
        parseWebpFile();
        break;
      case 'gif':
        parseGifFile();
        break;
      case 'heic': case 'avif': case 'cr3': case 'isobmff': case 'jxl':
        if (isIsoBmff(u8)) parseIsoFile();
        break;
      case 'raf':
        parseRaf();
        break;
      case 'psd':
        parsePsd();
        break;
      case 'bmp':
        parseBmp();
        break;
      case 'svg':
        parseSvg();
        break;
      default:
        if (format.tiff) parseTiffFile();
    }
  } catch (e) {
    R.warnings.push(`Parser error: ${e.message}`);
  }

  // ----- format specific parsers -----
  async function parseJpegFile() {
    const p = parseJpeg(u8);
    if (!p) return;
    R.jpeg = p;
    const { info } = p;
    R.dims = info.sof ? { width: info.sof.width, height: info.sof.height } : null;
    R.comments.push(...info.comments.map((c) => ({ source: 'JPEG COM', text: c })));
    R.structure.items = p.segments.map((s) => ({ name: s.name, kind: s.kind || '', offset: s.offset, length: s.marker === 0xda ? (s.scanEnd - s.offset) : s.length }));
    // EXIF
    const exifSegs = appPayloads(u8, p, 'EXIF');
    exifSegs.forEach((s, i) => R.tiffBlocks.push({ source: i === 0 ? 'APP1 EXIF' : `APP1 EXIF #${i + 1}`, start: s.seg.dataStart + 6 }));
    // XMP
    appPayloads(u8, p, 'XMP').forEach((s) => xmpStrings.push({ source: 'APP1 XMP', xml: utf8(s.data, 29) }));
    // Extended XMP
    const ext = appPayloads(u8, p, 'Extended XMP');
    if (ext.length) {
      const byGuid = {};
      for (const s of ext) {
        const d = s.data;
        const guid = latin1(d, 35, 67);
        const full = u32be(d, 67);
        const off = u32be(d, 71);
        byGuid[guid] = byGuid[guid] || { full, parts: [] };
        byGuid[guid].parts.push({ off, data: d.subarray(75) });
      }
      for (const [guid, g] of Object.entries(byGuid)) {
        const buf = new Uint8Array(g.full);
        for (const part of g.parts) if (part.off + part.data.length <= g.full) buf.set(part.data, part.off);
        xmpStrings.push({ source: `Extended XMP (${guid.slice(0, 8)}…)`, xml: utf8(buf) });
      }
    }
    // ICC
    const icc = appPayloads(u8, p, 'ICC Profile');
    if (icc.length) {
      iccBytes = assembleJpegIcc(icc);
      R.iccSource = `APP2 ICC_PROFILE (${icc.length} segment${icc.length > 1 ? 's' : ''})`;
    }
    // Photoshop
    const ps = appPayloads(u8, p, 'Photoshop IRB');
    if (ps.length) {
      // concatenate multi-segment IRBs
      psBytes = ps.length === 1 ? ps[0].data : new Uint8Array(ps.reduce((a, s, i) => [...a, ...(i ? s.data.subarray(14) : s.data)], []));
    }
    // JUMBF / C2PA
    const app11 = appPayloads(u8, p, 'JUMBF (C2PA)');
    if (app11.length) jumbfBlobs.push(...assembleJpegJumbf(app11));
    // MPF
    const mpf = appPayloads(u8, p, 'MPF (Multi-Picture)')[0];
    if (mpf) parseMpf(mpf.seg.dataStart + 4);
    // Ducky
    const ducky = appPayloads(u8, p, 'Ducky (Save for Web)')[0];
    if (ducky) R.structure.info['Ducky quality'] = ducky.data[10] ?? '—';
    // Trailing data
    if (info.trailing > 0) analyzeTrailing(info.eoi);
  }

  function parseMpf(tiffStart) {
    const t = parseTiff(u8, tiffStart, { group: 'MPF', maxChain: 2 });
    const entries = t.entries;
    const mpEntry = entries.find((e) => e.tag === 0xb002);
    const images = [];
    if (mpEntry && mpEntry.value instanceof Uint8Array) {
      const d = mpEntry.value;
      const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      for (let i = 0; i + 16 <= d.length; i += 16) {
        const attr = dv.getUint32(i, t.le);
        const size = dv.getUint32(i + 4, t.le);
        const off = dv.getUint32(i + 8, t.le);
        const type = attr & 0xffffff;
        const typeName = { 0x030000: 'Baseline MP primary image', 0x010001: 'Large thumbnail (VGA)', 0x010002: 'Large thumbnail (Full HD)', 0x020001: 'Multi-frame panorama', 0x020002: 'Multi-frame disparity (stereo/depth)', 0x020003: 'Multi-frame multi-angle', 0x000000: 'Undefined (often gain map / depth)' }[type] || `type 0x${type.toString(16)}`;
        const abs = off === 0 ? 0 : tiffStart + off;
        images.push({ index: i / 16 + 1, type: typeName, size, offset: abs, dependent: !!(attr & 0x80000000), representative: !!(attr & 0x20000000) });
        if (off !== 0 && abs + size <= u8.length && u8[abs] === 0xff && u8[abs + 1] === 0xd8) {
          knownJpegOffsets.push(abs);
          const sub = u8.subarray(abs, abs + size);
          const sp = parseJpeg(sub);
          // look for gain-map XMP inside
          let kind = type === 0x020002 ? 'depth' : type === 0x010001 || type === 0x010002 ? 'preview' : 'aux';
          const xmpInside = sp ? appPayloads(sub, sp, 'XMP').map((s) => utf8(s.data, 29)).join('') : '';
          let label = `MPF image #${i / 16 + 1} – ${typeName}`;
          if (/hdrgm:|GainMap/i.test(xmpInside)) {
            kind = 'gainmap';
            label = `MPF image #${i / 16 + 1} – HDR gain map (Ultra HDR / ISO 21496-1)`;
          }
          addPreview({ label, source: 'APP2 MPF', mime: 'image/jpeg', bytes: sub, width: sp?.info?.sof?.width, height: sp?.info?.sof?.height, kind });
        }
      }
    }
    R.mpf = { entries: entries.map((e) => ({ name: tagInfo('MPF', e.tag).name, value: e.tag === 0xb002 ? `${images.length} entries` : formatEntryValue(e, tagInfo('MPF', e.tag).name) })), images };
  }

  function analyzeTrailing(start) {
    const tail = u8.subarray(start);
    const sigs = [];
    const check = (pat, label) => {
      const i = indexOfBytes(tail, pat);
      if (i >= 0) sigs.push(`${label} at +${i}`);
    };
    check('\xff\xd8\xff', 'JPEG image');
    check('PK\x03\x04', 'ZIP archive');
    check('%PDF', 'PDF document');
    check('Rar!', 'RAR archive');
    check('7z\xbc\xaf', '7-Zip archive');
    check('ftyp', 'MP4/MOV video (motion photo?)');
    check('\x89PNG', 'PNG image');
    check('SEFH', 'Samsung SEF trailer');
    check('MotionPhoto_Data', 'Samsung Motion Photo');
    R.trailing = { offset: start, length: tail.length, signatures: sigs, strings: printableStrings(tail.subarray(0, 4096), 6, 12), hex: toHex(tail, 64, ' ') };
  }

  async function parsePngFile() {
    const p = await parsePng(u8);
    R.png = p;
    const ih = p.info.ihdr;
    R.dims = ih ? { width: ih.width, height: ih.height } : null;
    R.structure.items = p.chunks.map((c) => ({ name: c.type, kind: c.desc + (c.crcOk === false ? ' ⚠ CRC mismatch' : ''), offset: c.offset, length: c.length + 12 }));
    if (p.exif) {
      const start = startsWith(p.exif, 'Exif\0\0') ? 6 : 0;
      R.tiffBlocks.push({ source: 'eXIf chunk', start: p.exif.byteOffset - u8.byteOffset + start });
    }
    if (p.iccp?.data) {
      iccBytes = p.iccp.data;
      R.iccSource = `iCCP chunk ("${p.iccp.name}")`;
    }
    if (p.cabx.length) jumbfBlobs.push(...p.cabx);
    for (const t of p.texts) {
      if (t.keyword === 'XML:com.adobe.xmp') {
        xmpStrings.push({ source: `${t.type} XML:com.adobe.xmp`, xml: t.text });
        continue;
      }
      const raw = t.keyword.startsWith('Raw profile type') ? decodeRawProfile(t.text) : null;
      if (raw) {
        if (raw.kind === 'exif' || raw.kind === 'APP1'.toLowerCase()) {
          // keep bytes alive in R so offsets work through a separate parse
          const d = raw.data;
          const s = startsWith(d, 'Exif\0\0') ? 6 : 0;
          const t2 = parseTiff(d, s);
          R.exifExtra = R.exifExtra || [];
          R.exifExtra.push({ source: `PNG ${t.keyword}`, parsed: t2 });
        } else if (raw.kind === 'xmp') xmpStrings.push({ source: `PNG ${t.keyword}`, xml: utf8(raw.data) });
        else if (raw.kind === 'iptc') iptcBytes = raw.data;
        else if (raw.kind === '8bim') psBytes = raw.data;
        else if (raw.kind === 'icc' || raw.kind === 'icm') { iccBytes = iccBytes || raw.data; R.iccSource = R.iccSource || `PNG ${t.keyword}`; }
      }
      R.pngTexts.push(t);
    }
    if (p.trailing) analyzeTrailing(p.iendEnd);
  }

  function parseWebpFile() {
    const p = parseWebp(u8);
    R.webp = p;
    R.dims = p.info.width ? { width: p.info.width, height: p.info.height } : null;
    R.structure.items = p.chunks.map((c) => ({ name: c.type, kind: c.desc, offset: c.offset, length: c.length + 8 }));
    if (p.exif) {
      const s = startsWith(p.exif, 'Exif\0\0') ? 6 : 0;
      R.tiffBlocks.push({ source: 'EXIF chunk', start: p.exif.byteOffset - u8.byteOffset + s });
    }
    if (p.xmp) xmpStrings.push({ source: 'XMP chunk', xml: utf8(p.xmp) });
    if (p.icc) { iccBytes = p.icc; R.iccSource = 'ICCP chunk'; }
    if (p.c2pa) jumbfBlobs.push(p.c2pa);
  }

  function parseGifFile() {
    const p = parseGif(u8);
    R.gif = p;
    R.dims = { width: p.info.width, height: p.info.height };
    R.structure.items = p.blocks.slice(0, 200).map((b) => ({ name: b.type, kind: '', offset: b.offset, length: b.length || 1 }));
    if (p.xmp) xmpStrings.push({ source: 'GIF XMP application extension', xml: p.xmp });
    R.comments.push(...p.info.comments.map((c) => ({ source: 'GIF comment', text: c })));
  }

  function parseIsoFile() {
    const iso = parseIsoBmff(u8);
    R.iso = iso;
    R.structure.items = iso.boxes.slice(0, 400).map((b) => ({ name: `${'  '.repeat(b.depth)}${b.type}`, kind: b.uuid ? `uuid ${b.uuid}` : '', offset: b.offset, length: b.size }));
    // Exif item(s)
    for (const it of iso.items) {
      if (it.type === 'Exif') {
        const d = itemData(u8, iso, it.id);
        if (d && d.length > 8) {
          const abs = d.byteOffset - u8.byteOffset;
          let start = abs + 4 + u32be(d, 0);
          if (!isTiffHeader(u8, start)) start = findTiffStart(u8, abs, abs + d.length);
          if (start >= 0) R.tiffBlocks.push({ source: `HEIF Exif item #${it.id}`, start });
        }
      } else if (it.type === 'mime' && /xml|xmp|rdf/i.test(it.contentType)) {
        const d = itemData(u8, iso, it.id);
        if (d) xmpStrings.push({ source: `HEIF XMP item #${it.id}`, xml: utf8(d) });
      } else if (it.type === 'mime' && /c2pa|jumbf/i.test(it.contentType)) {
        const d = itemData(u8, iso, it.id);
        if (d) jumbfBlobs.push(d);
      }
    }
    if (iso.exifBox) {
      const start = findTiffStart(u8, iso.exifBox.start, iso.exifBox.end);
      if (start >= 0) R.tiffBlocks.push({ source: 'JXL Exif box', start });
    }
    if (iso.xmlBox) xmpStrings.push({ source: 'JXL xml box', xml: utf8(u8, iso.xmlBox.start, iso.xmlBox.end) });
    for (const j of iso.jumbBoxes || []) jumbfBlobs.push(u8.subarray(j.start, j.end));
    // Canon CR3
    for (const c of iso.canon) {
      if (/^CMT[124]$/.test(c.name)) {
        const group = { CMT1: undefined, CMT2: 'Exif', CMT4: 'GPS' }[c.name];
        R.tiffBlocks.push({ source: `Canon CR3 ${c.name}`, start: c.start, group });
      }
    }
    // primary dims / properties
    const primary = iso.primary;
    const pProps = primary ? itemProps(iso, primary) : [];
    const ispe = pProps.find((p) => p.type === 'ispe');
    let dims = ispe ? { width: ispe.width, height: ispe.height } : null;
    const irot = pProps.find((p) => p.type === 'irot');
    if (dims && irot && (irot.angle === 90 || irot.angle === 270)) dims = { width: dims.height, height: dims.width };
    R.dims = dims;
    const colr = pProps.find((p) => p.type === 'colr' && p.icc);
    if (colr) { iccBytes = colr.icc; R.iccSource = 'HEIF colr (prof) property'; }
    // thumbnails & aux images
    const itemById = Object.fromEntries(iso.items.map((i) => [i.id, i]));
    for (const ref of iso.refs) {
      if (ref.type !== 'thmb' && ref.type !== 'auxl') continue;
      const it = itemById[ref.from];
      if (!it) continue;
      const props = itemProps(iso, ref.from);
      const sz = props.find((p) => p.type === 'ispe');
      const auxC = props.find((p) => p.type === 'auxC');
      const label = ref.type === 'thmb' ? 'HEIF thumbnail' : AUX_TYPES[auxC?.auxType] || auxC?.auxType || 'Auxiliary image';
      const entry = { id: ref.from, label, itemType: it.type, width: sz?.width, height: sz?.height, of: ref.to.join(','), auxType: auxC?.auxType || '', relation: ref.type };
      R.aux.push(entry);
      if (it.type === 'jpeg') {
        const d = itemData(u8, iso, ref.from);
        if (d) addPreview({ label, source: 'HEIF item', mime: 'image/jpeg', bytes: d, width: sz?.width, height: sz?.height, kind: ref.type === 'thmb' ? 'thumbnail' : /depth/i.test(label) ? 'depth' : 'aux' });
      }
    }
  }

  function parseTiffFile() {
    R.tiffBlocks.push({ source: 'TIFF header', start: 0 });
    R.dims = null;
  }

  function parseRaf() {
    const jpgOff = u32be(u8, 84);
    const jpgLen = u32be(u8, 88);
    R.raw = { vendor: 'Fujifilm', header: latin1(u8, 0, 16), model: latin1(u8, 28, 60).replace(/\0.*$/, ''), version: latin1(u8, 60, 64), previewOffset: jpgOff, previewLength: jpgLen, cfaOffset: u32be(u8, 100), cfaLength: u32be(u8, 104) };
    if (jpgOff + jpgLen <= u8.length) {
      const sub = u8.subarray(jpgOff, jpgOff + jpgLen);
      const p = parseJpeg(sub);
      if (p) {
        const ex = appPayloads(sub, p, 'EXIF')[0];
        if (ex) R.tiffBlocks.push({ source: 'RAF embedded JPEG EXIF', start: jpgOff + ex.seg.dataStart + 6 });
        appPayloads(sub, p, 'XMP').forEach((s) => xmpStrings.push({ source: 'RAF preview XMP', xml: utf8(s.data, 29) }));
        addPreview({ label: 'RAF embedded full-size JPEG preview', source: 'RAF header', mime: 'image/jpeg', bytes: sub, width: p.info.sof?.width, height: p.info.sof?.height, kind: 'preview' });
        knownJpegOffsets.push(jpgOff);
      }
    }
  }

  function parsePsd() {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const modes = { 0: 'Bitmap', 1: 'Grayscale', 2: 'Indexed', 3: 'RGB', 4: 'CMYK', 7: 'Multichannel', 8: 'Duotone', 9: 'Lab' };
    R.psd = { version: dv.getUint16(4), channels: dv.getUint16(12), height: dv.getUint32(14), width: dv.getUint32(18), depth: dv.getUint16(22), mode: modes[dv.getUint16(24)] || dv.getUint16(24) };
    R.dims = { width: R.psd.width, height: R.psd.height };
    const cmLen = dv.getUint32(26);
    const irStart = 30 + cmLen;
    const irLen = dv.getUint32(irStart);
    psBytes = u8.subarray(irStart + 4, irStart + 4 + irLen);
  }

  function parseBmp() {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const hdr = dv.getUint32(14, true);
    const comp = { 0: 'None (BI_RGB)', 1: 'RLE8', 2: 'RLE4', 3: 'Bitfields', 4: 'JPEG', 5: 'PNG', 6: 'Alpha bitfields' };
    R.bmp = { fileSize: dv.getUint32(2, true), dataOffset: dv.getUint32(10, true), headerSize: hdr, width: dv.getInt32(18, true), height: dv.getInt32(22, true), planes: dv.getUint16(26, true), bpp: dv.getUint16(28, true), compression: comp[dv.getUint32(30, true)] || dv.getUint32(30, true) };
    if (hdr >= 40) Object.assign(R.bmp, { dpiX: Math.round(dv.getInt32(38, true) * 0.0254), dpiY: Math.round(dv.getInt32(42, true) * 0.0254), colorsUsed: dv.getUint32(46, true) });
    if (hdr >= 108) R.bmp.colorSpace = fourCC(u8, 14 + 56).split('').reverse().join('');
    R.dims = { width: R.bmp.width, height: Math.abs(R.bmp.height) };
    void u16le; void u32le;
  }

  function parseSvg() {
    const s = utf8(u8);
    const pick = (re) => (s.match(re) || [])[1];
    R.svg = {
      title: pick(/<title[^>]*>([\s\S]*?)<\/title>/i),
      desc: pick(/<desc[^>]*>([\s\S]*?)<\/desc>/i),
      generator: pick(/<!--\s*(Generator:[^>]*?)-->/i) || pick(/<!--\s*(Created with[^>]*?)-->/i),
      inkscape: pick(/inkscape:version="([^"]+)"/i),
      width: pick(/<svg[^>]*\swidth="([^"]+)"/i),
      height: pick(/<svg[^>]*\sheight="([^"]+)"/i),
      viewBox: pick(/<svg[^>]*\sviewBox="([^"]+)"/i),
      scripts: (s.match(/<script/gi) || []).length,
      externalRefs: (s.match(/(?:href|src)="https?:\/\/[^"]+"/gi) || []).length,
    };
    const w = parseFloat(R.svg.width);
    const h = parseFloat(R.svg.height);
    if (w && h) R.dims = { width: Math.round(w), height: Math.round(h) };
  }

  // ----- Fallbacks for any format -----
  if (!xmpStrings.length && !['jpeg'].includes(format.id)) {
    scanXmpPackets(u8).forEach((p) => xmpStrings.push({ source: `Embedded packet @${p.offset}`, xml: p.xml }));
  }
  if (!jumbfBlobs.length && !['jpeg', 'png', 'webp'].includes(format.id)) jumbfBlobs.push(...findJumbfInBytes(u8));

  // ----- Photoshop IRB -----
  if (psBytes) {
    try {
      R.photoshop = parsePhotoshop(psBytes);
      const iptcRes = R.photoshop.find((r) => r.id === 0x0404);
      if (iptcRes) iptcBytes = iptcRes.data;
      const xmpRes = R.photoshop.find((r) => r.id === 0x0424);
      if (xmpRes) xmpStrings.push({ source: 'Photoshop IRB 0x0424', xml: utf8(xmpRes.data) });
      const iccRes = R.photoshop.find((r) => r.id === 0x040f);
      if (iccRes && !iccBytes) { iccBytes = iccRes.data; R.iccSource = 'Photoshop IRB 0x040F'; }
      const exRes = R.photoshop.find((r) => r.id === 0x0422);
      if (exRes) {
        const s = findTiffStart(psBytes, exRes.offset, exRes.offset + 16);
        if (s >= 0) {
          const t = parseTiff(psBytes, s);
          R.exifExtra = R.exifExtra || [];
          R.exifExtra.push({ source: 'Photoshop IRB EXIF', parsed: t });
        }
      }
      const th = psThumbnail(R.photoshop);
      if (th && th.data[0] === 0xff && th.data[1] === 0xd8) addPreview({ label: 'Photoshop thumbnail resource', source: 'Photoshop IRB 0x040C', mime: 'image/jpeg', bytes: th.data, width: th.width, height: th.height, kind: 'thumbnail' });
    } catch (e) {
      R.warnings.push(`Photoshop IRB: ${e.message}`);
    }
  }

  // ----- EXIF / TIFF -----
  for (const b of R.tiffBlocks) {
    try {
      const t = parseTiff(u8, b.start, b.group ? { group: b.group } : {});
      R.exif.blocks.push({ source: b.source, le: t.le, count: t.entries.length, errors: t.errors });
      if (R.exif.entries.length === 0 || b.group) {
        R.exif.entries.push(...t.entries.map((e) => ({ ...e, source: b.source })));
        if (!b.group) R.exif.le = t.le;
        if (t.thumbnail) {
          const bytes = u8.subarray(t.thumbnail.offset, t.thumbnail.offset + t.thumbnail.length);
          knownJpegOffsets.push(t.thumbnail.offset);
          let w, h;
          try {
            const tp = parseJpeg(bytes);
            w = tp?.info?.sof?.width;
            h = tp?.info?.sof?.height;
          } catch { /* */ }
          addPreview({ label: 'EXIF IFD1 thumbnail', source: b.source, mime: 'image/jpeg', bytes, width: w, height: h, kind: 'thumbnail' });
          R.exif.thumbnail = { offset: t.thumbnail.offset, length: t.thumbnail.length, width: w, height: h };
        }
      }
      R.exif.errors = [...(R.exif.errors || []), ...t.errors];
    } catch (e) {
      R.warnings.push(`EXIF (${b.source}): ${e.message}`);
    }
  }
  for (const ex of R.exifExtra || []) {
    if (!R.exif.entries.length) R.exif.entries.push(...ex.parsed.entries.map((e) => ({ ...e, source: ex.source })));
  }
  // IPTC in TIFF
  const iptcTag = R.exif.entries.find((e) => e.tag === 0x83bb);
  const rawBytes = (e) => u8.subarray(e.offset, e.offset + e.count * ({ 1: 1, 2: 1, 3: 2, 4: 4, 7: 1 }[e.type] || 1));
  if (iptcTag && !iptcBytes) iptcBytes = rawBytes(iptcTag);
  const xmpTag = R.exif.entries.find((e) => e.tag === 0x02bc);
  if (xmpTag && !xmpStrings.length) xmpStrings.push({ source: 'TIFF tag 0x02BC', xml: utf8(rawBytes(xmpTag)) });
  const iccTag = R.exif.entries.find((e) => e.tag === 0x8773);
  if (iccTag && !iccBytes) { iccBytes = iccTag.value; R.iccSource = 'TIFF tag 0x8773'; }
  const psTag = R.exif.entries.find((e) => e.tag === 0x8649 && e.group === 'IFD0');
  if (psTag && !R.photoshop.length) {
    try { R.photoshop = parsePhotoshop(rawBytes(psTag)); } catch { /* */ }
  }

  // add exif names/format
  R.exif.entries = R.exif.entries.map((e) => {
    const info = tagInfo(e.group, e.tag);
    let display;
    try { display = formatEntryValue(e, info.name); } catch { display = String(e.value); }
    return { ...e, name: info.name, desc: info.desc, display };
  });

  // ----- XMP -----
  for (const x of xmpStrings) {
    try {
      const f = flattenXmp(x.xml);
      R.xmpPackets.push({ source: x.source, size: x.xml.length, props: f.props.length, xml: x.xml });
      R.xmp.props.push(...f.props.map((p) => ({ ...p, source: x.source })));
      Object.assign(R.xmp.namespaces, f.namespaces);
      R.xmp.toolkit = R.xmp.toolkit || f.toolkit;
    } catch (e) {
      R.warnings.push(`XMP (${x.source}): ${e.message}`);
    }
  }

  // ----- IPTC / ICC -----
  if (iptcBytes) {
    try { R.iptc = parseIptc(iptcBytes); } catch (e) { R.warnings.push(`IPTC: ${e.message}`); }
  }
  if (iccBytes) {
    try { R.icc = parseIcc(iccBytes); R.icc.bytes = iccBytes.length; } catch (e) { R.warnings.push(`ICC: ${e.message}`); }
  }

  // ----- Depth maps / Google container items from XMP -----
  extractXmpImages();

  function extractXmpImages() {
    const get = (k) => R.xmp.props.find((p) => p.path === k || p.path.endsWith(`/${k}`))?.value;
    const gd = get('GDepth:Data');
    if (gd && gd.length > 100) {
      try {
        const bytes = base64ToBytes(gd);
        addPreview({ label: `Google depth map (${get('GDepth:Format') || 'RangeInverse'}, near ${get('GDepth:Near') ?? '?'} / far ${get('GDepth:Far') ?? '?'})`, source: 'XMP GDepth:Data', mime: get('GDepth:Mime') || 'image/jpeg', bytes, kind: 'depth' });
      } catch { /* */ }
    }
    const gc = get('GDepth:Confidence');
    if (gc && gc.length > 100) {
      try { addPreview({ label: 'Google depth confidence map', source: 'XMP GDepth:Confidence', mime: get('GDepth:ConfidenceMime') || 'image/jpeg', bytes: base64ToBytes(gc), kind: 'depth' }); } catch { /* */ }
    }
    const gi = get('GImage:Data');
    if (gi && gi.length > 100) {
      try { addPreview({ label: 'Google original / all-in-focus image', source: 'XMP GImage:Data', mime: get('GImage:Mime') || 'image/jpeg', bytes: base64ToBytes(gi), kind: 'aux' }); } catch { /* */ }
    }
    // Google Container (Ultra HDR, Motion Photo, Dynamic Depth)
    const items = {};
    for (const p of R.xmp.props) {
      const m = p.path.match(/Container:Directory\[(\d+)\].*?(?:Item:|GContainerItem:)(\w+)$/);
      if (m) {
        items[m[1]] = items[m[1]] || {};
        items[m[1]][m[2]] = p.value;
      }
    }
    const list = Object.keys(items).sort((a, b) => a - b).map((k) => items[k]);
    if (list.length > 1 && R.jpeg && R.jpeg.info.eoi > 0) {
      R.container = list;
      let cursor = R.jpeg.info.eoi + Number(list[0].Padding || 0);
      // items after the primary are appended in order at the end of file;
      // compute from end so that trailing garbage does not break it
      const totalLen = list.slice(1).reduce((s, it) => s + Number(it.Length || 0) + Number(it.Padding || 0), 0);
      if (totalLen && totalLen <= u8.length) cursor = u8.length - totalLen;
      for (const it of list.slice(1)) {
        const len = Number(it.Length || 0);
        cursor += Number(it.Padding || 0);
        if (!len) continue;
        const bytes = u8.subarray(cursor, cursor + len);
        const sem = it.Semantic || 'Item';
        const kind = /gain/i.test(sem) ? 'gainmap' : /depth|confidence/i.test(sem) ? 'depth' : /motion/i.test(sem) ? 'motion' : 'aux';
        if (/^image\//.test(it.Mime || '') && bytes[0] === 0xff && bytes[1] === 0xd8) knownJpegOffsets.push(cursor);
        addPreview({ label: `Container item – ${sem}`, source: 'XMP Container directory', mime: it.Mime || 'application/octet-stream', bytes, kind });
        cursor += len;
      }
      if (R.trailing && list.some((i) => /motion/i.test(i.Semantic || ''))) R.trailing.explained = 'Google Motion Photo video appended (declared in XMP Container).';
      else if (R.trailing) R.trailing.explained = 'Declared Container items (gain map / depth) live after the primary image.';
    }
    if (R.trailing && R.mpf && R.mpf.images.length > 1) R.trailing.explained = R.trailing.explained || 'MPF secondary images are stored after the primary image (normal).';
  }

  // ----- Embedded JPEG scan (thumbnails, previews in RAW/TIFF/HEIC/etc.) -----
  try {
    const found = scanEmbeddedJpegs(u8, { skipOffsets: knownJpegOffsets, limit: 10 });
    for (const f of found) {
      if (R.previews.some((p) => p.bytes && p.bytes.byteOffset - u8.byteOffset === f.offset)) continue;
      addPreview({ label: `Embedded JPEG @ offset ${f.offset.toLocaleString()}`, source: 'Byte scan', mime: 'image/jpeg', bytes: u8.subarray(f.offset, f.offset + f.length), width: f.width, height: f.height, kind: format.raw ? 'preview' : 'thumbnail' });
    }
  } catch { /* */ }

  // ----- RAW details -----
  if (format.raw || format.id === 'tiff' || format.id === 'cr3') buildRawInfo();
  function buildRawInfo() {
    const groups = {};
    for (const e of R.exif.entries) {
      if (!/^(IFD\d+|SubIFD\d+)$/.test(e.group)) continue;
      groups[e.group] = groups[e.group] || {};
      groups[e.group][e.name] = e;
    }
    const images = Object.entries(groups).map(([g, t]) => ({
      ifd: g,
      width: t.ImageWidth?.value?.[0],
      height: t.ImageHeight?.value?.[0],
      bits: t.BitsPerSample?.display,
      compression: t.Compression?.display,
      photometric: t.PhotometricInterpretation?.display,
      subfile: t.NewSubfileType?.value?.[0] === 0 ? 'Full-resolution image' : t.NewSubfileType?.value?.[0] === 1 ? 'Reduced-resolution (preview)' : t.NewSubfileType ? String(t.NewSubfileType.value[0]) : '',
      cfa: t.CFAPattern2?.display || '',
      isRaw: /CFA|Linear Raw/.test(t.PhotometricInterpretation?.display || ''),
    })).filter((i) => i.width);
    const pick = (n) => R.exif.entries.find((e) => e.name === n)?.display;
    const largest = images.reduce((a, b) => (!a || (b.width * b.height > a.width * a.height) ? b : a), null);
    if (!R.dims && largest) R.dims = { width: largest.width, height: largest.height };
    R.raw = {
      ...(R.raw || {}),
      vendor: (R.raw && R.raw.vendor) || pick('Make') || '',
      dngVersion: pick('DNGVersion') || '',
      uniqueModel: pick('UniqueCameraModel') || '',
      blackLevel: pick('BlackLevel') || '',
      whiteLevel: pick('WhiteLevel') || '',
      asShotNeutral: pick('AsShotNeutral') || '',
      colorMatrix1: pick('ColorMatrix1') || '',
      baselineExposure: pick('BaselineExposure') || '',
      originalRaw: pick('OriginalRawFileName') || '',
      images,
    };
    if (format.id === 'tiff' && !images.some((i) => i.isRaw) && !R.raw.dngVersion) R.raw.notRaw = true;
  }

  // ----- C2PA -----
  if (jumbfBlobs.length) {
    try {
      R.c2pa = interpretC2pa(jumbfBlobs);
      R.jumbf = jumbfBlobs.map((b) => b.length);
      (R.c2pa?.thumbnails || []).forEach((t) => addPreview({ label: `C2PA ${t.label}`, source: `C2PA manifest ${t.manifest || ''}`, mime: t.mediaType, bytes: t.data, kind: 'c2pa' }));
    } catch (e) {
      R.warnings.push(`C2PA: ${e.message}`);
    }
  }

  // ----- GPS -----
  R.gps = buildGps();
  function buildGps() {
    const g = {};
    for (const e of R.exif.entries) if (e.group === 'GPS') g[e.name] = e;
    const ref = (n) => (g[n] ? String(g[n].value).trim() : '');
    let lat = g.GPSLatitude ? dmsToDecimal(g.GPSLatitude.value, ref('GPSLatitudeRef')) : null;
    let lon = g.GPSLongitude ? dmsToDecimal(g.GPSLongitude.value, ref('GPSLongitudeRef')) : null;
    let source = lat != null ? 'EXIF GPS IFD' : null;
    if (lat == null) {
      const xl = R.xmp.props.find((p) => p.path === 'exif:GPSLatitude')?.value;
      const xo = R.xmp.props.find((p) => p.path === 'exif:GPSLongitude')?.value;
      const parse = (s) => {
        const m = String(s).match(/^(\d+),(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?([NSEW])$/);
        if (!m) return null;
        let v = Number(m[1]) + Number(m[2]) / 60 + (m[3] ? Number(m[3]) / 3600 : 0);
        if (m[4] === 'S' || m[4] === 'W') v = -v;
        return v;
      };
      if (xl && xo) {
        lat = parse(xl);
        lon = parse(xo);
        source = lat != null ? 'XMP exif:GPS' : null;
      }
    }
    if (lat != null && (Math.abs(lat) > 90 || Math.abs(lon) > 180)) lat = lon = null;
    let alt = g.GPSAltitude ? rationalToNumber(g.GPSAltitude.value[0]) : null;
    if (alt != null && g.GPSAltitudeRef && (g.GPSAltitudeRef.value?.[0] === 1 || g.GPSAltitudeRef.value?.[0] === 3)) alt = -alt;
    const dir = g.GPSImgDirection ? rationalToNumber(g.GPSImgDirection.value[0]) : null;
    const speed = g.GPSSpeed ? rationalToNumber(g.GPSSpeed.value[0]) : null;
    const destLat = g.GPSDestLatitude ? dmsToDecimal(g.GPSDestLatitude.value, ref('GPSDestLatitudeRef')) : null;
    const destLon = g.GPSDestLongitude ? dmsToDecimal(g.GPSDestLongitude.value, ref('GPSDestLongitudeRef')) : null;
    return { lat, lon, alt, dir, speed, destLat, destLon, source, fields: g, hasAny: Object.keys(g).length > 0 || lat != null };
  }

  // ----- AI -----
  const texts = [];
  for (const e of R.exif.entries) {
    if (['Make', 'Model', 'Software', 'Artist', 'ImageDescription', 'UserComment', 'XPComment', 'XPTitle', 'XPSubject', 'XPKeywords', 'XPAuthor', 'HostComputer', 'Copyright', 'ProcessingSoftware', 'ImageTitle'].includes(e.name)) texts.push({ source: 'EXIF', key: e.name, value: e.display });
  }
  for (const p of R.xmp.props) if (typeof p.value === 'string' && p.value.length < 5000 && !/Data$/.test(p.path)) texts.push({ source: 'XMP', key: p.path, value: p.value });
  for (const i of R.iptc) texts.push({ source: 'IPTC', key: i.name, value: String(i.value) });
  for (const c of R.comments) texts.push({ source: c.source, key: '', value: c.text });
  for (const t of R.pngTexts) texts.push({ source: 'PNG text', key: t.keyword, value: t.text.slice(0, 5000) });
  const hasCameraExif = R.exif.entries.some((e) => ['Make', 'Model', 'ExposureTime', 'FNumber'].includes(e.name));
  R.ai = detectAi({ texts, xmpProps: R.xmp.props, c2pa: R.c2pa, pngTexts: R.pngTexts, width: R.dims?.width, height: R.dims?.height, hasCameraExif });

  // ----- hashes -----
  R.hashes = await computeHashes(u8);

  // ----- Extension check -----
  const ext = (R.file.name.split('.').pop() || '').toLowerCase();
  const extOk = {
    jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'], png: ['png', 'apng'], webp: ['webp'], gif: ['gif'], heic: ['heic', 'heif', 'hif'], avif: ['avif'], tiff: ['tif', 'tiff'], bmp: ['bmp', 'dib'], svg: ['svg'],
  }[format.id];
  if (extOk && ext && !extOk.includes(ext)) R.warnings.push(`File extension ".${ext}" does not match the real format (${format.name}). The file may have been renamed.`);

  // ----- Privacy risk -----
  R.privacy = privacyScore(R);
  R.elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  return R;
}

function privacyScore(R) {
  const items = [];
  const has = (n) => R.exif.entries.some((e) => e.name === n);
  if (R.gps.lat != null) items.push({ points: 40, label: 'Exact GPS location' });
  if (['BodySerialNumber', 'LensSerialNumber', 'CameraSerialNumber'].some(has) || R.xmp.props.some((p) => /SerialNumber/i.test(p.path))) items.push({ points: 15, label: 'Device serial number' });
  if (['Artist', 'CameraOwnerName', 'XPAuthor', 'Copyright'].some(has) || R.iptc.some((i) => /By-line|Contact/.test(i.name)) || R.xmp.props.some((p) => /dc:creator|photoshop:AuthorsPosition|Iptc4xmpCore:CreatorContactInfo/.test(p.path))) items.push({ points: 12, label: 'Name / owner / contact info' });
  if (['DateTimeOriginal', 'DateTimeDigitized', 'GPSDateStamp'].some(has)) items.push({ points: 10, label: 'Capture date & time' });
  if (has('Make') || has('Model')) items.push({ points: 6, label: 'Camera / phone model' });
  if (R.previews.some((p) => p.kind === 'thumbnail')) items.push({ points: 5, label: 'Embedded thumbnail (may show un-cropped original)' });
  if (R.xmp.props.some((p) => /xmpMM:History/.test(p.path))) items.push({ points: 4, label: 'Editing history' });
  if (R.c2pa?.signer) items.push({ points: 5, label: 'Signed identity (C2PA certificate)' });
  if (R.trailing && !R.trailing.explained) items.push({ points: 3, label: 'Unexplained data after end of image' });
  const score = Math.min(100, items.reduce((s, i) => s + i.points, 0));
  return { score, items, level: score >= 50 ? 'High' : score >= 20 ? 'Medium' : score > 0 ? 'Low' : 'Minimal' };
}

export { decodeXP, smartText, decodeUtf16 };
