'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import Icon from './Icon';
import { fmtBytes } from '@/lib/bytes';
import { copyText } from './util';

// ---------- Overview ----------
export function OverviewBlock({ data, report: R }) {
  const tiles = [
    ['Camera', [data.make, data.model].filter(Boolean).join(' ') || 'Not recorded'],
    ['Lens', data.lens || 'Not recorded'],
    ['Captured', data.captured || 'Not recorded'],
    ['Software', data.software || 'Not recorded'],
    ['Location', R.gps.lat != null ? `${R.gps.lat.toFixed(5)}, ${R.gps.lon.toFixed(5)}` : 'Not recorded'],
    ['AI traces', { ai: 'Found', possible: 'Possible', weak: 'Weak hints only', none: 'None found' }[R.ai.verdict]],
  ];
  return (
    <div className="ov">
      <dl className="ov-grid">
        {tiles.map(([k, v]) => (
          <div key={k} className={`ov-tile ${/Not recorded|None found/.test(v) ? 'is-dim' : ''} ${k === 'AI traces' && R.ai.verdict === 'ai' ? 'is-alert' : ''} ${k === 'Location' && R.gps.lat != null ? 'is-alert' : ''}`}>
            <dt>{k}</dt><dd>{v}</dd>
          </div>
        ))}
      </dl>
      {data.blocksFound.length > 0 && (
        <ul className="chips" aria-label="Metadata blocks present">
          {data.blocksFound.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
    </div>
  );
}

// ---------- Map ----------
export function MapBlock({ data }) {
  const { lat, lon, dir, destLat, destLon } = data;
  const [addr, setAddr] = useState(null);
  const [loading, setLoading] = useState(false);
  const d = 0.006;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${lon - d},${lat - d},${lon + d},${lat + d}&layer=mapnik&marker=${lat},${lon}`;
  const lookup = async () => {
    setLoading(true);
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`, { headers: { Accept: 'application/json' } });
      const j = await r.json();
      setAddr(j.display_name || 'No address found');
    } catch (e) {
      setAddr(`Lookup failed: ${e.message}`);
    }
    setLoading(false);
  };
  return (
    <div className="map">
      <div className="map-frame">
        <iframe title="Map of the photo location" src={src} loading="lazy" referrerPolicy="no-referrer" />
        {dir != null && (
          <div className="compass" title={`Camera facing ${dir.toFixed(0)}°`}>
            <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden>
              <circle cx="32" cy="32" r="29" className="c-ring" />
              <text x="32" y="12" textAnchor="middle" className="c-n">N</text>
              <g style={{ transform: `rotate(${dir}deg)`, transformOrigin: '32px 32px' }}>
                <path d="M32 8 L40 34 L32 29 L24 34 Z" className="c-arrow" />
              </g>
            </svg>
            <span>{dir.toFixed(0)}°</span>
          </div>
        )}
      </div>
      <div className="map-foot">
        {addr ? <p className="map-addr"><Icon name="pin" size={15} />{addr}</p> : (
          <button type="button" className="btn btn-sm" onClick={lookup} disabled={loading}>
            <Icon name="search" size={15} />{loading ? 'Looking up…' : 'Look up street address'}
          </button>
        )}
        <span className="map-note">Address lookup sends only the coordinates to OpenStreetMap Nominatim, and only when you click.</span>
        {destLat != null && <span className="map-note">Destination recorded: {destLat.toFixed(5)}, {destLon.toFixed(5)}</span>}
      </div>
    </div>
  );
}

// ---------- Images (thumbnails / previews / depth) ----------
function useBlobUrl(bytes, mime) {
  const url = useMemo(() => (bytes ? URL.createObjectURL(new Blob([bytes], { type: mime })) : null), [bytes, mime]);
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  return url;
}

function Thumb({ item, onOpen }) {
  const url = useBlobUrl(item.bytes, item.mime);
  const [dims, setDims] = useState(item.width ? `${item.width}×${item.height}` : '');
  const [broken, setBroken] = useState(false);
  const isVideo = /^video\//.test(item.mime);
  const ext = (item.mime.split('/')[1] || 'bin').replace('jpeg', 'jpg');
  return (
    <figure className="thumb">
      <button type="button" className="thumb-img" onClick={() => !isVideo && !broken && onOpen(url, item.label)} aria-label={`Open ${item.label}`}>
        {isVideo ? <video src={url} controls muted playsInline /> : broken ? <span className="thumb-broken">Preview not decodable ({item.mime})</span> : (
          <img src={url} alt={item.label} onLoad={(e) => !dims && setDims(`${e.target.naturalWidth}×${e.target.naturalHeight}`)} onError={() => setBroken(true)} />
        )}
      </button>
      <figcaption>
        <span className="thumb-l">{item.label}</span>
        <span className="thumb-m">{[dims, fmtBytes(item.bytes.length), item.source].filter(Boolean).join(' · ')}</span>
        <a className="thumb-dl" href={url} download={`${item.label.replace(/[^\w-]+/g, '_').slice(0, 60)}.${ext}`}><Icon name="save" size={14} />Download</a>
      </figcaption>
    </figure>
  );
}

export function ImagesBlock({ items }) {
  const [box, setBox] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    if (!box) return;
    gsap.fromTo(ref.current, { opacity: 0 }, { opacity: 1, duration: 0.25 });
    gsap.fromTo(ref.current.querySelector('img'), { scale: 0.92 }, { scale: 1, duration: 0.4, ease: 'expo.out' });
    const k = (e) => e.key === 'Escape' && setBox(null);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [box]);
  return (
    <>
      <div className="thumbs">{items.map((it, i) => <Thumb key={i} item={it} onOpen={(url, label) => setBox({ url, label })} />)}</div>
      {box && (
        <div className="lightbox" ref={ref} role="dialog" aria-label={box.label} onClick={() => setBox(null)}>
          <img src={box.url} alt={box.label} />
          <p>{box.label}</p>
          <button type="button" className="icon-btn lb-x" aria-label="Close"><Icon name="x" /></button>
        </div>
      )}
    </>
  );
}

// ---------- Code ----------
export function CodeBlock({ title, text }) {
  const [copied, setCopied] = useState(false);
  return (
    <details className="code">
      <summary><Icon name="code" size={15} />{title}<span className="code-size">{fmtBytes(text.length)}</span></summary>
      <div className="code-wrap">
        <button type="button" className="btn btn-sm code-copy" onClick={() => { copyText(text); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />{copied ? 'Copied' : 'Copy'}
        </button>
        <pre>{text}</pre>
      </div>
    </details>
  );
}

// ---------- Table (structure) ----------
export function TableBlock({ title, rows, onAct }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 60);
  return (
    <div className="tbl">
      <h3>{title} <span>({rows.length})</span></h3>
      <div className="tbl-scroll">
        <table>
          <thead><tr><th>Name</th><th>Kind</th><th className="num">Offset</th><th className="num">Length</th>{onAct && <th aria-label="Actions" />}</tr></thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i}>
                <td className="mono pre">{r.name}</td>
                <td>{r.kind}</td>
                <td className="num mono">{r.offset?.toLocaleString()}</td>
                <td className="num mono">{fmtBytes(r.length)}</td>
                {onAct && <td>{r.deletable && (
                  <button type="button" className="mini mini-danger" onClick={() => onAct({ type: 'delete', spec: { kind: 'block', block: r.block, name: `${r.name.trim()} ${r.kind || ''}`.trim() } })} aria-label={`Delete ${r.name}`} title="Remove this block"><Icon name="trash" size={14} /></button>
                )}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 60 && <button type="button" className="more" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </div>
  );
}

// ---------- Timeline ----------
export function TimelineBlock({ title, items }) {
  return (
    <div className="timeline">
      <h3>{title}</h3>
      <ol>
        {items.map((it, i) => (
          <li key={i} className={it.c2pa ? 'is-c2pa' : ''}>
            <span className="tl-dot" aria-hidden />
            <div>
              <strong>{it.title}</strong>
              {it.when && <time>{it.when}</time>}
              {it.detail && <p>{it.detail}</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------- AI verdict ----------
export function VerdictBlock({ data }) {
  const v = {
    ai: ['AI-generation metadata found', 'This file declares that it was made or edited with generative AI.'],
    possible: ['Possible AI involvement', 'Some metadata mentions AI tools, but not conclusively.'],
    weak: ['No AI metadata — weak hints only', 'Nothing declares AI use. A few characteristics are common in generated images, but also in many real ones.'],
    none: ['No AI-generation metadata', 'Nothing in the metadata declares AI use. That is not proof the image is camera-made.'],
  }[data.verdict];
  return (
    <div className={`verdict v-${data.verdict}`}>
      <Icon name="robot" size={28} />
      <div><strong>{v[0]}</strong><p>{v[1]}</p></div>
    </div>
  );
}

export function LinksBlock({ links }) {
  return <p className="row-links block-links">{links.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}<Icon name="external" size={12} /></a>)}</p>;
}

// ---------- Forensics ----------
function Histogram({ h }) {
  const W = 512, H = 140;
  const max = Math.max(...h.l.slice(1, 255), ...h.r.slice(1, 255), ...h.g.slice(1, 255), ...h.b.slice(1, 255), 1);
  const path = (arr) => {
    let d = `M0 ${H}`;
    for (let i = 0; i < 256; i++) d += ` L${(i / 255) * W} ${H - Math.min(1, arr[i] / max) * H}`;
    return `${d} L${W} ${H} Z`;
  };
  return (
    <figure className="hist">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="RGB and luminance histogram">
        <path d={path(h.r)} className="h-r" />
        <path d={path(h.g)} className="h-g" />
        <path d={path(h.b)} className="h-b" />
        <path d={path(h.l)} className="h-l" />
      </svg>
      <figcaption><span className="k-r">Red</span><span className="k-g">Green</span><span className="k-b">Blue</span><span className="k-l">Luminance</span><span className="hist-ends">0 — 255</span></figcaption>
    </figure>
  );
}

function Compare({ base, overlay, label }) {
  const [pos, setPos] = useState(50);
  return (
    <div className="compare">
      <div className="compare-stage">
        <img src={base} alt="Original" />
        <img src={overlay} alt={label} className="compare-top" style={{ clipPath: `inset(0 0 0 ${pos}%)` }} />
        <span className="compare-line" style={{ left: `${pos}%` }} aria-hidden />
      </div>
      <label className="compare-range">
        <span>Original</span>
        <input type="range" min="0" max="100" value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label={`Slide between original and ${label}`} />
        <span>{label}</span>
      </label>
    </div>
  );
}

export function ForensicsBlock({ F, error, imageUrl }) {
  const [mode, setMode] = useState('ela');
  if (F === undefined && !error) return <p className="sec-empty pulse">Analyzing pixels…</p>;
  if (!F) return <p className="sec-empty">{error || 'Pixel analysis unavailable.'}</p>;
  const maps = { ela: [F.ela?.url, 'Error level analysis'], noise: [F.residUrl, 'Noise residual'], edges: [F.edgeUrl, 'Edge map'] };
  const help = {
    ela: 'Re-saves the image at 90% JPEG quality and amplifies the difference. Uniform texture = consistent history. Areas much brighter than similar surroundings may have been pasted or retouched.',
    noise: 'Fine-grain noise left after removing detail. Real camera photos show even sensor noise; smooth patches inside noisy areas suggest cloning, blurring or synthesis.',
    edges: 'Sobel gradient magnitude. Useful for spotting halos, mismatched sharpness and hard cut-out borders.',
  };
  const base = imageUrl;
  return (
    <div className="forensics">
      {F.fromPreview && <p className="hint">Analyzed using the {F.fromPreview.toLowerCase()} because the main image can't be decoded by this browser.</p>}
      <div className="seg" role="tablist" aria-label="Forensic view">
        {Object.entries(maps).map(([k, [, l]]) => (
          <button key={k} role="tab" type="button" aria-selected={mode === k} className={mode === k ? 'is-on' : ''} onClick={() => setMode(k)} disabled={!maps[k][0]}>{l}</button>
        ))}
      </div>
      {maps[mode][0] && (F.fromPreview ? <img className="fmap" src={maps[mode][0]} alt={maps[mode][1]} /> : <Compare base={base} overlay={maps[mode][0]} label={maps[mode][1]} />)}
      <p className="fhelp">{help[mode]}</p>
      <Histogram h={F.histogram} />
      <div className="palette">
        <h3>Dominant colors</h3>
        <ul>
          {F.palette.map((p) => (
            <li key={p.hex}>
              <button type="button" onClick={() => copyText(p.hex)} title={`Copy ${p.hex}`}>
                <span className="sw" style={{ background: p.hex }} />
                <span className="mono">{p.hex}</span>
                <span className="pct">{p.pct.toFixed(1)}%</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
