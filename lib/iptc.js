// IPTC-IIM parser + Photoshop Image Resource Block parser.
import { u16be, u32be, latin1, smartText, toHex, startsWith, utf8, decodeUtf16 } from './bytes.js';

const IPTC2 = {
  0: 'RecordVersion', 3: 'ObjectTypeReference', 4: 'ObjectAttributeReference', 5: 'ObjectName (Title)', 7: 'EditStatus',
  8: 'EditorialUpdate', 10: 'Urgency', 12: 'SubjectReference', 15: 'Category', 20: 'SupplementalCategories', 22: 'FixtureIdentifier',
  25: 'Keywords', 26: 'ContentLocationCode', 27: 'ContentLocationName', 30: 'ReleaseDate', 35: 'ReleaseTime', 37: 'ExpirationDate',
  38: 'ExpirationTime', 40: 'SpecialInstructions', 42: 'ActionAdvised', 45: 'ReferenceService', 47: 'ReferenceDate', 50: 'ReferenceNumber',
  55: 'DateCreated', 60: 'TimeCreated', 62: 'DigitalCreationDate', 63: 'DigitalCreationTime', 65: 'OriginatingProgram',
  70: 'ProgramVersion', 75: 'ObjectCycle', 80: 'By-line (Creator)', 85: 'By-lineTitle', 90: 'City', 92: 'Sub-location',
  95: 'Province-State', 100: 'Country-PrimaryLocationCode', 101: 'Country-PrimaryLocationName', 103: 'OriginalTransmissionReference',
  105: 'Headline', 110: 'Credit', 115: 'Source', 116: 'CopyrightNotice', 118: 'Contact', 120: 'Caption-Abstract', 121: 'LocalCaption',
  122: 'Writer-Editor', 125: 'RasterizedCaption', 130: 'ImageType', 131: 'ImageOrientation', 135: 'LanguageIdentifier',
  150: 'AudioType', 184: 'JobID', 185: 'MasterDocumentID', 186: 'ShortDocumentID', 187: 'UniqueDocumentID', 188: 'OwnerID',
  200: 'ObjectPreviewFileFormat', 201: 'ObjectPreviewFileVersion', 202: 'ObjectPreviewData', 221: 'Prefs', 225: 'ClassifyState',
  228: 'SimilarityIndex', 230: 'DocumentNotes', 231: 'DocumentHistory', 232: 'ExifCameraInfo', 255: 'CatalogSets',
};
const IPTC1 = { 0: 'EnvelopeRecordVersion', 5: 'Destination', 20: 'FileFormat', 22: 'FileVersion', 30: 'ServiceIdentifier', 40: 'EnvelopeNumber', 50: 'ProductID', 60: 'EnvelopePriority', 70: 'DateSent', 80: 'TimeSent', 90: 'CodedCharacterSet', 100: 'UniqueObjectName' };

export function parseIptc(u8) {
  const records = [];
  let o = 0;
  let utf = false;
  while (o + 5 <= u8.length) {
    if (u8[o] !== 0x1c) {
      o++;
      continue;
    }
    const rec = u8[o + 1];
    const ds = u8[o + 2];
    let len = u16be(u8, o + 3);
    let p = o + 5;
    if (len & 0x8000) {
      const n = len & 0x7fff;
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + u8[p + i];
      p += n;
    }
    const data = u8.subarray(p, p + len);
    if (rec === 1 && ds === 90 && latin1(data).includes('%G')) utf = true;
    const name = (rec === 2 ? IPTC2[ds] : rec === 1 ? IPTC1[ds] : null) || `${rec}:${ds}`;
    let value;
    if (rec === 2 && (ds === 0 || ds === 10 || ds === 200 || ds === 201) && len <= 2) value = len === 2 ? u16be(data, 0) : data[0];
    else if (rec === 1 && ds === 90) value = latin1(data).includes('%G') ? 'UTF-8' : toHex(data);
    else if (ds === 202) value = `${len} bytes preview`;
    else value = utf ? utf8(data) : smartText(data);
    if (typeof value === 'string' && (ds === 55 || ds === 62 || ds === 30 || ds === 37) && /^\d{8}$/.test(value)) value = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
    if (typeof value === 'string' && (ds === 60 || ds === 63 || ds === 35) && /^\d{6}/.test(value)) value = `${value.slice(0, 2)}:${value.slice(2, 4)}:${value.slice(4, 6)}${value.slice(6)}`;
    records.push({ record: rec, dataset: ds, name, value });
    o = p + len;
  }
  // merge repeated fields (Keywords etc.)
  const merged = [];
  for (const r of records) {
    const ex = merged.find((m) => m.record === r.record && m.dataset === r.dataset);
    if (ex) ex.value = `${ex.value}; ${r.value}`;
    else merged.push({ ...r });
  }
  return merged;
}

const PS_IDS = {
  0x03e8: 'Channels/rows/columns', 0x03e9: 'Macintosh print info', 0x03ea: 'XML print info', 0x03eb: 'Indexed color table',
  0x03ed: 'Resolution info', 0x03ee: 'Alpha channel names', 0x03ef: 'Display info', 0x03f0: 'Caption', 0x03f1: 'Border info',
  0x03f2: 'Background color', 0x03f3: 'Print flags', 0x03f4: 'Grayscale halftoning', 0x03f5: 'Color halftoning', 0x03f6: 'Duotone halftoning',
  0x03f7: 'Grayscale transfer', 0x03f8: 'Color transfer', 0x03f9: 'Duotone transfer', 0x03fa: 'Duotone image info', 0x03fb: 'Effective B&W',
  0x03fd: 'EPS options', 0x03fe: 'Quick mask', 0x0400: 'Layer state', 0x0401: 'Working path', 0x0402: 'Layer groups', 0x0404: 'IPTC-NAA record',
  0x0405: 'Image mode (raw)', 0x0406: 'JPEG quality', 0x0408: 'Grid & guides', 0x0409: 'Thumbnail (PS4)', 0x040a: 'Copyright flag',
  0x040b: 'URL', 0x040c: 'Thumbnail', 0x040d: 'Global angle', 0x040e: 'Color samplers', 0x040f: 'ICC profile', 0x0410: 'Watermark',
  0x0411: 'ICC untagged', 0x0412: 'Effects visible', 0x0413: 'Spot halftone', 0x0414: 'Document ID seed', 0x0415: 'Unicode alpha names',
  0x0416: 'Indexed color count', 0x0417: 'Transparency index', 0x0419: 'Global altitude', 0x041a: 'Slices', 0x041b: 'Workflow URL',
  0x041c: 'Jump to XPEP', 0x041d: 'Alpha identifiers', 0x041e: 'URL list', 0x0421: 'Version info', 0x0422: 'EXIF data 1',
  0x0423: 'EXIF data 3', 0x0424: 'XMP metadata', 0x0425: 'IPTC digest (MD5)', 0x0426: 'Print scale', 0x0428: 'Pixel aspect ratio',
  0x0429: 'Layer comps', 0x042a: 'Alternate duotone colors', 0x042b: 'Alternate spot colors', 0x042d: 'Layer selection IDs',
  0x042e: 'HDR toning info', 0x042f: 'Print info (CS2)', 0x0430: 'Layer groups enabled', 0x0431: 'Color samplers (CS3)',
  0x0432: 'Measurement scale', 0x0433: 'Timeline info', 0x0434: 'Sheet disclosure', 0x0435: 'Display info (CS3)', 0x0436: 'Onion skins',
  0x0438: 'Count info', 0x043a: 'Print info (CS5)', 0x043b: 'Print style', 0x043c: 'Mac NSPrintInfo', 0x043d: 'Windows DEVMODE',
  0x043e: 'Auto save file path', 0x043f: 'Auto save format', 0x0440: 'Path selection state', 0x0bb7: 'Clipping path name',
  0x0bb8: 'Origin path info', 0x1b58: 'Image Ready variables', 0x1b59: 'Image Ready data sets', 0x1f40: 'Lightroom workflow', 0x2710: 'Print flags info',
};

export function psResourceName(id) {
  if (PS_IDS[id]) return PS_IDS[id];
  if (id >= 0x07d0 && id <= 0x0bb6) return `Path information #${id - 0x07d0 + 1}`;
  if (id >= 0x0fa0 && id <= 0x1387) return 'Plug-in resource';
  return `Resource 0x${id.toString(16).padStart(4, '0')}`;
}

/** Parse Photoshop IRB (with or without "Photoshop 3.0\0" header). */
export function parsePhotoshop(u8) {
  let o = startsWith(u8, 'Photoshop 3.0\0') ? 14 : 0;
  const resources = [];
  let guard = 0;
  while (o + 12 <= u8.length && guard++ < 2000) {
    const sig = latin1(u8, o, o + 4);
    if (!['8BIM', 'MeSa', 'PHUT', 'AgHg', 'DCSR'].includes(sig)) break;
    const id = u16be(u8, o + 4);
    const nlen = u8[o + 6];
    const name = latin1(u8, o + 7, o + 7 + nlen);
    let p = o + 6 + 1 + nlen;
    if ((1 + nlen) & 1) p++;
    const size = u32be(u8, p);
    p += 4;
    const data = u8.subarray(p, p + size);
    resources.push({ id, name, label: psResourceName(id), size, data, offset: p });
    o = p + size + (size & 1);
  }
  return resources.map((r) => ({ ...r, value: describePs(r) }));
}

function readUnicode(d, p) {
  const n = u32be(d, p);
  return { str: decodeUtf16(d.subarray(p + 4, p + 4 + n * 2), false).replace(/\0+$/, ''), end: p + 4 + n * 2 };
}

function describePs(r) {
  const d = r.data;
  try {
    switch (r.id) {
      case 0x03ed: {
        const h = u32be(d, 0) / 65536;
        const v = u32be(d, 8) / 65536;
        const unit = u16be(d, 4) === 1 ? 'ppi' : 'ppcm';
        return `${h.toFixed(0)} × ${v.toFixed(0)} ${unit}`;
      }
      case 0x0406: {
        const q = (d[0] << 8 | d[1]) << 16 >> 16;
        const fmt = { 0: 'Standard', 1: 'Optimised', 0x0101: 'Progressive' }[u16be(d, 2)] || '';
        return `Photoshop quality ${q + 4} of 12 ${fmt ? '· ' + fmt : ''}`;
      }
      case 0x040a:
        return d[0] ? 'Copyrighted' : 'Public domain / not marked';
      case 0x040b:
        return latin1(d);
      case 0x040c:
      case 0x0409: {
        const w = u32be(d, 4);
        const h = u32be(d, 8);
        return `${w} × ${h} JPEG thumbnail (${(d.length - 28).toLocaleString()} bytes)`;
      }
      case 0x0421: {
        const ver = u32be(d, 0);
        const merged = d[4];
        const writer = readUnicode(d, 5);
        const reader = readUnicode(d, writer.end);
        return `Version ${ver} · writer "${writer.str}" · reader "${reader.str}" · has merged data: ${merged ? 'yes' : 'no'}`;
      }
      case 0x0425:
        return toHex(d);
      case 0x0414:
        return String(u32be(d, 0));
      case 0x040d:
      case 0x0419:
        return `${u32be(d, 0)}°`;
      case 0x0428:
        return `version ${u32be(d, 0)}`;
      case 0x0bb7:
        return latin1(d, 1, 1 + d[0]);
      case 0x0404:
        return `${d.length} bytes of IPTC (parsed in IPTC section)`;
      case 0x0424:
        return `${d.length} bytes of XMP (parsed in XMP section)`;
      case 0x040f:
        return `${d.length} bytes ICC profile`;
      default:
        return `${d.length.toLocaleString()} bytes`;
    }
  } catch {
    return `${d.length} bytes`;
  }
}

export function psThumbnail(resources) {
  const r = resources.find((x) => x.id === 0x040c || x.id === 0x0409);
  if (!r || r.data.length < 40) return null;
  return { width: u32be(r.data, 4), height: u32be(r.data, 8), data: r.data.subarray(28), bgr: r.id === 0x0409 };
}
