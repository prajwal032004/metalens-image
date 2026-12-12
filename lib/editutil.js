export { startsWith, encodeUtf8, encodeLatin1, concatBytes } from './bytes.js';
import { isTiffHeader } from './tiff.js';

export function isTiffAt(u8, o) {
  return o >= 0 && o + 8 <= u8.length && isTiffHeader(u8, o);
}
