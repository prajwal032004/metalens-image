// Tiny XML parser + XMP (RDF) flattener. Works without DOMParser so it runs everywhere.
import { utf8, indexOfBytes } from './bytes.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e.toLowerCase()] ?? m;
  });
}

export function parseXml(str) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(str))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      // close tag
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === m[2]) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3]) {
      const attrs = {};
      const ar = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ar.exec(m[4] || ''))) attrs[a[1]] = decodeEntities(a[3] ?? a[4] ?? '');
      const node = { name: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined) top.text += decodeEntities(m[6]);
  }
  return root;
}

const SKIP_ATTR = /^(xmlns(:|$)|rdf:about|rdf:parseType|xml:lang|x:xmptk|rdf:resource)/;

/** Flatten an XMP packet into [{path, ns, value}] */
export function flattenXmp(xmlStr) {
  const tree = parseXml(xmlStr);
  const props = [];
  const namespaces = {};
  let toolkit = null;

  function collectNs(node) {
    for (const [k, v] of Object.entries(node.attrs)) if (k.startsWith('xmlns:')) namespaces[k.slice(6)] = v;
    if (node.attrs['x:xmptk']) toolkit = node.attrs['x:xmptk'];
    node.children.forEach(collectNs);
  }
  collectNs(tree);

  function push(path, value) {
    const v = typeof value === 'string' ? value.trim() : value;
    if (v === '' || v == null) return;
    const ns = path.split(/[:/[]/)[0];
    props.push({ path, ns, value: v });
  }

  function walkValue(node, path) {
    // node is a property element
    const kids = node.children;
    const container = kids.find((k) => /^rdf:(Seq|Bag|Alt)$/.test(k.name));
    if (node.attrs['rdf:resource']) push(path, node.attrs['rdf:resource']);
    if (container) {
      const lis = container.children.filter((k) => k.name === 'rdf:li');
      lis.forEach((li, i) => {
        const p = container.name === 'rdf:Alt' && li.attrs['xml:lang'] && li.attrs['xml:lang'] !== 'x-default' ? `${path}[${li.attrs['xml:lang']}]` : lis.length === 1 && container.name === 'rdf:Alt' ? path : `${path}[${i + 1}]`;
        walkStruct(li, p);
      });
      return;
    }
    walkStruct(node, path);
  }

  function walkStruct(node, path) {
    let hadChild = false;
    for (const [k, v] of Object.entries(node.attrs)) {
      if (SKIP_ATTR.test(k)) continue;
      push(`${path}/${k}`, v);
      hadChild = true;
    }
    for (const c of node.children) {
      if (c.name === 'rdf:Description') {
        walkStruct(c, path);
        hadChild = true;
      } else if (!c.name.startsWith('rdf:')) {
        walkValue(c, `${path}/${c.name}`);
        hadChild = true;
      }
    }
    if (!hadChild || node.text.trim()) push(path, node.text);
  }

  function findDescriptions(node, out = []) {
    if (node.name === 'rdf:Description') out.push(node);
    else node.children.forEach((c) => findDescriptions(c, out));
    return out;
  }

  for (const d of findDescriptions(tree)) {
    for (const [k, v] of Object.entries(d.attrs)) {
      if (SKIP_ATTR.test(k)) continue;
      push(k, v);
    }
    for (const c of d.children) walkValue(c, c.name);
  }
  return { props, namespaces, toolkit };
}

/** Find raw XMP packets anywhere in a file (fallback scan). */
export function scanXmpPackets(u8, limit = 4) {
  const packets = [];
  let from = 0;
  while (packets.length < limit) {
    const s = indexOfBytes(u8, '<x:xmpmeta', from);
    if (s < 0) break;
    const e = indexOfBytes(u8, '</x:xmpmeta>', s);
    if (e < 0) break;
    packets.push({ offset: s, xml: utf8(u8, s, e + 12) });
    from = e + 12;
  }
  if (!packets.length) {
    // some writers omit x:xmpmeta and only have rdf:RDF
    const s = indexOfBytes(u8, '<rdf:RDF');
    if (s >= 0) {
      const e = indexOfBytes(u8, '</rdf:RDF>', s);
      if (e > 0) packets.push({ offset: s, xml: utf8(u8, s, e + 10) });
    }
  }
  return packets;
}

export const XMP_NS_LABELS = {
  dc: 'Dublin Core', xmp: 'XMP Basic', xmpMM: 'Media Management (history)', xmpRights: 'Rights', photoshop: 'Photoshop',
  tiff: 'TIFF (XMP)', exif: 'EXIF (XMP)', exifEX: 'EXIF 2.3+ (XMP)', aux: 'Camera auxiliary (serials, lens)', crs: 'Camera Raw / Lightroom settings',
  lr: 'Lightroom', Iptc4xmpCore: 'IPTC Core', Iptc4xmpExt: 'IPTC Extension', plus: 'PLUS licensing', GDepth: 'Google Depth map', GImage: 'Google Image',
  GCamera: 'Google Camera', GPano: 'Google Photo Sphere', Container: 'Container directory', Item: 'Container item', hdrgm: 'Ultra HDR gain map',
  apdi: 'Apple depth', apple_desktop: 'Apple', stEvt: 'Event', stRef: 'Resource ref', mwg: 'Metadata WG regions', 'mwg-rs': 'MWG regions', MP: 'Microsoft Photo',
  MicrosoftPhoto: 'Microsoft Photo', xmpDM: 'Dynamic media', pdf: 'PDF', illustrator: 'Illustrator', c2pa: 'C2PA', xmpNote: 'XMP Note', dji: 'DJI drone', 'drone-dji': 'DJI drone',
  Camera: 'Camera (sensor)', FLIR: 'FLIR thermal', HDRGainMap: 'Apple HDR gain map', iX: 'iView', stArea: 'Area', stDim: 'Dimensions',
};
