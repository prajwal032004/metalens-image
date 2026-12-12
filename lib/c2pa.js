// C2PA / Content Credentials: JUMBF box parsing, CBOR decoding, COSE signature + X.509 subject extraction.
// NOTE: This reads and displays manifests. It does NOT cryptographically validate signatures.
import { u32be, u64be, u16be, fourCC, utf8, toHex, latin1, concatBytes, indexOfBytes, startsWith } from './bytes.js';

// ---------- CBOR ----------
export function decodeCbor(u8, maxDepth = 40) {
  let p = 0;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  function readLen(ai) {
    if (ai < 24) return ai;
    if (ai === 24) return u8[p++];
    if (ai === 25) { const v = view.getUint16(p); p += 2; return v; }
    if (ai === 26) { const v = view.getUint32(p); p += 4; return v; }
    if (ai === 27) { const v = Number(view.getBigUint64(p)); p += 8; return v; }
    if (ai === 31) return -1;
    throw new Error('bad CBOR length');
  }
  function half(v) {
    const s = v & 0x8000 ? -1 : 1;
    const e = (v >> 10) & 0x1f;
    const f = v & 0x3ff;
    if (e === 0) return s * 2 ** -14 * (f / 1024);
    if (e === 31) return f ? NaN : s * Infinity;
    return s * 2 ** (e - 15) * (1 + f / 1024);
  }
  function item(depth) {
    if (depth > maxDepth) throw new Error('CBOR too deep');
    if (p >= u8.length) throw new Error('CBOR truncated');
    const b = u8[p++];
    const mt = b >> 5;
    const ai = b & 31;
    switch (mt) {
      case 0: return readLen(ai);
      case 1: return -1 - readLen(ai);
      case 2: case 3: {
        const len = readLen(ai);
        if (len === -1) {
          const parts = [];
          while (u8[p] !== 0xff) parts.push(item(depth + 1));
          p++;
          return mt === 2 ? concatBytes(parts) : parts.join('');
        }
        const d = u8.subarray(p, p + len);
        p += len;
        return mt === 2 ? d : utf8(d);
      }
      case 4: {
        const len = readLen(ai);
        const arr = [];
        if (len === -1) { while (u8[p] !== 0xff) arr.push(item(depth + 1)); p++; }
        else for (let i = 0; i < len; i++) arr.push(item(depth + 1));
        return arr;
      }
      case 5: {
        const len = readLen(ai);
        const obj = {};
        const add = () => {
          const k = item(depth + 1);
          obj[typeof k === 'object' ? JSON.stringify(k) : String(k)] = item(depth + 1);
        };
        if (len === -1) { while (u8[p] !== 0xff) add(); p++; }
        else for (let i = 0; i < len; i++) add();
        return obj;
      }
      case 6: {
        const tag = readLen(ai);
        const v = item(depth + 1);
        return { __tag: tag, value: v };
      }
      case 7: {
        if (ai === 20) return false;
        if (ai === 21) return true;
        if (ai === 22) return null;
        if (ai === 23) return undefined;
        if (ai === 25) { const v = view.getUint16(p); p += 2; return half(v); }
        if (ai === 26) { const v = view.getFloat32(p); p += 4; return v; }
        if (ai === 27) { const v = view.getFloat64(p); p += 8; return v; }
        if (ai < 24) return `simple(${ai})`;
        if (ai === 24) return `simple(${u8[p++]})`;
        throw new Error('bad CBOR simple');
      }
      default: throw new Error('bad CBOR');
    }
  }
  return item(0);
}

// ---------- JUMBF ----------
function readBoxes(u8, start, end, depth = 0) {
  const boxes = [];
  let o = start;
  let guard = 0;
  while (o + 8 <= end && guard++ < 2000) {
    let size = u32be(u8, o);
    const type = fourCC(u8, o + 4);
    let header = 8;
    if (size === 1) { size = u64be(u8, o + 8); header = 16; }
    else if (size === 0) size = end - o;
    if (size < header || o + size > end) break;
    const ds = o + header;
    const de = o + size;
    const box = { type, offset: o, size };
    if (type === 'jumb' && depth < 20) {
      box.children = readBoxes(u8, ds, de, depth + 1);
      const d = box.children.find((c) => c.type === 'jumd');
      if (d) Object.assign(box, { label: d.label, contentType: d.contentType, contentTypeName: d.contentTypeName });
    } else if (type === 'jumd') {
      const uuid = toHex(u8.subarray(ds, ds + 16));
      box.contentType = uuid;
      box.contentTypeName = JUMBF_TYPES[uuid.slice(0, 8)] || uuid;
      const toggles = u8[ds + 16];
      let p = ds + 17;
      if (toggles & 2) {
        const z = u8.indexOf(0, p);
        box.label = utf8(u8, p, z < 0 || z > de ? de : z);
        p = (z < 0 ? de : z) + 1;
      }
      if (toggles & 4) { box.id = u32be(u8, p); p += 4; }
    } else if (type === 'cbor') {
      try { box.data = decodeCbor(u8.subarray(ds, de)); } catch (e) { box.error = e.message; box.raw = u8.subarray(ds, de); }
    } else if (type === 'json') {
      try { box.data = JSON.parse(utf8(u8, ds, de)); } catch (e) { box.error = e.message; box.text = utf8(u8, ds, de); }
    } else if (type === 'bfdb') {
      const toggles = u8[ds];
      const z = u8.indexOf(0, ds + 1);
      box.mediaType = latin1(u8, ds + 1, z);
      if (toggles & 1) {
        const z2 = u8.indexOf(0, z + 1);
        box.fileName = utf8(u8, z + 1, z2);
      }
    } else if (type === 'bidb') {
      box.raw = u8.subarray(ds, de);
    } else if (type === 'uuid') {
      box.uuid = toHex(u8.subarray(ds, ds + 16));
      box.raw = u8.subarray(ds + 16, de);
    } else if (type === 'c2sh') {
      box.raw = u8.subarray(ds, de);
    }
    boxes.push(box);
    o = de;
  }
  return boxes;
}

const JUMBF_TYPES = {
  '6332706d': 'C2PA manifest store', '63326d61': 'C2PA manifest', '63326173': 'C2PA assertion store', '63326373': 'C2PA claim',
  '63326361': 'C2PA claim signature', '6332636c': 'C2PA claim', '63626f72': 'CBOR content', '6a736f6e': 'JSON content',
  '40cb0c32': 'Embedded file', '63327663': 'Verifiable credentials', '63326462': 'C2PA databoxes', '75756964': 'UUID content',
};

/** Collect JUMBF bytes from JPEG APP11 segments (reassembling multi-segment boxes). */
export function assembleJpegJumbf(payloads) {
  const byInstance = new Map();
  for (const { data } of payloads) {
    if (!startsWith(data, 'JP')) continue;
    const en = u16be(data, 2);
    const z = u32be(data, 4);
    if (!byInstance.has(en)) byInstance.set(en, []);
    byInstance.get(en).push({ z, data });
  }
  const out = [];
  for (const [, list] of byInstance) {
    list.sort((a, b) => a.z - b.z);
    const parts = [];
    list.forEach((s, i) => {
      if (i === 0) parts.push(s.data.subarray(8));
      else {
        // skip repeated LBox/TBox(/XLBox) header
        const lbox = u32be(s.data, 8);
        parts.push(s.data.subarray(8 + (lbox === 1 ? 16 : 8)));
      }
    });
    out.push(concatBytes(parts));
  }
  return out;
}

export function findJumbfInBytes(u8) {
  // Generic scan for a top-level 'jumb' box labelled c2pa
  const res = [];
  let from = 0;
  while (res.length < 3) {
    const i = indexOfBytes(u8, 'jumb', from);
    if (i < 4) break;
    const size = u32be(u8, i - 4);
    if (size > 16 && i - 4 + size <= u8.length && indexOfBytes(u8, 'c2pa', i, i + 64) > 0) {
      res.push(u8.subarray(i - 4, i - 4 + size));
      from = i - 4 + size;
    } else from = i + 4;
  }
  return res;
}

// ---------- DER / X.509 (subject & validity) ----------
function derRead(u8, p) {
  const tag = u8[p];
  let len = u8[p + 1];
  let h = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + u8[p + 2 + i];
    h += n;
  }
  return { tag, start: p + h, end: p + h + len, hdr: p };
}
function derChildren(u8, node) {
  const out = [];
  let p = node.start;
  while (p < node.end) {
    const c = derRead(u8, p);
    out.push(c);
    p = c.end;
  }
  return out;
}
const OIDS = { '2.5.4.3': 'CN', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '1.2.840.113549.1.9.1': 'E' };
function oidStr(u8, n) {
  const b = u8.subarray(n.start, n.end);
  const parts = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join('.');
}
function nameStr(u8, n) {
  const out = [];
  for (const set of derChildren(u8, n)) for (const seq of derChildren(u8, set)) {
    const [oid, val] = derChildren(u8, seq);
    if (!oid || !val) continue;
    const key = OIDS[oidStr(u8, oid)] || oidStr(u8, oid);
    out.push(`${key}=${val.tag === 0x1e ? new TextDecoder('utf-16be').decode(u8.subarray(val.start, val.end)) : utf8(u8, val.start, val.end)}`);
  }
  return out.join(', ');
}
function timeStr(u8, n) {
  const s = latin1(u8, n.start, n.end);
  if (n.tag === 0x17) return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)} ${s.slice(6, 8)}:${s.slice(8, 10)} UTC`;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)} UTC`;
}
export function parseCert(der) {
  try {
    const cert = derRead(der, 0);
    const [tbs] = derChildren(der, cert);
    let kids = derChildren(der, tbs);
    if (kids[0].tag === 0xa0) kids = kids.slice(1);
    const [serial, , issuer, validity, subject] = kids;
    const [nb, na] = derChildren(der, validity);
    return { subject: nameStr(der, subject), issuer: nameStr(der, issuer), notBefore: timeStr(der, nb), notAfter: timeStr(der, na), serial: toHex(der.subarray(serial.start, serial.end)) };
  } catch {
    return null;
  }
}

const COSE_ALGS = { '-7': 'ES256', '-35': 'ES384', '-36': 'ES512', '-37': 'PS256', '-38': 'PS384', '-39': 'PS512', '-8': 'EdDSA' };

function parseCose(cbor) {
  let v = cbor && cbor.__tag === 18 ? cbor.value : cbor;
  if (!Array.isArray(v)) return null;
  const [prot, unprot] = v;
  let protHdr = {};
  try { if (prot instanceof Uint8Array && prot.length) protHdr = decodeCbor(prot); } catch { /* */ }
  const all = { ...(unprot || {}), ...protHdr };
  let chain = all['33'];
  if (chain instanceof Uint8Array) chain = [chain];
  const certs = Array.isArray(chain) ? chain.map(parseCert).filter(Boolean) : [];
  let timestamp = null;
  const sigTst = all.sigTst || all.sigTst2;
  if (sigTst) timestamp = 'RFC 3161 time-stamp present';
  return { algorithm: COSE_ALGS[String(all['1'])] || String(all['1'] ?? 'unknown'), certs, timestamp };
}

// ---------- Interpretation ----------
const SOURCE_TYPES = {
  trainedAlgorithmicMedia: 'Created using generative AI (trained algorithmic media)',
  compositeWithTrainedAlgorithmicMedia: 'Composite that includes generative-AI elements',
  algorithmicallyEnhanced: 'Algorithmically enhanced',
  algorithmicMedia: 'Purely algorithmic media (not trained AI)',
  digitalCapture: 'Original digital capture (camera)',
  negativeFilm: 'Scanned negative film', positiveFilm: 'Scanned positive film', print: 'Scanned print',
  minorHumanEdits: 'Human edits (minor)', humanEdits: 'Human edits', compositeCapture: 'Composite capture',
  compositeSynthetic: 'Composite synthetic', screenCapture: 'Screen capture', virtualRecording: 'Virtual recording',
  digitalArt: 'Digital art (human-made)', composite: 'Composite', dataDrivenMedia: 'Data-driven media',
};
export function sourceTypeLabel(url = '') {
  const key = String(url).split('/').pop();
  return SOURCE_TYPES[key] || key;
}

function walkJumb(box, fn, path = []) {
  fn(box, path);
  (box.children || []).forEach((c) => walkJumb(c, fn, box.label ? [...path, box.label] : path));
}

export function interpretC2pa(jumbfBlobs) {
  const stores = [];
  for (const blob of jumbfBlobs) {
    const boxes = readBoxes(blob, 0, blob.length);
    for (const top of boxes) if (top.type === 'jumb') stores.push(top);
  }
  if (!stores.length) return null;
  const manifests = [];
  const thumbnails = [];
  for (const store of stores) {
    for (const m of (store.children || []).filter((c) => c.type === 'jumb')) {
      const man = { label: m.label, claim: null, assertions: [], signature: null, actions: [], ingredients: [] };
      for (const c of (m.children || []).filter((x) => x.type === 'jumb')) {
        if (c.label && c.label.startsWith('c2pa.claim')) {
          const cb = c.children.find((x) => x.type === 'cbor' || x.type === 'json');
          man.claim = cb?.data || null;
        } else if (c.label === 'c2pa.signature') {
          const cb = c.children.find((x) => x.type === 'cbor');
          man.signature = cb ? parseCose(cb.data) : null;
        } else if (c.label === 'c2pa.assertions') {
          for (const a of (c.children || []).filter((x) => x.type === 'jumb')) {
            const content = a.children.find((x) => ['cbor', 'json'].includes(x.type));
            const assertion = { label: a.label, data: content?.data ?? null };
            const bfdb = a.children.find((x) => x.type === 'bfdb');
            const bidb = a.children.find((x) => x.type === 'bidb');
            if (bidb && bidb.raw) {
              assertion.mediaType = bfdb?.mediaType || 'image/jpeg';
              thumbnails.push({ label: a.label, manifest: m.label, mediaType: assertion.mediaType, data: bidb.raw });
              assertion.data = `${bidb.raw.length} bytes (${assertion.mediaType})`;
            }
            if (a.label && a.label.startsWith('c2pa.actions') && content?.data?.actions) {
              for (const act of content.data.actions) man.actions.push(act);
            }
            if (a.label && a.label.startsWith('c2pa.ingredient') && content?.data) man.ingredients.push(content.data);
            man.assertions.push(assertion);
          }
        }
      }
      manifests.push(man);
    }
  }
  const active = manifests[manifests.length - 1];
  const claim = active?.claim || {};
  const gen = claim.claim_generator || (Array.isArray(claim.claim_generator_info) ? claim.claim_generator_info.map((g) => `${g.name || ''} ${g.version || ''}`.trim()).join(', ') : claim.claim_generator_info?.name) || '';
  const allActions = manifests.flatMap((m) => m.actions);
  const sourceTypes = [...new Set(allActions.map((a) => a.digitalSourceType).filter(Boolean))];
  const softwareAgents = [...new Set(allActions.map((a) => (typeof a.softwareAgent === 'string' ? a.softwareAgent : a.softwareAgent?.name)).filter(Boolean))];
  return {
    manifestCount: manifests.length,
    activeLabel: active?.label,
    claimGenerator: gen,
    title: claim['dc:title'] || claim.title || '',
    format: claim['dc:format'] || '',
    instanceID: claim.instanceID || claim.instanceId || '',
    signer: active?.signature?.certs?.[0] || null,
    algorithm: active?.signature?.algorithm,
    timestamp: active?.signature?.timestamp,
    actions: allActions.map((a) => ({ action: a.action, when: a.when, softwareAgent: typeof a.softwareAgent === 'string' ? a.softwareAgent : a.softwareAgent?.name, digitalSourceType: a.digitalSourceType, description: a.description || a.parameters?.description })),
    sourceTypes,
    softwareAgents,
    manifests,
    thumbnails,
    stores,
    walk: walkJumb,
  };
}

/** Make JSON-safe copy of CBOR data for display */
export function cborToJson(v, depth = 0) {
  if (depth > 12) return '…';
  if (v instanceof Uint8Array) return `<${v.length} bytes ${toHex(v, 16)}>`;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => cborToJson(x, depth + 1));
  if (v && typeof v === 'object') {
    if ('__tag' in v) return { [`tag(${v.__tag})`]: cborToJson(v.value, depth + 1) };
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = cborToJson(x, depth + 1);
    return o;
  }
  return v;
}
