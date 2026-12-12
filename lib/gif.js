// GIF block walker.
import { latin1, u16le, startsWith, utf8 } from './bytes.js';

export function isGif(u8) {
  return startsWith(u8, 'GIF87a') || startsWith(u8, 'GIF89a');
}

export function parseGif(u8) {
  const info = { version: latin1(u8, 0, 6), width: u16le(u8, 6), height: u16le(u8, 8), frames: 0, loop: null, comments: [], apps: [], globalColorTable: !!(u8[10] & 0x80), colors: 0, delays: [] , transparent: false };
  const blocks = [];
  let xmp = null;
  if (info.globalColorTable) info.colors = 2 << (u8[10] & 7);
  let o = 13 + (info.globalColorTable ? 3 * info.colors : 0);
  const readSub = (p) => {
    const parts = [];
    while (p < u8.length) {
      const n = u8[p];
      if (!n) return { data: parts, end: p + 1 };
      parts.push(u8.subarray(p + 1, p + 1 + n));
      p += n + 1;
    }
    return { data: parts, end: p };
  };
  let guard = 0;
  while (o < u8.length && guard++ < 200000) {
    const b = u8[o];
    if (b === 0x3b) {
      blocks.push({ type: 'Trailer', offset: o });
      o++;
      break;
    }
    if (b === 0x2c) {
      info.frames++;
      const flags = u8[o + 9];
      let p = o + 10;
      if (flags & 0x80) p += 3 * (2 << (flags & 7));
      p++; // LZW min code size
      const { end } = readSub(p);
      if (info.frames <= 300) blocks.push({ type: 'Image', offset: o, length: end - o });
      o = end;
      continue;
    }
    if (b === 0x21) {
      const label = u8[o + 1];
      const { data, end } = readSub(o + 2);
      if (label === 0xf9 && data[0]) {
        info.delays.push(u16le(data[0], 1) * 10);
        if (data[0][0] & 1) info.transparent = true;
      } else if (label === 0xfe) {
        info.comments.push(data.map((d) => latin1(d)).join(''));
        blocks.push({ type: 'Comment', offset: o, length: end - o });
      } else if (label === 0xff && data[0]) {
        const id = latin1(data[0]);
        info.apps.push(id);
        blocks.push({ type: `Application: ${id}`, offset: o, length: end - o });
        if (id.startsWith('NETSCAPE') && data[1]) info.loop = u16le(data[1], 1) || 'infinite';
        if (id.startsWith('XMP Data')) {
          // XMP is stored raw with a "magic trailer"; read till end of '</x:xmpmeta>'
          const s = utf8(u8, o + 14, Math.min(u8.length, o + 14 + 2_000_000));
          const endIdx = s.indexOf('</x:xmpmeta>');
          xmp = endIdx > 0 ? s.slice(0, endIdx + 12) : null;
        }
      } else if (label === 0x01) blocks.push({ type: 'Plain text', offset: o, length: end - o });
      o = end;
      continue;
    }
    o++;
  }
  info.totalDuration = info.delays.reduce((a, b) => a + b, 0);
  return { info, blocks, xmp };
}
