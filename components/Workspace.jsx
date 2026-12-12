'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import Icon from './Icon';
import Logo from './Logo';
import AppsMenu from './AppsMenu';
import ThemeToggle from './ThemeToggle';
import Section from './Section';
import { ACCEPT, useDropTarget } from './Hero';
import { fmtBytes } from '@/lib/bytes';

gsap.registerPlugin(useGSAP);

function usePreviewUrl(state) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [state?.url]);
  const fallback = useMemo(() => {
    const p = state?.report.previews.filter((x) => x.mime === 'image/jpeg' && x.bytes).sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0];
    return p ? { url: URL.createObjectURL(new Blob([p.bytes], { type: 'image/jpeg' })), label: p.label } : null;
  }, [state]);
  useEffect(() => () => fallback && URL.revokeObjectURL(fallback.url), [fallback]);
  if (!failed) return { url: state?.url, onError: () => setFailed(true), note: null };
  if (fallback) return { url: fallback.url, onError: undefined, note: `Your browser can't display ${state.report.format.name} directly — showing ${fallback.label.toLowerCase()}.` };
  return { url: null, note: `Your browser can't display ${state.report.format.name} files. All metadata is still extracted.` };
}

function ImagePanel({ active, state, onUndo, onRedo, onJump, onSave, onExport, onStrip, busy }) {
  const ref = useRef(null);
  const R = state.report;
  const prev = usePreviewUrl(state);
  const [menu, setMenu] = useState(false);
  const total = R.exif.entries.length + R.xmp.props.length + R.iptc.length + R.pngTexts.length + R.photoshop.length + (R.icc ? R.icc.tags.length : 0);

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const tl = gsap.timeline();
      tl.fromTo('.slide-scan', { yPercent: -10, opacity: 1 }, { yPercent: 1010, duration: 1.3, ease: 'power2.inOut' })
        .to('.slide-scan', { opacity: 0, duration: 0.2 })
        .fromTo('.slide-img', { filter: 'grayscale(1) brightness(1.2)' }, { filter: 'grayscale(0) brightness(1)', duration: 1.1, ease: 'power2.out' }, 0);
      const obj = { v: 0 };
      tl.to(obj, { v: total, duration: 1.2, ease: 'power2.out', onUpdate: () => { const el = ref.current?.querySelector('.count-num'); if (el) el.textContent = Math.round(obj.v).toLocaleString(); } }, 0.1);
      tl.fromTo('.meter-fill', { scaleX: 0 }, { scaleX: R.privacy.score / 100, duration: 1, ease: 'power3.out' }, 0.3);
    });
    mm.add('(prefers-reduced-motion: reduce)', () => { gsap.set('.meter-fill', { scaleX: R.privacy.score / 100 }); });
    return () => mm.revert();
  }, { scope: ref, dependencies: [active.id] });

  useEffect(() => {
    gsap.to(ref.current?.querySelector('.meter-fill'), { scaleX: R.privacy.score / 100, duration: 0.6, ease: 'power2.out' });
    const el = ref.current?.querySelector('.count-num');
    if (el && active.idx >= 0) el.textContent = total.toLocaleString();
  }, [R, total, active.idx]);

  const mk = R.exif.entries.find((e) => e.name === 'Make')?.display || '';
  const md = R.exif.entries.find((e) => e.name === 'Model')?.display || '';
  const camera = mk && md.toLowerCase().startsWith(mk.toLowerCase()) ? md : [mk, md].filter(Boolean).join(' ');
  const when = R.exif.entries.find((e) => e.name === 'DateTimeOriginal')?.display;
  const levelClass = { High: 'risk-high', Medium: 'risk-med', Low: 'risk-low', Minimal: 'risk-min' }[R.privacy.level];

  return (
    <aside className="panel slide-panel" ref={ref} aria-label="Image and actions">
      <figure className="slide">
        <div className="slide-frame">
          {prev.url ? <img className="slide-img" src={prev.url} alt={`Preview of ${active.meta.name}`} onError={prev.onError} /> : <div className="slide-empty"><Icon name="image" size={40} /></div>}
          <span className="slide-scan" aria-hidden />
        </div>
        <figcaption className="slide-cap">
          <span className="slide-name" title={active.meta.name}>{active.meta.name}</span>
          <span className="slide-meta">{R.format.name}{R.dims ? ` · ${R.dims.width}×${R.dims.height}` : ''} · {fmtBytes(R.size)}</span>
          {prev.note && <span className="slide-note">{prev.note}</span>}
        </figcaption>
      </figure>

      <dl className="facts">
        <div><dt>Fields found</dt><dd className="count"><span className="count-num">{total.toLocaleString()}</span></dd></div>
        <div><dt>Camera</dt><dd>{camera || '—'}</dd></div>
        <div><dt>Captured</dt><dd>{when || '—'}</dd></div>
        <div><dt>Location</dt><dd>{R.gps.lat != null ? `${R.gps.lat.toFixed(4)}, ${R.gps.lon.toFixed(4)}` : 'None'}</dd></div>
      </dl>

      <div className={`meter ${levelClass}`}>
        <div className="meter-head"><span>Privacy exposure</span><strong>{R.privacy.level}</strong></div>
        <div className="meter-track"><span className="meter-fill" style={{ transform: `scaleX(${R.privacy.score / 100})` }} /></div>
        {R.privacy.items.length > 0 && <p className="meter-why">{R.privacy.items.map((i) => i.label).join(', ')}</p>}
      </div>

      <div className="actions">
        <div className="btn-row">
          <button type="button" className="btn" onClick={onUndo} disabled={active.idx === 0 || busy} title="Undo (Ctrl/⌘ Z)"><Icon name="undo" />Undo</button>
          <button type="button" className="btn" onClick={onRedo} disabled={active.idx >= active.history.length - 1 || busy} title="Redo (Ctrl/⌘ Shift Z)"><Icon name="redo" />Redo</button>
        </div>
        {R.editable.strip && <button type="button" className="btn btn-wide act-strip" onClick={onStrip} disabled={busy}><Icon name="eraser" />Remove all metadata</button>}
        <button type="button" className="btn btn-primary btn-wide act-save" onClick={onSave} disabled={busy} title="Save (Ctrl/⌘ S)">
          <Icon name="save" />{active.idx > 0 ? `Save edited image (${active.idx})` : 'Save image'}
        </button>
        <div className="menu-wrap">
          <button type="button" className="btn btn-wide" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><Icon name="file" />Export report</button>
          {menu && (
            <div className="menu" role="menu">
              {[['json', 'JSON — full structured data'], ['csv', 'CSV — open in Excel/Sheets'], ['txt', 'Text — readable report']].map(([k, l]) => (
                <button key={k} role="menuitem" type="button" onClick={() => { setMenu(false); onExport(k); }}>{l}</button>
              ))}
            </div>
          )}
        </div>
        {!R.editable.exif && <p className="hint">Editing works on JPEG, PNG and WebP. This {R.format.name} file is read-only here.</p>}
      </div>

      {active.history.length > 1 && (
        <div className="history">
          <h3>Changes</h3>
          <ol>
            {active.history.map((h, i) => (
              <li key={h.at + i}>
                <button type="button" className={i === active.idx ? 'is-current' : i > active.idx ? 'is-undone' : ''} onClick={() => onJump(i)}>
                  <span className="h-i">{i}</span>
                  <span className="h-l">{h.label}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  );
}

function SectionNav({ sections, activeSection, counts }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current?.querySelector(`[data-nav="${activeSection}"]`);
    if (el && ref.current) {
      const ind = ref.current.querySelector('.nav-ind');
      if (ind) gsap.to(ind, { y: el.offsetTop, height: el.offsetHeight, duration: 0.35, ease: 'power3.out' });
      // keep active chip visible on horizontal (mobile) nav
      const list = ref.current.querySelector('.nav-list');
      if (list && list.scrollWidth > list.clientWidth) list.scrollTo({ left: el.offsetLeft - 16, behavior: 'smooth' });
    }
  }, [activeSection]);
  return (
    <nav className="secnav" ref={ref} aria-label="Metadata sections">
      <div className="nav-list">
        <span className="nav-ind" aria-hidden />
        {sections.map((s) => (
          <a key={s.id} href={`#sec-${s.id}`} data-nav={s.id} className={`nav-item ${activeSection === s.id ? 'is-active' : ''} ${!counts[s.id] && s.id !== 'overview' ? 'is-empty' : ''}`}
            onClick={(e) => { e.preventDefault(); document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <Icon name={s.icon} size={16} />
            <span className="nav-t">{s.title}</span>
            {s.id !== 'overview' && <span className="nav-c">{counts[s.id] || 0}</span>}
          </a>
        ))}
      </div>
    </nav>
  );
}

export default function Workspace(props) {
  const { files, active, state, sections, busy, onFiles, onSelect, onRemove, onUndo, onRedo, onJump, onSave, onExport, onAct, theme, setTheme, onHome } = props;
  const [query, setQuery] = useState('');
  const [hideMissing, setHideMissing] = useState(false);
  const [activeSection, setActiveSection] = useState('overview');
  const mainRef = useRef(null);
  const input = useRef(null);
  const { over, handlers } = useDropTarget(onFiles);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => sections.map((s) => {
    let rows = s.rows;
    if (hideMissing) rows = rows.filter((r) => !r.missing);
    if (q) rows = rows.filter((r) => !r.header && `${r.label} ${r.value ?? ''} ${r.sub ?? ''}`.toLowerCase().includes(q));
    return { ...s, rows };
  }).filter((s) => !q || s.rows.length || s.title.toLowerCase().includes(q)), [sections, q, hideMissing]);

  const counts = useMemo(() => Object.fromEntries(sections.map((s) => [s.id, s.count ?? s.rows.filter((r) => !r.missing && !r.header).length])), [sections]);
  const matchCount = q ? filtered.reduce((n, s) => n + s.rows.length, 0) : 0;

  // active section tracking
  useEffect(() => {
    const els = Array.from(document.querySelectorAll('.section[id^="sec-"]'));
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActiveSection(vis[0].target.id.slice(4));
    }, { rootMargin: '-120px 0px -60% 0px', threshold: 0 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [filtered]);

  // one orchestrated reveal per newly opened file
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.from('.section', { opacity: 0, y: 18, duration: 0.5, stagger: { each: 0.04, amount: 0.6 }, ease: 'power2.out', clearProps: 'opacity,transform' });
    });
    return () => mm.revert();
  }, { scope: mainRef, dependencies: [active.id] });

  // flash the changed field after an edit
  useEffect(() => {
    if (!active.flash) return;
    const t = setTimeout(() => {
      const els = mainRef.current?.querySelectorAll(`[data-field="${CSS.escape(active.flash)}"]`);
      els?.forEach((el) => gsap.fromTo(el, { backgroundColor: 'var(--amber-soft)' }, { backgroundColor: 'rgba(0,0,0,0)', duration: 1.6, ease: 'power2.out', clearProps: 'backgroundColor' }));
    }, 60);
    return () => clearTimeout(t);
  }, [active.flash, active.idx]);

  return (
    <div className={`workspace ${over ? 'is-over' : ''}`} {...handlers}>
      <header className="topbar">
        <button type="button" className="brand" onClick={onHome} aria-label="MetaLens home"><Logo /><span className="brand-t">MetaLens</span></button>
        <div className="tabs" role="tablist" aria-label="Open images">
          {files.map((f) => (
            <div key={f.id} className={`tab ${f.id === active.id ? 'is-active' : ''}`} role="presentation">
              <button type="button" role="tab" aria-selected={f.id === active.id} onClick={() => onSelect(f.id)} title={f.meta.name}>
                <span className="tab-name">{f.meta.name}</span>
                {f.idx > 0 && <span className="tab-dirty" title="Has unsaved edits" />}
              </button>
              <button type="button" className="tab-x" onClick={() => onRemove(f.id)} aria-label={`Close ${f.meta.name}`}><Icon name="x" size={14} /></button>
            </div>
          ))}
          <button type="button" className="tab-add" onClick={() => input.current?.click()} aria-label="Open more images"><Icon name="plus" size={16} /></button>
          <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </div>
        <AppsMenu compact />
        <ThemeToggle theme={theme} setTheme={setTheme} />
      </header>

      <div className="layout">
        <ImagePanel active={active} state={state} onUndo={onUndo} onRedo={onRedo} onJump={onJump} onSave={onSave} onExport={onExport} onStrip={() => onAct({ type: 'strip' })} busy={busy} />
        <SectionNav sections={filtered} activeSection={activeSection} counts={counts} />
        <main className="content" ref={mainRef}>
          <div className="filterbar">
            <label className="search">
              <Icon name="search" size={16} />
              <input id="field-search" type="search" placeholder="Search all fields…  ( / )" value={query} onChange={(e) => setQuery(e.target.value)} />
              {q && <span className="search-count">{matchCount} match{matchCount === 1 ? '' : 'es'}</span>}
            </label>
            <label className="switch">
              <input type="checkbox" checked={hideMissing} onChange={(e) => setHideMissing(e.target.checked)} />
              <span className="switch-ui" aria-hidden />
              <span>Hide missing fields</span>
            </label>
          </div>
          {filtered.map((s) => (
            <Section key={s.id} section={s} report={state.report} forensics={active.forensics} forensicsError={active.forensicsError} imageUrl={state.url} onAct={onAct} query={q} />
          ))}
          {!filtered.length && <p className="no-results">No field matches “{query}”. Try a tag name like <em>Model</em> or a value like <em>2024</em>.</p>}
          <footer className="foot">Everything is processed locally in your browser. Saving writes metadata changes losslessly — pixels are never re-encoded.</footer>
        </main>
      </div>

      <nav className="mobilebar" aria-label="Quick actions">
        <button type="button" onClick={onUndo} disabled={active.idx === 0 || busy}><Icon name="undo" /><span>Undo</span></button>
        <button type="button" onClick={onRedo} disabled={active.idx >= active.history.length - 1 || busy}><Icon name="redo" /><span>Redo</span></button>
        {state.report.editable.strip && <button type="button" onClick={() => onAct({ type: 'strip' })} disabled={busy}><Icon name="eraser" /><span>Strip</span></button>}
        <button type="button" className="mb-primary" onClick={onSave} disabled={busy}><Icon name="save" /><span>Save{active.idx > 0 ? ` (${active.idx})` : ''}</span></button>
      </nav>
      {busy && <div className="busy" aria-live="polite"><span className="busy-bar" /></div>}
    </div>
  );
}
