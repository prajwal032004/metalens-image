export function copyText(text) {
  try {
    navigator.clipboard.writeText(String(text));
    return true;
  } catch {
    return false;
  }
}
