// Pixel-level visual & forensic analysis (browser only: uses canvas).

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type, quality));
}

function grayFrom(data, n) {
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  return g;
}

function hashToHex(bits) {
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) hex += ((bits[i] << 3) | (bits[i + 1] << 2) | (bits[i + 2] << 1) | bits[i + 3]).toString(16);
  return hex;
}

function smallGray(src, w, h) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return grayFrom(ctx.getImageData(0, 0, w, h).data, w * h);
}

function perceptualHashes(src) {
  // aHash 8x8
  const a = smallGray(src, 8, 8);
  const mean = a.reduce((s, v) => s + v, 0) / 64;
  const aBits = Array.from(a, (v) => (v > mean ? 1 : 0));
  // dHash 9x8
  const d = smallGray(src, 9, 8);
  const dBits = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) dBits.push(d[y * 9 + x] > d[y * 9 + x + 1] ? 1 : 0);
  // pHash 32x32 DCT
  const N = 32;
  const p = smallGray(src, N, N);
  const cos = [];
  for (let k = 0; k < 8; k++) {
    cos[k] = new Float32Array(N);
    for (let n = 0; n < N; n++) cos[k][n] = Math.cos(((2 * n + 1) * k * Math.PI) / (2 * N));
  }
  const dct = [];
  for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) {
    let s = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s += p[y * N + x] * cos[u][y] * cos[v][x];
    dct.push(s);
  }
  const vals = dct.slice(1);
  const med = [...vals].sort((x, y) => x - y)[Math.floor(vals.length / 2)];
  const pBits = dct.map((v) => (v > med ? 1 : 0));
  return { aHash: hashToHex(aBits), dHash: hashToHex(dBits), pHash: hashToHex(pBits) };
}

export async function runForensics(blob, onStep = () => {}) {
  const bmp = await createImageBitmap(blob);
  const W = bmp.width;
  const H = bmp.height;
  onStep('Sampling pixels');
  const scale = Math.min(1, 900 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * scale));
  const h = Math.max(1, Math.round(H * scale));
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const n = w * h;

  // Histograms & stats
  const hist = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256) };
  let sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0, alphaCount = 0, grayCount = 0, satSum = 0;
  let rgSum = 0, ybSum = 0, rg2 = 0, yb2 = 0;
  const colorSet = new Set();
  const buckets = new Map();
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = data[j], g = data[j + 1], b = data[j + 2], a = data[j + 3];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    hist.r[r]++; hist.g[g]++; hist.b[b]++; hist.l[l]++;
    sr += r; sg += g; sb += b; sl += l; sl2 += l * l;
    if (a < 255) alphaCount++;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx - mn < 6) grayCount++;
    satSum += mx ? (mx - mn) / mx : 0;
    const rg = r - g, yb = 0.5 * (r + g) - b;
    rgSum += rg; ybSum += yb; rg2 += rg * rg; yb2 += yb * yb;
    colorSet.add((r << 16) | (g << 8) | b);
    if (a > 16) {
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
  }
  const meanL = sl / n;
  const contrast = Math.sqrt(Math.max(0, sl2 / n - meanL * meanL));
  const mrg = rgSum / n, myb = ybSum / n;
  const colorfulness = Math.sqrt(Math.max(0, rg2 / n - mrg * mrg) + Math.max(0, yb2 / n - myb * myb)) + 0.3 * Math.sqrt(mrg * mrg + myb * myb);
  let entropy = 0;
  for (let i = 0; i < 256; i++) if (hist.l[i]) {
    const p = hist.l[i] / n;
    entropy -= p * Math.log2(p);
  }
  let shadows = 0, highlights = 0;
  for (let i = 0; i <= 2; i++) shadows += hist.l[i];
  for (let i = 253; i < 256; i++) highlights += hist.l[i];

  // Palette
  onStep('Extracting palette');
  const sorted = [...buckets.entries()].sort((a, b) => b[1] - a[1]);
  const palette = [];
  for (const [key, count] of sorted) {
    const r = ((key >> 10) & 31) * 8 + 4, g = ((key >> 5) & 31) * 8 + 4, b = (key & 31) * 8 + 4;
    const near = palette.find((p) => Math.abs(p.r - r) + Math.abs(p.g - g) + Math.abs(p.b - b) < 48);
    if (near) {
      near.count += count;
      continue;
    }
    palette.push({ r, g, b, count });
    if (palette.length >= 24) break;
  }
  palette.sort((a, b) => b.count - a.count);
  const totalPal = palette.reduce((s, p) => s + p.count, 0) || 1;
  const pal = palette.slice(0, 8).map((p) => ({ hex: '#' + [p.r, p.g, p.b].map((x) => Math.min(255, x).toString(16).padStart(2, '0')).join(''), pct: (p.count / totalPal) * 100 }));

  // Sharpness (Laplacian variance) & noise (Immerkær)
  onStep('Measuring sharpness & noise');
  const gray = grayFrom(data, n);
  let lapSum = 0, lap2 = 0, noiseSum = 0;
  const edges = new Uint8ClampedArray(n * 4);
  const resid = new Uint8ClampedArray(n * 4);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const c0 = gray[i];
    const up = gray[i - w], dn = gray[i + w], lf = gray[i - 1], rt = gray[i + 1];
    const ul = gray[i - w - 1], ur = gray[i - w + 1], dl = gray[i + w - 1], dr = gray[i + w + 1];
    const lap = up + dn + lf + rt - 4 * c0;
    lapSum += lap; lap2 += lap * lap;
    const m = 4 * c0 - 2 * (up + dn + lf + rt) + (ul + ur + dl + dr);
    noiseSum += Math.abs(m);
    const gx = -ul - 2 * lf - dl + ur + 2 * rt + dr;
    const gy = -ul - 2 * up - ur + dl + 2 * dn + dr;
    const mag = Math.min(255, Math.sqrt(gx * gx + gy * gy));
    const k = i * 4;
    edges[k] = edges[k + 1] = edges[k + 2] = mag; edges[k + 3] = 255;
    const blur = (up + dn + lf + rt + ul + ur + dl + dr + c0) / 9;
    const rv = Math.min(255, Math.abs(c0 - blur) * 10);
    resid[k] = rv; resid[k + 1] = rv * 0.85; resid[k + 2] = rv * 0.4; resid[k + 3] = 255;
  }
  const cnt = (w - 2) * (h - 2) || 1;
  const sharpness = lap2 / cnt - (lapSum / cnt) ** 2;
  const noiseSigma = Math.sqrt(Math.PI / 2) * (noiseSum / (6 * cnt));
  const toUrl = (arr) => {
    const cc = makeCanvas(w, h);
    cc.getContext('2d').putImageData(new ImageData(arr, w, h), 0, 0);
    return cc.toDataURL('image/png');
  };
  const edgeUrl = toUrl(edges);
  const residUrl = toUrl(resid);

  // ELA
  onStep('Running error level analysis');
  let ela = null;
  try {
    const es = Math.min(1, 1400 / Math.max(W, H));
    const ew = Math.max(1, Math.round(W * es)), eh = Math.max(1, Math.round(H * es));
    const ec = makeCanvas(ew, eh);
    const ectx = ec.getContext('2d', { willReadFrequently: true });
    ectx.fillStyle = '#fff';
    ectx.fillRect(0, 0, ew, eh);
    ectx.drawImage(bmp, 0, 0, ew, eh);
    const orig = ectx.getImageData(0, 0, ew, eh);
    const jpg = await canvasToBlob(ec, 'image/jpeg', 0.9);
    const rb = await createImageBitmap(jpg);
    ectx.drawImage(rb, 0, 0);
    const re = ectx.getImageData(0, 0, ew, eh);
    const out = new Uint8ClampedArray(orig.data.length);
    let sum = 0, max = 0;
    for (let i = 0; i < out.length; i += 4) {
      const dr = Math.abs(orig.data[i] - re.data[i]);
      const dg = Math.abs(orig.data[i + 1] - re.data[i + 1]);
      const db = Math.abs(orig.data[i + 2] - re.data[i + 2]);
      const m = Math.max(dr, dg, db);
      sum += m;
      if (m > max) max = m;
      out[i] = Math.min(255, dr * 18);
      out[i + 1] = Math.min(255, dg * 18);
      out[i + 2] = Math.min(255, db * 18);
      out[i + 3] = 255;
    }
    ectx.putImageData(new ImageData(out, ew, eh), 0, 0);
    ela = { url: ec.toDataURL('image/png'), mean: sum / (out.length / 4), max };
  } catch (e) {
    ela = { error: e.message };
  }

  onStep('Computing perceptual hashes');
  const hashes = perceptualHashes(bmp);
  bmp.close && bmp.close();
  const sharpLabel = sharpness > 500 ? 'Very sharp' : sharpness > 150 ? 'Sharp' : sharpness > 50 ? 'Slightly soft' : 'Blurry / very smooth';
  return {
    width: W, height: H, sampled: `${w}×${h}`,
    histogram: { r: Array.from(hist.r), g: Array.from(hist.g), b: Array.from(hist.b), l: Array.from(hist.l) },
    stats: {
      meanR: sr / n, meanG: sg / n, meanB: sb / n, brightness: meanL, contrast, entropy, colorfulness,
      saturation: (satSum / n) * 100, uniqueColors: colorSet.size, grayscale: grayCount / n > 0.985,
      alphaPct: (alphaCount / n) * 100, shadowsClip: (shadows / n) * 100, highlightsClip: (highlights / n) * 100,
      sharpness, sharpLabel, noiseSigma,
    },
    palette: pal,
    ela,
    edgeUrl,
    residUrl,
    hashes,
  };
}
