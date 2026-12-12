// Turns a report into display sections (rows + rich blocks) for the UI.
import { fmtBytes, toHex } from './bytes.js';
import { typeName, decodeXP, rationalToNumber } from './tiff.js';
import { findTag, ENUMS } from './tags.js';
import { XMP_NS_LABELS } from './xmp.js';
import { sourceTypeLabel, cborToJson } from './c2pa.js';

const EDIT_GROUPS = new Set(['IFD0', 'Exif', 'GPS', 'Interop', 'IFD1']);
const NO_EDIT_TAGS = new Set([0x8769, 0x8825, 0xa005, 0x0201, 0x0202, 0x014a, 0x927c, 0x0111, 0x0117, 0x8773, 0x83bb, 0x8649, 0x02bc, 0xc4a5, 0xea1c]);
const CHARSET = new Set(['UserComment', 'GPSProcessingMethod', 'GPSAreaInformation']);

export const DATE_FIELDS = [
  ['DateTimeOriginal', 'Date and time the photograph was originally captured'],
  ['DateTimeDigitized', 'When the image was digitized'],
  ['DateTime', "Image file's metadata date"],
  ['ModifyDate', 'Last recorded metadata modification date'],
  ['SubSecTimeOriginal', 'Fractional seconds of capture time'],
  ['SubSecTimeDigitized', 'Fractional seconds of digitization time'],
  ['SubSecTime', 'Fractional seconds of modification time'],
  ['OffsetTime', 'UTC offset for the recorded date/time'],
  ['OffsetTimeOriginal', 'UTC offset at capture'],
  ['OffsetTimeDigitized', 'UTC offset at digitization'],
  ['GPSDateStamp', 'GPS-recorded date'],
  ['GPSTimeStamp', 'GPS-recorded time'],
];

export const GPS_FIELDS = [
  ['GPSLatitude', 'Latitude'], ['GPSLongitude', 'Longitude'], ['GPSLatitudeRef', 'North or South'], ['GPSLongitudeRef', 'East or West'],
  ['GPSAltitude', 'Altitude/elevation'], ['GPSAltitudeRef', 'Above or below reference level'], ['GPSTimeStamp', 'GPS time'], ['GPSDateStamp', 'GPS date'],
  ['GPSSpeed', 'Recorded movement speed'], ['GPSSpeedRef', 'Speed measurement unit'], ['GPSTrack', 'Direction of movement'], ['GPSTrackRef', 'Track reference'],
  ['GPSImgDirection', 'Direction the camera was facing'], ['GPSImgDirectionRef', 'True or magnetic reference'], ['GPSDestLatitude', 'Destination latitude, if recorded'],
  ['GPSDestLongitude', 'Destination longitude, if recorded'], ['GPSDestBearing', 'Bearing toward destination'], ['GPSDestDistance', 'Distance to destination'],
  ['GPSProcessingMethod', 'GPS processing method'], ['GPSAreaInformation', 'Recorded area information'], ['GPSMapDatum', 'Map coordinate reference'],
  ['GPSHPositioningError', 'Estimated horizontal positioning error'],
];

function rawEdit(e) {
  const v = e.value;
  if (e.name && e.name.startsWith('XP')) return decodeXP(v);
  if (CHARSET.has(e.name)) return e.display;
  if (['GPSLatitude', 'GPSLongitude', 'GPSDestLatitude', 'GPSDestLongitude'].includes(e.name) && Array.isArray(v)) {
    const [d, m = [0, 1], s = [0, 1]] = v;
    return String(+(rationalToNumber(d) + rationalToNumber(m) / 60 + rationalToNumber(s) / 3600).toFixed(7));
  }
  if (e.name === 'GPSTimeStamp' && Array.isArray(v)) return v.map((x) => String(Math.floor(rationalToNumber(x))).padStart(2, '0')).join(':');
  if (e.type === 2) return String(v);
  if (v instanceof Uint8Array) return e.display;
  if (Array.isArray(v)) return v.map((x) => (Array.isArray(x) ? (x[1] === 1 ? String(x[0]) : `${x[0]}/${x[1]}`) : String(x))).join(', ');
  return String(v);
}

function canEdit(R, e) {
  if (!R.editable.exif || !EDIT_GROUPS.has(e.group) || NO_EDIT_TAGS.has(e.tag)) return false;
  if (e.type === 7 && !CHARSET.has(e.name) && !/Version$/.test(e.name) && e.value instanceof Uint8Array) {
    // allow editing only printable undefined values
    let ok = 0;
    for (const c of e.value) if (c >= 32 && c < 127) ok++;
    return e.value.length > 0 && ok / e.value.length > 0.9;
  }
  return true;
}

function exifRow(R, e, extra = {}) {
  return {
    label: e.name,
    value: e.display,
    desc: e.desc,
    sub: `${e.group} · 0x${e.tag.toString(16).padStart(4, '0')} · ${typeName(e.type)}${e.count > 1 && e.type !== 2 ? ` ×${e.count}` : ''}`,
    enumOptions: ENUMS[e.name] && e.type !== 2 ? ENUMS[e.name] : null,
    edit: canEdit(R, e) ? { kind: 'exif', group: e.group, tag: e.tag, type: e.type, name: e.name, current: rawEdit(e) } : null,
    del: R.editable.exif && EDIT_GROUPS.has(e.group) && ![0x8769, 0x8825, 0xa005].includes(e.tag) ? { kind: 'exif', group: e.group, tag: e.tag, name: e.name } : null,
    ...extra,
  };
}

function missingRow(R, name, desc) {
  const f = findTag(name);
  return {
    label: name,
    value: 'Not present',
    desc,
    missing: true,
    edit: R.editable.exif && f ? { kind: 'exif', group: f.group, tag: f.tag, type: f.type, name, current: '', adding: true } : null,
  };
}

const xmpRow = (p) => ({ label: p.path, value: String(p.value), sub: `XMP · ${XMP_NS_LABELS[p.ns] || p.ns}`, mono: false });

function fileTimeRow(R) {
  if (!R.file.lastModified) return null;
  const d = new Date(R.file.lastModified);
  return { label: 'File system: last modified', value: `${d.toLocaleString()} (${d.toISOString()})`, desc: 'From your operating system. Often changed by copying/downloading.', sub: 'Filesystem' };
}

export function buildSections(R, F) {
  const E = R.exif.entries;
  const byName = (n) => E.find((e) => e.name === n);
  const xmp = (re) => R.xmp.props.filter((p) => re.test(p.path));
  const sections = [];
  const S = (s) => sections.push({ blocks: [], actions: [], ...s, rows: (s.rows || []).filter(Boolean) });

  // ---------------- Overview ----------------
  const make = byName('Make')?.display || '';
  const model0 = byName('Model')?.display || '';
  const model = make && model0.toLowerCase().startsWith(make.toLowerCase()) ? model0.slice(make.length).trim() : model0;
  const lens = byName('LensModel')?.display || xmp(/^aux:Lens$|exifEX:LensModel/)[0]?.value || '';
  const captured = byName('DateTimeOriginal')?.display || byName('DateTime')?.display || xmp(/^(xmp:CreateDate|photoshop:DateCreated|exif:DateTimeOriginal)$/)[0]?.value || '';
  const software = byName('Software')?.display || xmp(/^xmp:CreatorTool$/)[0]?.value || '';
  const blocksFound = [
    E.length && 'EXIF', R.gps.lat != null && 'GPS', R.iptc.length && 'IPTC', R.xmp.props.length && 'XMP', R.icc && 'ICC', R.photoshop.length && 'Photoshop', R.c2pa && 'C2PA',
    R.previews.length && 'Thumbnails', R.mpf && 'MPF', R.pngTexts.length && 'PNG text', R.comments.length && 'Comments', R.trailing && 'Trailing data',
  ].filter(Boolean);
  S({
    id: 'overview', title: 'Overview', icon: 'spark',
    blocks: [{ type: 'overview', data: { make, model, lens, captured, software, blocksFound } }],
    rows: [
      { label: 'Real format', value: `${R.format.name}${R.format.mime ? ` (${R.format.mime})` : ''}` },
      { label: 'Dimensions', value: R.dims ? `${R.dims.width} × ${R.dims.height} px · ${((R.dims.width * R.dims.height) / 1e6).toFixed(2)} MP` : 'Unknown' },
      { label: 'File size', value: `${fmtBytes(R.size)} (${R.size.toLocaleString()} bytes)` },
      R.dims && { label: 'Bits per pixel (compressed)', value: ((R.size * 8) / (R.dims.width * R.dims.height)).toFixed(3) },
      { label: 'Metadata blocks found', value: blocksFound.join(' · ') || 'None' },
      { label: 'Total fields extracted', value: String(E.length + R.xmp.props.length + R.iptc.length + R.pngTexts.length + R.photoshop.length + (R.icc ? R.icc.tags.length : 0)) },
      { label: 'Privacy exposure', value: `${R.privacy.level} (${R.privacy.score}/100)`, sub: R.privacy.items.map((i) => i.label).join(' · ') },
      { label: 'Analysis time', value: `${R.elapsed} ms (all local, nothing uploaded)` },
      ...R.warnings.map((w) => ({ label: 'Warning', value: w, warn: true })),
    ].filter(Boolean),
  });

  // ---------------- EXIF ----------------
  const exifGroups = [...new Set(E.filter((e) => e.group !== 'GPS').map((e) => e.group))];
  const GROUP_LABEL = { IFD0: 'IFD0 · Primary image', Exif: 'Exif SubIFD · Photo', Interop: 'Interoperability', IFD1: 'IFD1 · Thumbnail' };
  const exifRows = [];
  for (const g of exifGroups) {
    exifRows.push({ header: GROUP_LABEL[g] || g });
    E.filter((e) => e.group === g).forEach((e) => exifRows.push(exifRow(R, e)));
  }
  S({
    id: 'exif', title: 'EXIF', icon: 'aperture', count: E.filter((e) => e.group !== 'GPS').length,
    rows: exifRows,
    summary: R.exif.blocks.length ? R.exif.blocks.map((b) => `${b.source} · ${b.le ? 'little' : 'big'}-endian · ${b.count} tags`).join('  |  ') : 'No EXIF block found in this file.',
    actions: [
      R.editable.exif && { id: 'addField', label: 'Add field', icon: 'plus' },
      R.editable.exif && E.length && { id: 'deleteBlock', block: 'exif', label: 'Delete all EXIF', icon: 'trash', danger: true },
    ].filter(Boolean),
    empty: !E.length && 'No EXIF data. PNG/WebP/screenshots and images re-saved by social networks usually have none.',
  });

  // ---------------- GPS ----------------
  const G = R.gps;
  const gpsRows = [];
  if (G.lat != null) {
    gpsRows.push(
      { label: 'Decimal coordinates', value: `${G.lat.toFixed(6)}, ${G.lon.toFixed(6)}`, copy: true, highlight: true, sub: G.source },
      { label: 'Open in maps', links: [
        { label: 'Google Maps', href: `https://www.google.com/maps?q=${G.lat},${G.lon}` },
        { label: 'OpenStreetMap', href: `https://www.openstreetmap.org/?mlat=${G.lat}&mlon=${G.lon}#map=17/${G.lat}/${G.lon}` },
        { label: 'Apple Maps', href: `https://maps.apple.com/?ll=${G.lat},${G.lon}&q=Photo` },
        { label: 'Street View', href: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${G.lat},${G.lon}` },
      ] },
    );
    if (G.alt != null) gpsRows.push({ label: 'Altitude (signed)', value: `${G.alt.toFixed(1)} m (${(G.alt * 3.28084).toFixed(0)} ft)` });
    if (G.dir != null) gpsRows.push({ label: 'Camera facing', value: `${G.dir.toFixed(1)}° ${['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(G.dir / 22.5) % 16]}` });
    if (G.speed != null) gpsRows.push({ label: 'Speed', value: `${G.speed} ${G.fields.GPSSpeedRef?.display || ''}` });
    gpsRows.push({ header: 'All GPS fields' });
  }
  for (const [n, d] of GPS_FIELDS) {
    const e = G.fields[n];
    gpsRows.push(e ? exifRow(R, e, { desc: d }) : missingRow(R, n, d));
  }
  for (const [n, e] of Object.entries(G.fields)) if (!GPS_FIELDS.some(([x]) => x === n)) gpsRows.push(exifRow(R, e));
  const xmpGps = xmp(/^exif:GPS/);
  if (xmpGps.length) {
    gpsRows.push({ header: 'GPS in XMP' });
    xmpGps.forEach((p) => gpsRows.push(xmpRow(p)));
  }
  const iptcLoc = R.iptc.filter((i) => /City|Sub-location|Province|Country/.test(i.name));
  if (iptcLoc.length) {
    gpsRows.push({ header: 'Textual location (IPTC)' });
    iptcLoc.forEach((i) => gpsRows.push({ label: i.name, value: String(i.value), sub: 'IPTC' }));
  }
  S({
    id: 'gps', title: 'GPS & geolocation', icon: 'pin', count: Object.keys(G.fields).length,
    blocks: G.lat != null ? [{ type: 'map', data: { lat: G.lat, lon: G.lon, dir: G.dir, alt: G.alt, destLat: G.destLat, destLon: G.destLon } }] : [],
    rows: gpsRows,
    summary: G.lat != null ? 'This image reveals where it was taken.' : 'No GPS coordinates found.',
    actions: [
      R.editable.exif && { id: 'setGps', label: G.lat != null ? 'Change location' : 'Add location', icon: 'pin' },
      R.editable.exif && G.hasAny && { id: 'deleteGroup', group: 'GPS', label: 'Remove all GPS', icon: 'trash', danger: true },
    ].filter(Boolean),
  });

  // ---------------- Camera & device ----------------
  const camNames = ['Make', 'Model', 'UniqueCameraModel', 'LocalizedCameraModel', 'CameraOwnerName', 'CameraFirmware', 'HostComputer', 'Orientation', 'XResolution', 'YResolution', 'ResolutionUnit', 'SensingMethod', 'FocalPlaneXResolution', 'FocalPlaneYResolution', 'FocalPlaneResolutionUnit', 'ColorSpace', 'PixelXDimension', 'PixelYDimension', 'YCbCrPositioning', 'ComponentsConfiguration', 'ExifVersion', 'FlashpixVersion', 'FileSource', 'Rating', 'CompositeImage', 'AmbientTemperature', 'Humidity', 'Pressure', 'WaterDepth', 'CameraElevationAngle'];
  const camRows = camNames.map((n) => byName(n)).filter(Boolean).map((e) => exifRow(R, e));
  const devType = (() => {
    const m = `${make} ${model}`.toLowerCase();
    if (/apple|iphone|ipad/.test(m)) return 'Apple iPhone / iPad';
    if (/samsung|pixel|google|xiaomi|redmi|oneplus|oppo|vivo|huawei|honor|realme|motorola|nothing|poco|sony xperia|xperia/.test(m)) return 'Smartphone';
    if (/dji|hasselblad l|autel|parrot|skydio/.test(m)) return 'Drone';
    if (/gopro|insta360/.test(m)) return 'Action / 360° camera';
    if (/epson|canoscan|hp scan|fujitsu|brother/.test(m)) return 'Scanner';
    if (/canon|nikon|sony|fujifilm|olympus|om digital|panasonic|leica|pentax|ricoh|sigma|hasselblad|phase one/.test(m)) return 'Dedicated camera';
    return '';
  })();
  if (devType) camRows.unshift({ label: 'Device type (inferred)', value: devType, highlight: true, sub: 'Heuristic from make/model' });
  xmp(/^(tiff:Make|tiff:Model|aux:Firmware|aux:OwnerName|exifEX:CameraOwnerName|drone-dji:|dji:|GCamera:|Camera:)/).forEach((p) => camRows.push(xmpRow(p)));
  if (!byName('Make') && R.editable.exif) camRows.push(missingRow(R, 'Make', 'Manufacturer of the camera or device'));
  if (!byName('Model') && R.editable.exif) camRows.push(missingRow(R, 'Model', 'Model name of the camera or device'));
  S({ id: 'camera', title: 'Camera & device', icon: 'camera', count: camRows.filter((r) => !r.missing).length, rows: camRows, empty: !camRows.length && 'No camera or device information.' });

  // ---------------- Serial numbers ----------------
  const serialRows = [];
  for (const [n, d] of [['BodySerialNumber', 'Camera body serial number'], ['CameraSerialNumber', 'Camera body serial number (DNG)'], ['LensSerialNumber', 'Lens serial number'], ['ImageUniqueID', 'Unique ID assigned to the image']]) {
    const e = byName(n);
    if (e) serialRows.push(exifRow(R, e, { highlight: true }));
    else if (n !== 'CameraSerialNumber') serialRows.push(missingRow(R, n, d));
  }
  xmp(/SerialNumber|ImageNumber|InternalSerial|aux:SerialNumber|exifEX:(Body|Lens)SerialNumber/i).forEach((p) => serialRows.push({ ...xmpRow(p), highlight: true }));
  if (byName('MakerNote')) serialRows.push({ label: 'MakerNote', value: byName('MakerNote').display, desc: 'Proprietary maker notes frequently contain internal serial numbers, shutter count, firmware and AF data. Shown raw here.', sub: 'Exif · 0x927c' });
  S({ id: 'serials', title: 'Camera serial numbers', icon: 'fingerprint', count: serialRows.filter((r) => !r.missing).length, rows: serialRows, summary: 'Serial numbers can link photos to one physical camera — and to its owner.' });

  // ---------------- Lens & optics ----------------
  const lensNames = ['LensMake', 'LensModel', 'LensSpecification', 'DNGLensInfo', 'FocalLength', 'FocalLengthIn35mmFilm', 'MaxApertureValue', 'DigitalZoomRatio', 'SubjectDistance', 'SubjectDistanceRange', 'SubjectArea', 'SubjectLocation'];
  const lensRows = lensNames.map((n) => byName(n)).filter(Boolean).map((e) => exifRow(R, e));
  const fl = byName('FocalLength') ? rationalToNumber(byName('FocalLength').value[0]) : null;
  const fl35 = byName('FocalLengthIn35mmFilm')?.value?.[0];
  if (fl && fl35) lensRows.push({ label: 'Crop factor (computed)', value: `${(fl35 / fl).toFixed(2)}×`, highlight: true });
  if (fl35) {
    const fov = (2 * Math.atan(43.27 / (2 * fl35)) * 180) / Math.PI;
    const hfov = (2 * Math.atan(36 / (2 * fl35)) * 180) / Math.PI;
    lensRows.push({ label: 'Field of view (computed)', value: `${fov.toFixed(1)}° diagonal · ${hfov.toFixed(1)}° horizontal`, highlight: true });
  }
  xmp(/^(aux:Lens|aux:LensInfo|aux:LensID|aux:LensDistortInfo|exifEX:Lens|crs:LensProfile|crs:Lens)/).forEach((p) => lensRows.push(xmpRow(p)));
  if (!byName('LensModel') && R.editable.exif) lensRows.push(missingRow(R, 'LensModel', 'Lens model'));
  S({ id: 'lens', title: 'Lens & optics', icon: 'lens', count: lensRows.filter((r) => !r.missing).length, rows: lensRows });

  // ---------------- Exposure ----------------
  const expNames = ['ExposureTime', 'FNumber', 'ISOSpeedRatings', 'ISOSpeed', 'StandardOutputSensitivity', 'RecommendedExposureIndex', 'SensitivityType', 'ExposureProgram', 'ExposureMode', 'ExposureBiasValue', 'MeteringMode', 'Flash', 'FlashEnergy', 'LightSource', 'WhiteBalance', 'ShutterSpeedValue', 'ApertureValue', 'BrightnessValue', 'ExposureIndex', 'SceneCaptureType', 'SceneType', 'CustomRendered', 'GainControl', 'Contrast', 'Saturation', 'Sharpness', 'Gamma', 'SpectralSensitivity', 'CompressedBitsPerPixel'];
  const expRows = expNames.map((n) => byName(n)).filter(Boolean).map((e) => exifRow(R, e));
  const t = byName('ExposureTime') ? rationalToNumber(byName('ExposureTime').value[0]) : null;
  const N = byName('FNumber') ? rationalToNumber(byName('FNumber').value[0]) : null;
  const iso = byName('ISOSpeedRatings')?.value?.[0];
  if (t && N) {
    const ev = Math.log2((N * N) / t);
    expRows.unshift({ label: 'Exposure value (computed)', value: `EV ${ev.toFixed(2)}${iso ? ` · EV100 ${(ev - Math.log2(iso / 100)).toFixed(2)}` : ''}`, highlight: true, desc: 'Lower EV = darker scene (night ≈ 0–4, indoor ≈ 5–8, daylight ≈ 12–16).' });
  }
  if (t && N && iso) expRows.unshift({ label: 'Settings summary', value: `${byName('ExposureTime').display} · ${byName('FNumber').display} · ISO ${iso}${fl ? ` · ${fl} mm` : ''}`, highlight: true });
  xmp(/^crs:(Exposure|Contrast|Highlights|Shadows|Whites|Blacks|Temperature|Tint|Vibrance|Saturation|Clarity|Dehaze|Texture)/).forEach((p) => expRows.push({ ...xmpRow(p), sub: 'XMP · Lightroom/Camera Raw adjustment' }));
  S({ id: 'exposure', title: 'Exposure & shooting', icon: 'sun', count: expRows.length, rows: expRows, empty: !expRows.length && 'No exposure settings recorded.' });

  // ---------------- Date & time ----------------
  const dateRows = [];
  for (const [n, d] of DATE_FIELDS) {
    if (n === 'ModifyDate') {
      const e = byName('DateTime');
      const xm = xmp(/^xmp:ModifyDate$/)[0];
      dateRows.push(xm ? { ...xmpRow(xm), label: 'ModifyDate', desc: d } : e ? { label: 'ModifyDate', value: e.display, desc: `${d} (EXIF stores this as DateTime 0x0132)`, sub: 'IFD0 · 0x0132' } : { label: 'ModifyDate', value: 'Not present', desc: d, missing: true });
      continue;
    }
    const e = byName(n);
    dateRows.push(e ? exifRow(R, e, { desc: d }) : missingRow(R, n, d));
  }
  const ft = fileTimeRow(R);
  if (ft) dateRows.push(ft);
  dateRows.push({ label: 'File system: created / accessed', value: 'Not exposed by web browsers', desc: 'Browsers only reveal the last-modified time of a picked file. Creation and access times stay on your device.', missing: true, sub: 'Filesystem' });
  const otherDates = [
    ...xmp(/^(xmp:CreateDate|xmp:MetadataDate|photoshop:DateCreated|exif:DateTime|tiff:DateTime|xmpMM:History\[\d+\]\/stEvt:when|Iptc4xmpCore:|dc:date)/).filter((p) => /date|when|time/i.test(p.path)).map(xmpRow),
    ...R.iptc.filter((i) => /Date|Time/.test(i.name)).map((i) => ({ label: i.name, value: String(i.value), sub: 'IPTC' })),
    R.png?.info?.time && { label: 'PNG tIME (last modified)', value: R.png.info.time, sub: 'PNG chunk' },
    R.icc && { label: 'ICC profile created', value: R.icc.created, sub: 'ICC header (date the color profile was made, not the photo)' },
    ...(R.c2pa?.actions || []).filter((a) => a.when).map((a) => ({ label: `C2PA ${a.action}`, value: a.when, sub: 'C2PA action' })),
    byName('PreviewDateTime') && exifRow(R, byName('PreviewDateTime')),
  ].filter(Boolean);
  if (otherDates.length) {
    dateRows.push({ header: 'Other timestamps' });
    dateRows.push(...otherDates);
  }
  // consistency analysis
  const parseExifDate = (s) => {
    const m = String(s || '').match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
  };
  const dto = parseExifDate(byName('DateTimeOriginal')?.value);
  const dtm = parseExifDate(byName('DateTime')?.value);
  const insights = [];
  if (dto && dtm && Math.abs(dtm - dto) > 60000) {
    const diff = (dtm - dto) / 36e5;
    insights.push({ label: 'Capture vs. modify date', value: `File metadata was modified ${Math.abs(diff) >= 48 ? `${(Math.abs(diff) / 24).toFixed(1)} days` : `${Math.abs(diff).toFixed(1)} hours`} ${diff > 0 ? 'after' : 'BEFORE'} capture`, warn: true, desc: 'A difference usually means the image was edited or re-saved.' });
  }
  const gd = byName('GPSDateStamp')?.value;
  const gt = byName('GPSTimeStamp')?.value;
  if (dto && gd && Array.isArray(gt)) {
    const [y, mo, d] = String(gd).split(/[:-]/).map(Number);
    const gps = Date.UTC(y, mo - 1, d, ...gt.map((x) => Math.floor(rationalToNumber(x))));
    const off = (dto - gps) / 36e5;
    if (Math.abs(off) <= 14) insights.push({ label: 'Inferred time zone', value: `UTC${off >= 0 ? '+' : '−'}${Math.floor(Math.abs(off))}:${String(Math.round((Math.abs(off) % 1) * 60)).padStart(2, '0')}`, highlight: true, desc: 'Derived from the difference between local capture time and GPS (UTC) time.' });
  }
  const oto = byName('OffsetTimeOriginal')?.value;
  if (dto && oto) {
    const m = String(oto).match(/([+-])(\d{2}):(\d{2})/);
    if (m) {
      const utc = new Date(dto - (m[1] === '+' ? 1 : -1) * (Number(m[2]) * 60 + Number(m[3])) * 60000);
      insights.push({ label: 'Capture time in UTC', value: utc.toISOString().replace('T', ' ').replace('.000Z', ' UTC'), highlight: true });
    }
  }
  if (dto) {
    const age = (Date.now() - dto) / 864e5;
    insights.push({ label: 'Photo age', value: age > 365 ? `${(age / 365.25).toFixed(1)} years` : `${Math.round(age)} days`, sub: 'Computed from DateTimeOriginal' });
  }
  if (insights.length) dateRows.unshift(...insights, { header: 'Recorded timestamps' });
  S({ id: 'datetime', title: 'Date & time', icon: 'clock', count: dateRows.filter((r) => !r.missing && !r.header).length, rows: dateRows });

  // ---------------- IPTC ----------------
  const iptcRows = R.iptc.map((i) => ({ label: i.name, value: String(i.value), sub: `IPTC ${i.record}:${i.dataset}` }));
  const iptcX = xmp(/^(Iptc4xmpCore|Iptc4xmpExt|plus):/);
  if (iptcX.length) {
    iptcRows.push({ header: 'IPTC in XMP (Core / Extension / PLUS)' });
    iptcX.forEach((p) => iptcRows.push(xmpRow(p)));
  }
  S({
    id: 'iptc', title: 'IPTC', icon: 'news', count: R.iptc.length + iptcX.length, rows: iptcRows,
    actions: [R.editable.exif && R.iptc.length && (R.format.id === 'jpeg' || R.format.id === 'png') && { id: 'deleteBlock', block: 'iptc', label: 'Delete IPTC', icon: 'trash', danger: true }].filter(Boolean),
    empty: !iptcRows.length && 'No IPTC (press/caption) metadata.',
  });

  // ---------------- XMP ----------------
  const xmpRows = [];
  const nsOrder = [...new Set(R.xmp.props.map((p) => p.ns))];
  for (const ns of nsOrder) {
    xmpRows.push({ header: `${ns} · ${XMP_NS_LABELS[ns] || R.xmp.namespaces[ns] || 'Namespace'}` });
    R.xmp.props.filter((p) => p.ns === ns).forEach((p) => xmpRows.push({ ...xmpRow(p), value: String(p.value).length > 2000 ? `${String(p.value).slice(0, 2000)}… (${String(p.value).length.toLocaleString()} chars)` : String(p.value) }));
  }
  S({
    id: 'xmp', title: 'XMP', icon: 'code', count: R.xmp.props.length,
    summary: R.xmpPackets.length ? R.xmpPackets.map((p) => `${p.source} · ${fmtBytes(p.size)} · ${p.props} properties`).join('  |  ') + (R.xmp.toolkit ? `  |  toolkit: ${R.xmp.toolkit}` : '') : '',
    rows: xmpRows,
    blocks: R.xmpPackets.length ? [{ type: 'code', title: 'Raw XMP packet', data: R.xmpPackets.map((p) => p.xml).join('\n\n').slice(0, 200000) }] : [],
    actions: [R.editable.exif && R.xmpPackets.length && { id: 'deleteBlock', block: 'xmp', label: 'Delete XMP', icon: 'trash', danger: true }].filter(Boolean),
    empty: !R.xmp.props.length && 'No XMP packet.',
  });

  // ---------------- ICC ----------------
  const I = R.icc;
  const iccRows = I ? [
    { label: 'Description', value: I.description || '—', highlight: true },
    I.gamut && { label: 'Color gamut', value: I.gamut, highlight: true },
    { label: 'Copyright', value: I.copyright || '—' },
    { label: 'Source', value: R.iccSource || '—' },
    { label: 'Profile size', value: fmtBytes(I.bytes) },
    { label: 'Version', value: I.version },
    { label: 'Device class', value: I.class },
    { label: 'Color space → PCS', value: `${I.colorSpace} → ${I.pcs}` },
    { label: 'Created', value: I.created },
    { label: 'Preferred CMM', value: I.cmm || '—' },
    { label: 'Platform', value: I.platform },
    { label: 'Device manufacturer', value: I.deviceMfg || I.manufacturer || '—' },
    I.deviceModel && { label: 'Device model', value: I.deviceModel },
    { label: 'Rendering intent', value: String(I.intent) },
    { label: 'PCS illuminant (XYZ)', value: I.illuminant },
    { label: 'Profile creator', value: I.creator || '—' },
    { label: 'Profile ID (MD5)', value: I.profileId, mono: true },
    { header: `Tag table (${I.tags.length})` },
    ...I.tags.map((t) => ({ label: `${t.sig} · ${t.name}`, value: t.value ?? `${t.size} bytes`, sub: `${t.type || ''} @${t.offset} · ${t.size} B` })),
  ].filter(Boolean) : [];
  if (R.png?.info?.srgb) iccRows.push({ label: 'PNG sRGB intent', value: R.png.info.srgb, sub: 'PNG sRGB chunk' });
  if (R.png?.info?.gamma) iccRows.push({ label: 'PNG gamma', value: R.png.info.gamma, sub: 'PNG gAMA chunk' });
  if (R.png?.info?.cicp) iccRows.push({ label: 'PNG cICP', value: JSON.stringify(R.png.info.cicp), sub: 'HDR signalling' });
  const nclx = R.iso?.props?.find((p) => p.type === 'colr' && p.colourType === 'nclx');
  if (nclx) iccRows.push({ label: 'HEIF nclx color', value: `primaries ${nclx.primaries} · transfer ${nclx.transfer} · matrix ${nclx.matrix} · ${nclx.fullRange ? 'full' : 'limited'} range` });
  S({
    id: 'icc', title: 'ICC color profile', icon: 'palette', count: I ? I.tags.length : 0, rows: iccRows,
    actions: [R.editable.exif && I && { id: 'deleteBlock', block: 'icc', label: 'Delete ICC', icon: 'trash', danger: true, confirm: 'Removing the ICC profile can change how colors look (wide-gamut photos may look dull). Continue?' }].filter(Boolean),
    empty: !iccRows.length && 'No embedded ICC profile — viewers assume sRGB.',
  });

  // ---------------- Photoshop ----------------
  const psRows = R.photoshop.map((r) => ({ label: `${r.label}`, value: r.value, sub: `8BIM 0x${r.id.toString(16).padStart(4, '0')}${r.name ? ` "${r.name}"` : ''} · ${fmtBytes(r.size)}` }));
  xmp(/^photoshop:/).forEach((p) => psRows.push(xmpRow(p)));
  S({
    id: 'photoshop', title: 'Photoshop metadata', icon: 'layers', count: psRows.length, rows: psRows,
    actions: [R.format.id === 'jpeg' && R.photoshop.length && { id: 'deleteBlock', block: 'photoshop', label: 'Delete Photoshop IRB', icon: 'trash', danger: true }].filter(Boolean),
    empty: !psRows.length && 'No Photoshop image resource block.',
  });

  // ---------------- Software & editing history ----------------
  const swRows = [];
  ['Software', 'ProcessingSoftware', 'HostComputer', 'ImageEditingSoftware', 'RAWDevelopingSoftware', 'MetadataEditingSoftware', 'ImageEditor', 'CameraFirmware'].forEach((n) => byName(n) && swRows.push(exifRow(R, byName(n))));
  xmp(/^(xmp:CreatorTool|xmpMM:DocumentID|xmpMM:InstanceID|xmpMM:OriginalDocumentID|xmpMM:DerivedFrom|xmpMM:PreservedFileName|photoshop:History|crs:Version|crs:ProcessVersion|crs:RawFileName|crs:HasSettings|crs:HasCrop|crs:AlreadyApplied|lr:)/).forEach((p) => swRows.push(xmpRow(p)));
  const psVer = R.photoshop.find((r) => r.id === 0x0421);
  if (psVer) swRows.push({ label: 'Photoshop version info', value: psVer.value, sub: 'Photoshop IRB' });
  R.pngTexts.filter((t) => /software|generator|creator|tool/i.test(t.keyword)).forEach((t) => swRows.push({ label: `PNG ${t.keyword}`, value: t.text, sub: `PNG ${t.type}` }));
  if (R.jpeg?.info?.quality) swRows.push({ label: 'JPEG quality (estimated)', value: `~${R.jpeg.info.quality.estimate}% (luma ${R.jpeg.info.quality.luma}${R.jpeg.info.quality.chroma ? `, chroma ${R.jpeg.info.quality.chroma}` : ''})`, sub: 'From quantization tables' });
  const fbmd = R.iptc.find((i) => /FBMD/.test(String(i.value)));
  if (fbmd) swRows.push({ label: 'Facebook / Instagram processing', value: 'Contains FBMD marker — image passed through Meta servers', warn: true });
  const history = [];
  const hist = {};
  for (const p of R.xmp.props) {
    const m = p.path.match(/^xmpMM:History\[(\d+)\]\/stEvt:(\w+)/);
    if (m) {
      hist[m[1]] = hist[m[1]] || {};
      hist[m[1]][m[2]] = p.value;
    }
  }
  Object.keys(hist).sort((a, b) => a - b).forEach((k) => history.push({ title: hist[k].action || 'event', when: hist[k].when, detail: [hist[k].softwareAgent, hist[k].changed, hist[k].parameters].filter(Boolean).join(' · ') }));
  (R.c2pa?.actions || []).forEach((a) => history.push({ title: a.action, when: a.when, detail: [a.softwareAgent, a.digitalSourceType && sourceTypeLabel(a.digitalSourceType)].filter(Boolean).join(' · '), c2pa: true }));
  const crsCount = R.xmp.props.filter((p) => p.ns === 'crs').length;
  if (crsCount) swRows.push({ label: 'Camera Raw / Lightroom settings', value: `${crsCount} develop settings recorded (see XMP → crs)`, highlight: true });
  const editors = /photoshop|lightroom|gimp|snapseed|picsart|vsco|affinity|capture one|luminar|darktable|rawtherapee|pixelmator|canva|facetune|lensa|instagram|paint\.net|krita|photopea|meitu|faceapp|remini|picsart/i;
  const swText = swRows.map((r) => r.value).join(' ');
  const editorHit = swText.match(editors);
  if (editorHit) swRows.unshift({ label: 'Editing detected', value: `Processed with ${editorHit[0]}`, warn: true });
  S({
    id: 'software', title: 'Software & editing history', icon: 'history', count: swRows.length + history.length, rows: swRows,
    blocks: history.length ? [{ type: 'timeline', title: 'Edit history', data: history }] : [],
    empty: !swRows.length && !history.length && 'No software or editing history recorded.',
  });

  // ---------------- AI ----------------
  const A = R.ai;
  const aiRows = A.signals.map((s) => ({ label: s.source, value: s.detail, sub: `${s.strength} confidence`, warn: s.strength === 'high' }));
  if (A.generation) {
    aiRows.push({ header: `Generation parameters (${A.generation.tool})` });
    if (A.generation.prompt) aiRows.push({ label: 'Prompt', value: A.generation.prompt, highlight: true, copy: true });
    if (A.generation.negative) aiRows.push({ label: 'Negative prompt', value: A.generation.negative, copy: true });
    Object.entries(A.generation.settings || {}).forEach(([k, v]) => aiRows.push({ label: k, value: String(v) }));
    if (A.generation.comfy) {
      const c = A.generation.comfy;
      c.prompts.forEach((p, i) => aiRows.push({ label: `Prompt ${i + 1}`, value: p, copy: true, highlight: i === 0 }));
      c.models.filter(Boolean).forEach((m) => aiRows.push({ label: 'Model / checkpoint', value: m }));
      c.loras.filter(Boolean).forEach((m) => aiRows.push({ label: 'LoRA', value: m }));
      c.samplers.forEach((s, i) => aiRows.push({ label: `Sampler ${i + 1}`, value: Object.entries(s).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`).join(' · ') }));
      aiRows.push({ label: 'Graph nodes', value: String(c.nodes) });
    }
  }
  if (A.weak.length) {
    aiRows.push({ header: 'Weak indicators (not proof)' });
    A.weak.forEach((w) => aiRows.push({ label: 'Heuristic', value: w }));
  }
  aiRows.push({ label: 'Limitations', value: 'Invisible watermarks (Google SynthID, Meta Video Seal, etc.) cannot be read by a browser. Missing AI metadata does not prove an image is real — it is easily removed.', missing: true });
  S({ id: 'ai', title: 'AI-generation metadata', icon: 'robot', count: A.signals.length, rows: aiRows, blocks: [{ type: 'verdict', data: A }] });

  // ---------------- C2PA ----------------
  const C = R.c2pa;
  const c2Rows = C ? [
    { label: 'Manifests', value: String(C.manifestCount) },
    { label: 'Active manifest', value: C.activeLabel || '—', mono: true },
    { label: 'Claim generator', value: C.claimGenerator || '—', highlight: true },
    C.title && { label: 'Title', value: C.title },
    C.format && { label: 'Format', value: C.format },
    C.instanceID && { label: 'Instance ID', value: C.instanceID, mono: true },
    C.signer && { label: 'Signed by', value: C.signer.subject, highlight: true },
    C.signer && { label: 'Issuer', value: C.signer.issuer },
    C.signer && { label: 'Certificate validity', value: `${C.signer.notBefore} → ${C.signer.notAfter}` },
    C.algorithm && { label: 'Signature algorithm', value: C.algorithm },
    C.timestamp && { label: 'Time-stamp', value: C.timestamp },
    ...C.sourceTypes.map((s) => ({ label: 'Digital source type', value: sourceTypeLabel(s), warn: /trained/i.test(s) })),
    { label: 'Validation', value: 'Manifest is parsed and displayed but signatures are not cryptographically verified in the browser. Verify at contentcredentials.org/verify.', missing: true },
    { header: 'Assertions' },
    ...C.manifests.flatMap((m) => m.assertions.map((a) => ({ label: a.label, value: typeof a.data === 'string' ? a.data : JSON.stringify(cborToJson(a.data)).slice(0, 600), sub: m.label, mono: true }))),
  ].filter(Boolean) : [];
  S({
    id: 'c2pa', title: 'C2PA / Content Credentials', icon: 'shield', count: C ? C.manifestCount : 0, rows: c2Rows,
    blocks: C ? [
      { type: 'links', data: [{ label: 'Verify on contentcredentials.org', href: 'https://contentcredentials.org/verify' }] },
      { type: 'code', title: 'Manifest store (decoded)', data: JSON.stringify(C.manifests.map((m) => ({ label: m.label, claim: cborToJson(m.claim), signature: m.signature, assertions: m.assertions.map((a) => ({ label: a.label, data: cborToJson(a.data) })) })), null, 2).slice(0, 200000) },
    ] : [],
    actions: [R.editable.exif && C && { id: 'deleteBlock', block: 'c2pa', label: 'Delete C2PA', icon: 'trash', danger: true }].filter(Boolean),
    empty: !C && 'No C2PA / Content Credentials manifest embedded.',
  });

  // ---------------- Thumbnails ----------------
  const thumbs = R.previews.filter((p) => ['thumbnail', 'preview', 'c2pa'].includes(p.kind));
  const thRows = [];
  if (R.exif.thumbnail) thRows.push({ label: 'EXIF thumbnail', value: `${R.exif.thumbnail.width || '?'}×${R.exif.thumbnail.height || '?'} · ${fmtBytes(R.exif.thumbnail.length)} @ offset ${R.exif.thumbnail.offset}` });
  if (R.jpeg?.info?.jfif?.thumbW) thRows.push({ label: 'JFIF thumbnail', value: `${R.jpeg.info.jfif.thumbW}×${R.jpeg.info.jfif.thumbH}` });
  if (R.exif.thumbnail && R.dims && R.exif.thumbnail.width) {
    const a1 = R.dims.width / R.dims.height;
    const a2 = R.exif.thumbnail.width / R.exif.thumbnail.height;
    const swapped = R.dims.height / R.dims.width;
    if (Math.abs(a1 - a2) / a1 > 0.03 && Math.abs(swapped - a2) / swapped > 0.03) thRows.push({ label: 'Thumbnail mismatch', value: `Thumbnail aspect ${a2.toFixed(3)} ≠ image aspect ${a1.toFixed(3)} — the photo may have been cropped/edited after the thumbnail was made. Compare them below!`, warn: true });
  }
  S({
    id: 'thumbnails', title: 'Embedded thumbnails & previews', icon: 'image', count: thumbs.length,
    rows: thRows,
    blocks: thumbs.length ? [{ type: 'images', data: thumbs }] : [],
    actions: [R.editable.exif && R.exif.thumbnail && { id: 'removeThumbnail', label: 'Remove EXIF thumbnail', icon: 'trash', danger: true }].filter(Boolean),
    empty: !thumbs.length && !thRows.length && 'No embedded thumbnails or previews.',
  });

  // ---------------- Structure ----------------
  const stRows = [];
  const fi = R.format.id;
  if (R.jpeg) {
    const j = R.jpeg.info;
    stRows.push(
      { label: 'Encoding process', value: j.sof?.process || '—' },
      { label: 'Progressive', value: j.progressive ? `Yes (${j.scans} scans)` : 'No (baseline)' },
      { label: 'Bit depth', value: `${j.sof?.precision || 8}-bit` },
      { label: 'Components', value: j.sof ? `${j.sof.components.length} · ${j.sof.components.map((c) => `#${c.id} ${c.h}×${c.v} Q${c.tq}`).join(', ')}` : '—' },
      { label: 'Chroma subsampling', value: j.subsampling || '—' },
      j.quality && { label: 'Estimated quality', value: `${j.quality.estimate}% · ${j.quality.tables} quantization tables` },
      { label: 'Restart interval', value: String(j.restartInterval || 'none') },
      j.jfif && { label: 'JFIF', value: `v${j.jfif.version} · density ${j.jfif.xDensity}×${j.jfif.yDensity} ${j.jfif.units}` },
      j.adobe && { label: 'Adobe APP14', value: `version ${j.adobe.version} · transform ${j.adobe.transform}` },
      { label: 'Data after EOI', value: j.trailing ? `${fmtBytes(j.trailing)}` : 'None' },
    );
  }
  if (R.png) {
    const ih = R.png.info.ihdr;
    if (ih) stRows.push({ label: 'Color type', value: ih.colorType }, { label: 'Bit depth', value: `${ih.bitDepth}-bit` }, { label: 'Interlace', value: ih.interlace });
    if (R.png.info.animation) stRows.push({ label: 'Animated PNG (APNG)', value: `${R.png.info.animation.frames} frames · plays ${R.png.info.animation.plays}` });
    if (R.png.info.physical) stRows.push({ label: 'Physical size (pHYs)', value: R.png.info.physical.dpiX ? `${R.png.info.physical.dpiX} × ${R.png.info.physical.dpiY} DPI` : `${R.png.info.physical.x} × ${R.png.info.physical.y} (unit ${R.png.info.physical.unit})` });
    if (R.png.info.chrm) stRows.push({ label: 'Chromaticities', value: JSON.stringify(R.png.info.chrm) });
    if (R.png.info.sbit) stRows.push({ label: 'Significant bits', value: R.png.info.sbit });
    const bad = R.png.chunks.filter((c) => c.crcOk === false);
    if (bad.length) stRows.push({ label: 'CRC errors', value: `${bad.length} chunk(s) have bad checksums: ${bad.map((b) => b.type).join(', ')} — file was altered or corrupted`, warn: true });
    R.pngTexts.forEach((t) => stRows.push({
      label: `${t.type} · ${t.keyword}`,
      value: t.text.length > 3000 ? `${t.text.slice(0, 3000)}… (${t.text.length.toLocaleString()} chars)` : t.text,
      sub: `${t.compressed ? 'compressed · ' : ''}${t.lang ? `lang ${t.lang} · ` : ''}chunk @${t.chunkOffset}`,
      edit: R.editable.pngText ? { kind: 'pngtext', keyword: t.keyword, offset: t.chunkOffset, current: t.text } : null,
      del: R.editable.pngText ? { kind: 'block', block: `chunk:${t.chunkOffset}`, name: t.keyword } : null,
    }));
  }
  if (R.webp) {
    const w = R.webp.info;
    stRows.push({ label: 'Compression', value: w.format || '—' }, { label: 'Alpha', value: w.alpha ? 'Yes' : 'No' });
    if (w.flags) stRows.push({ label: 'VP8X flags', value: Object.entries(w.flags).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none' });
    if (w.animated) stRows.push({ label: 'Animation', value: `${w.frames} frames · loop ${w.loop}` });
  }
  if (R.gif) {
    const g = R.gif.info;
    stRows.push({ label: 'Version', value: g.version }, { label: 'Frames', value: String(g.frames) }, { label: 'Loop', value: String(g.loop ?? 'none') }, { label: 'Total duration', value: `${(g.totalDuration / 1000).toFixed(2)} s` }, { label: 'Global palette', value: g.globalColorTable ? `${g.colors} colors` : 'No' }, { label: 'Transparency', value: g.transparent ? 'Yes' : 'No' });
    g.apps.forEach((a) => stRows.push({ label: 'Application extension', value: a }));
    g.comments.forEach((c) => stRows.push({ label: 'Comment', value: c }));
  }
  if (R.iso) {
    const f = R.iso.ftyp;
    if (f) stRows.push({ label: 'Major brand', value: `${f.major}${({ heic: ' (HEIC)', avif: ' (AVIF)', mif1: ' (HEIF)', crx: ' (Canon CR3)' })[f.major] || ''}` }, { label: 'Compatible brands', value: f.compatible.join(', ') });
    stRows.push({ label: 'Items', value: `${R.iso.items.length} (primary #${R.iso.primary ?? '—'})` });
    R.iso.items.slice(0, 60).forEach((it) => stRows.push({ label: `Item #${it.id}`, value: `${it.type}${it.name ? ` "${it.name}"` : ''}${it.contentType ? ` · ${it.contentType}` : ''}`, sub: R.iso.props && R.iso.assoc[it.id] ? R.iso.assoc[it.id].map((i) => R.iso.props[i - 1]?.type).filter(Boolean).join(', ') : '' }));
    const hv = R.iso.props.find((p) => p.type === 'hvcC');
    if (hv) stRows.push({ label: 'HEVC codec', value: `profile ${hv.profile} · level ${hv.level} · ${hv.chroma} · ${hv.bitDepth}-bit` });
    const av = R.iso.props.find((p) => p.type === 'av1C');
    if (av) stRows.push({ label: 'AV1 codec', value: `profile ${av.profile} · ${av.bitDepth}-bit${av.mono ? ' · monochrome' : ''}` });
  }
  if (R.psd) Object.entries(R.psd).forEach(([k, v]) => stRows.push({ label: `PSD ${k}`, value: String(v) }));
  if (R.bmp) Object.entries(R.bmp).forEach(([k, v]) => stRows.push({ label: `BMP ${k}`, value: String(v) }));
  if (R.svg) Object.entries(R.svg).filter(([, v]) => v != null && v !== '').forEach(([k, v]) => stRows.push({ label: `SVG ${k}`, value: String(v), warn: k === 'scripts' && v > 0 }));
  R.comments.filter((c) => c.source === 'JPEG COM').forEach((c) => stRows.push({ label: 'JPEG comment (COM)', value: c.text, edit: R.editable.jpegComment ? { kind: 'comment', current: c.text } : null, del: R.editable.jpegComment ? { kind: 'block', block: 'comments', name: 'comment' } : null }));
  if (R.editable.jpegComment && !R.comments.some((c) => c.source === 'JPEG COM')) stRows.push({ label: 'JPEG comment (COM)', value: 'Not present', missing: true, edit: { kind: 'comment', current: '', adding: true } });
  if (R.mpf) {
    stRows.push({ header: 'MPF (Multi-Picture Format)' });
    R.mpf.entries.forEach((e) => stRows.push({ label: e.name, value: String(e.value), sub: 'MPF' }));
    R.mpf.images.forEach((i) => stRows.push({ label: `MP image #${i.index}`, value: `${i.type} · ${fmtBytes(i.size)} @ ${i.offset}${i.representative ? ' · representative' : ''}` }));
  }
  const deletableSeg = (it) => R.editable.exif && ((fi === 'jpeg' && /^APP|^COM/.test(it.name)) || (fi === 'png' && /^[a-z]/.test(it.name.trim())) || (fi === 'webp' && ['EXIF', 'XMP ', 'ICCP', 'C2PA'].includes(it.name)));
  S({
    id: 'structure', title: `${R.format.name} structure`, icon: 'blocks', count: R.structure.items.length,
    rows: stRows,
    blocks: R.structure.items.length ? [{ type: 'table', title: fi === 'jpeg' ? 'Segments' : fi === 'png' || fi === 'webp' ? 'Chunks' : 'Boxes / blocks', data: R.structure.items.map((it) => ({ ...it, deletable: deletableSeg(it), block: fi === 'jpeg' ? `segment:${it.offset}` : `chunk:${it.offset}` })) }] : [],
    actions: [R.editable.pngText && { id: 'addPngText', label: 'Add text chunk', icon: 'plus' }].filter(Boolean),
  });

  // ---------------- RAW ----------------
  const RW = R.raw;
  const rawRows = RW ? [
    { label: 'Is RAW', value: R.format.raw ? `Yes — ${R.format.name}` : RW.notRaw ? 'No (regular TIFF)' : 'Possibly', highlight: true },
    RW.vendor && { label: 'Vendor', value: RW.vendor },
    RW.model && { label: 'Model (header)', value: RW.model },
    RW.dngVersion && { label: 'DNG version', value: RW.dngVersion },
    RW.uniqueModel && { label: 'Unique camera model', value: RW.uniqueModel },
    RW.originalRaw && { label: 'Original RAW file name', value: RW.originalRaw },
    RW.blackLevel && { label: 'Black level', value: RW.blackLevel },
    RW.whiteLevel && { label: 'White level', value: RW.whiteLevel },
    RW.asShotNeutral && { label: 'As-shot neutral (WB)', value: RW.asShotNeutral },
    RW.colorMatrix1 && { label: 'Color matrix 1', value: RW.colorMatrix1 },
    RW.baselineExposure && { label: 'Baseline exposure', value: RW.baselineExposure },
    RW.previewOffset && { label: 'Embedded JPEG', value: `${fmtBytes(RW.previewLength)} @ ${RW.previewOffset}` },
    RW.cfaOffset && { label: 'CFA data', value: `${fmtBytes(RW.cfaLength)} @ ${RW.cfaOffset}` },
    ...(RW.images || []).flatMap((im) => [{ header: `${im.ifd}${im.isRaw ? ' · RAW sensor data' : ''}` }, { label: 'Size', value: `${im.width} × ${im.height}` }, im.subfile && { label: 'Role', value: im.subfile }, im.bits && { label: 'Bits per sample', value: im.bits }, im.compression && { label: 'Compression', value: im.compression }, im.photometric && { label: 'Photometric', value: im.photometric }, im.cfa && { label: 'CFA pattern', value: im.cfa }].filter(Boolean)),
  ].filter(Boolean) : [];
  S({ id: 'raw', title: 'RAW data', icon: 'chip', count: rawRows.length, rows: rawRows, empty: !rawRows.length && `Not a RAW file. Supported RAW: DNG, CR2, CR3, NEF, NRW, ARW, ORF, RW2, RAF, PEF, SRW and other TIFF-based formats.` });

  // ---------------- Depth / aux ----------------
  const depthPrev = R.previews.filter((p) => ['depth', 'gainmap', 'aux', 'motion'].includes(p.kind));
  const dRows = [];
  R.aux.forEach((a) => dRows.push({ label: a.label, value: `item #${a.id} (${a.itemType}) · ${a.width || '?'}×${a.height || '?'} · for item ${a.of}`, sub: a.auxType || a.relation }));
  xmp(/^(GDepth|GImage|GCamera|GPano|hdrgm|apdi|HDRGainMap|Container|MicroVideo|GContainer)/).filter((p) => !/:Data$/.test(p.path)).forEach((p) => dRows.push(xmpRow(p)));
  (R.mpf?.images || []).filter((i) => i.index > 1).forEach((i) => dRows.push({ label: `MPF image #${i.index}`, value: `${i.type} · ${fmtBytes(i.size)}` }));
  if (R.container) R.container.forEach((c, i) => dRows.push({ label: `Container item ${i + 1}`, value: `${c.Semantic || '?'} · ${c.Mime || ''}${c.Length ? ` · ${fmtBytes(Number(c.Length))}` : ''}` }));
  if (R.png?.info?.ihdr && /alpha/i.test(R.png.info.ihdr.colorType)) dRows.push({ label: 'Alpha channel', value: 'PNG has an alpha (transparency) channel' });
  S({ id: 'depth', title: 'Depth maps & auxiliary images', icon: 'depth', count: depthPrev.length + R.aux.length, rows: dRows, blocks: depthPrev.length ? [{ type: 'images', data: depthPrev }] : [], empty: !dRows.length && !depthPrev.length && 'No depth maps, gain maps, portrait mattes or motion-photo data found.' });

  // ---------------- File ----------------
  const ext = (R.file.name.split('.').pop() || '').toLowerCase();
  const fRows = [
    { label: 'File name', value: R.file.name, copy: true },
    { label: 'Extension', value: ext ? `.${ext}` : '—' },
    { label: 'Real format (magic bytes)', value: R.format.name },
    { label: 'Browser-reported MIME', value: R.file.type || '—' },
    { label: 'Detected MIME', value: R.format.mime },
    { label: 'Size', value: `${R.size.toLocaleString()} bytes (${fmtBytes(R.size)})` },
    ft,
    R.file.lastModified && { label: 'Last modified (relative)', value: relTime(R.file.lastModified) },
    { label: 'Created / accessed time', value: 'Not available in browsers (privacy sandbox)', missing: true },
    R.file.relativePath && { label: 'Relative path', value: R.file.relativePath },
    { label: 'Magic bytes', value: toHex(R.raw_u8.subarray(0, 16), 16, ' '), mono: true },
    ...R.warnings.filter((w) => /extension/i.test(w)).map((w) => ({ label: 'Extension mismatch', value: w, warn: true })),
  ].filter(Boolean);
  S({ id: 'file', title: 'Filesystem properties', icon: 'file', count: fRows.length, rows: fRows });

  // ---------------- Hashes ----------------
  const hRows = Object.entries(R.hashes).map(([k, v]) => ({ label: k, value: v, mono: true, copy: true }));
  if (F && F.hashes) {
    hRows.push({ header: 'Perceptual hashes (survive resizing/recompression)' });
    hRows.push({ label: 'aHash (average)', value: F.hashes.aHash, mono: true, copy: true }, { label: 'dHash (difference)', value: F.hashes.dHash, mono: true, copy: true }, { label: 'pHash (DCT)', value: F.hashes.pHash, mono: true, copy: true });
  }
  hRows.push({ label: 'Reverse image search', links: [
    { label: 'Google Lens', href: 'https://lens.google.com/' }, { label: 'TinEye', href: 'https://tineye.com/' }, { label: 'Bing Visual Search', href: 'https://www.bing.com/visualsearch' }, { label: 'Yandex Images', href: 'https://yandex.com/images/' },
  ], desc: 'Upload the image there yourself to find where else it appears online.' });
  S({ id: 'hashes', title: 'File hashes', icon: 'hash', count: Object.keys(R.hashes).length + (F?.hashes ? 3 : 0), rows: hRows, summary: 'Hashes change whenever you edit metadata — check the current version after saving.' });

  // ---------------- Forensics ----------------
  const foRows = [];
  if (R.trailing) {
    foRows.push({ label: 'Data after end of image', value: `${fmtBytes(R.trailing.length)} at offset ${R.trailing.offset}${R.trailing.explained ? ` — ${R.trailing.explained}` : ''}`, warn: !R.trailing.explained });
    if (R.trailing.signatures.length) foRows.push({ label: 'Embedded signatures in trailer', value: R.trailing.signatures.join(' · '), warn: true });
    if (R.trailing.strings.length) foRows.push({ label: 'Readable strings in trailer', value: R.trailing.strings.join(' | '), mono: true });
    foRows.push({ label: 'Trailer hex', value: R.trailing.hex, mono: true });
  }
  const pxW = byName('PixelXDimension')?.value?.[0];
  const pxH = byName('PixelYDimension')?.value?.[0];
  if (pxW && R.dims && (pxW !== R.dims.width || pxH !== R.dims.height) && !(pxW === R.dims.height && pxH === R.dims.width)) foRows.push({ label: 'Dimension mismatch', value: `EXIF says ${pxW}×${pxH} but image is ${R.dims.width}×${R.dims.height} — resized or cropped after capture`, warn: true });
  if (R.jpeg?.info?.quality && R.jpeg.info.quality.estimate < 75 && make) foRows.push({ label: 'Low JPEG quality for a camera file', value: `~${R.jpeg.info.quality.estimate}% — cameras normally save 90%+; suggests re-compression`, warn: true });
  if (!E.length && R.format.id === 'jpeg') foRows.push({ label: 'No EXIF in JPEG', value: 'Metadata was stripped (social media, messaging apps, screenshot or privacy tool).' });
  if (F) {
    const s = F.stats;
    foRows.push(
      { header: 'Pixel statistics' },
      { label: 'Decoded size', value: `${F.width} × ${F.height} (analyzed at ${F.sampled})` },
      { label: 'Brightness (mean luma)', value: `${s.brightness.toFixed(1)} / 255` },
      { label: 'Contrast (RMS)', value: s.contrast.toFixed(1) },
      { label: 'Mean RGB', value: `${s.meanR.toFixed(0)}, ${s.meanG.toFixed(0)}, ${s.meanB.toFixed(0)}` },
      { label: 'Saturation (avg)', value: `${s.saturation.toFixed(1)} %` },
      { label: 'Colorfulness', value: `${s.colorfulness.toFixed(1)} (${s.colorfulness < 15 ? 'muted' : s.colorfulness < 45 ? 'moderate' : s.colorfulness < 80 ? 'colorful' : 'very colorful'})` },
      { label: 'Unique colors (sample)', value: s.uniqueColors.toLocaleString() },
      { label: 'Grayscale', value: s.grayscale ? 'Yes' : 'No' },
      { label: 'Transparency', value: s.alphaPct > 0 ? `${s.alphaPct.toFixed(2)} % of pixels` : 'None' },
      { label: 'Clipped shadows / highlights', value: `${s.shadowsClip.toFixed(2)} % / ${s.highlightsClip.toFixed(2)} %` },
      { label: 'Luma entropy', value: `${s.entropy.toFixed(3)} bits (max 8)` },
      { label: 'Sharpness (Laplacian var.)', value: `${s.sharpness.toFixed(0)} · ${s.sharpLabel}` },
      { label: 'Noise estimate (σ)', value: `${s.noiseSigma.toFixed(2)}${s.noiseSigma < 0.8 ? ' — unusually clean (heavy denoise, render or AI?)' : ''}` },
      F.ela?.mean != null && { label: 'ELA mean error', value: `${F.ela.mean.toFixed(2)} (max ${F.ela.max}) — bright, uneven regions in the ELA map can indicate edits` },
    );
  }
  S({
    id: 'forensics', title: 'Visual & forensic analysis', icon: 'scan', count: foRows.filter((r) => !r.header).length,
    rows: foRows.filter(Boolean),
    blocks: [{ type: 'forensics', data: F || null }],
    summary: 'Error Level Analysis, noise residual, edge map, histogram and palette are computed from pixels on your device.',
  });

  return sections;
}

function relTime(ms) {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.round(d / 60)} minutes ago`;
  if (d < 86400) return `${Math.round(d / 3600)} hours ago`;
  if (d < 86400 * 365) return `${Math.round(d / 86400)} days ago`;
  return `${(d / 86400 / 365.25).toFixed(1)} years ago`;
}

/** JSON-safe export of a report */
export function exportReport(R, F) {
  const sections = buildSections(R, F);
  const out = { generator: 'MetaLens', exportedAt: new Date().toISOString(), file: R.file, format: R.format, dimensions: R.dims, sections: {} };
  for (const s of sections) {
    out.sections[s.title] = s.rows.filter((r) => !r.header && r.label).map((r) => ({ field: r.label, value: r.value ?? (r.links ? r.links.map((l) => l.href).join(' ') : ''), ...(r.sub ? { info: r.sub } : {}) }));
  }
  return out;
}

export function exportCsv(R, F) {
  const rows = [['Section', 'Field', 'Value', 'Info']];
  for (const s of buildSections(R, F)) for (const r of s.rows) if (!r.header && r.label) rows.push([s.title, r.label, r.value ?? '', r.sub ?? '']);
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
}

export function exportText(R, F) {
  let s = `MetaLens report — ${R.file.name}\nGenerated ${new Date().toISOString()}\n`;
  for (const sec of buildSections(R, F)) {
    s += `\n== ${sec.title} ==\n`;
    for (const r of sec.rows) {
      if (r.header) s += `\n  -- ${r.header} --\n`;
      else if (r.label) s += `  ${r.label}: ${r.value ?? (r.links ? r.links.map((l) => l.href).join(' ') : '')}\n`;
    }
  }
  return s;
}
