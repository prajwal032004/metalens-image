'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeImage } from '@/lib/analyze';
import { buildSections, exportReport, exportCsv, exportText } from '@/lib/sections';
import * as Edit from '@/lib/edit';
import Hero from './Hero';
import Workspace from './Workspace';
import Toasts from './Toasts';
import { DialogHost } from './Dialogs';

let uid = 0;

function download(data, name, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function App() {
  const [files, setFiles] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [theme, setTheme] = useState(null);
  const [busy, setBusy] = useState(false);
  const filesRef = useRef(files);
  filesRef.current = files;

  // ---- theme ----
  useEffect(() => {
    let t = null;
    try { t = localStorage.getItem('metalens-theme'); } catch { /* storage unavailable */ }
    if (!t) t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    setTheme(t);
  }, []);
  useEffect(() => {
    if (!theme) return;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('metalens-theme', theme); } catch { /* */ }
  }, [theme]);

  const toast = useCallback((message, kind = 'ok') => {
    const id = ++uid;
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
  }, []);

  const update = useCallback((id, fn) => setFiles((fs) => fs.map((f) => (f.id === id ? { ...f, ...fn(f) } : f))), []);

  // ---- analysis ----
  const runAnalysis = useCallback(async (bytes, meta) => {
    const report = await analyzeImage(bytes, { ...meta, size: bytes.length });
    const url = URL.createObjectURL(new Blob([bytes], { type: report.format.mime }));
    return { report, url };
  }, []);

  const startForensics = useCallback(async (id, bytes, mime, fallbackPreview) => {
    try {
      const { runForensics } = await import('@/lib/forensics');
      let blob = new Blob([bytes], { type: mime });
      let F;
      try {
        F = await runForensics(blob);
      } catch (e) {
        if (!fallbackPreview) throw e;
        blob = new Blob([fallbackPreview.bytes], { type: 'image/jpeg' });
        F = await runForensics(blob);
        F.fromPreview = fallbackPreview.label;
      }
      update(id, () => ({ forensics: F, forensicsError: null }));
    } catch (e) {
      update(id, () => ({ forensics: null, forensicsError: `Your browser cannot decode this format for pixel analysis (${e.message}).` }));
    }
  }, [update]);

  const addFiles = useCallback(async (list) => {
    const arr = Array.from(list || []).filter((f) => f && f.size > 0);
    if (!arr.length) return;
    setBusy(true);
    let firstId = null;
    for (const file of arr) {
      const id = `f${++uid}`;
      firstId = firstId || id;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const meta = { name: file.name || 'pasted-image.png', type: file.type, lastModified: file.lastModified, webkitRelativePath: file.webkitRelativePath };
        const { report, url } = await runAnalysis(bytes, meta);
        const entry = { id, meta, history: [{ bytes, label: 'Original', report, url, at: Date.now() }], idx: 0, forensics: undefined, flash: null };
        setFiles((fs) => [...fs, entry]);
        const prev = report.previews.filter((p) => p.mime === 'image/jpeg').sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0];
        startForensics(id, bytes, report.format.mime, prev);
      } catch (e) {
        toast(`Could not read ${file.name}: ${e.message}`, 'error');
      }
    }
    setActiveId((cur) => cur || firstId);
    if (arr.length === 1) setActiveId(firstId);
    setBusy(false);
  }, [runAnalysis, startForensics, toast]);

  // paste support
  useEffect(() => {
    const onPaste = (e) => {
      const items = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/') || /\.(heic|heif|dng|cr2|cr3|nef|arw|raf|orf|rw2|tif|tiff)$/i.test(f.name));
      if (items.length) {
        e.preventDefault();
        addFiles(items);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  const active = files.find((f) => f.id === activeId) || null;
  const state = active ? active.history[active.idx] : null;
  const sections = useMemo(() => (state ? buildSections(state.report, active.forensics) : []), [state, active?.forensics]);

  // ---- edits ----
  const applyEdit = useCallback(async (label, fn, flashKey) => {
    const f = filesRef.current.find((x) => x.id === activeId);
    if (!f) return false;
    const cur = f.history[f.idx];
    setBusy(true);
    try {
      const out = await fn(cur.bytes);
      const { report, url } = await runAnalysis(out, f.meta);
      update(f.id, (old) => {
        const kept = old.history.slice(0, old.idx + 1);
        // revoke URLs of discarded redo states
        old.history.slice(old.idx + 1).forEach((h) => URL.revokeObjectURL(h.url));
        return { history: [...kept, { bytes: out, label, report, url, at: Date.now() }], idx: kept.length, flash: flashKey || label };
      });
      toast(label);
      return true;
    } catch (e) {
      toast(e.message || String(e), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }, [activeId, runAnalysis, update, toast]);

  const undo = useCallback(() => {
    const f = filesRef.current.find((x) => x.id === activeId);
    if (!f || f.idx === 0) return;
    update(f.id, (o) => ({ idx: o.idx - 1, flash: null }));
    toast(`Undid: ${f.history[f.idx].label}`, 'info');
  }, [activeId, update, toast]);

  const redo = useCallback(() => {
    const f = filesRef.current.find((x) => x.id === activeId);
    if (!f || f.idx >= f.history.length - 1) return;
    update(f.id, (o) => ({ idx: o.idx + 1, flash: null }));
    toast(`Redid: ${f.history[f.idx + 1].label}`, 'info');
  }, [activeId, update, toast]);

  const jumpTo = useCallback((i) => {
    if (!active) return;
    update(active.id, () => ({ idx: i, flash: null }));
  }, [active, update]);

  const fileName = useCallback((suffix = '') => {
    if (!active) return 'image';
    const name = active.meta.name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : `.${state.report.format.ext || 'bin'}`;
    return { base: base + suffix, ext };
  }, [active, state]);

  const save = useCallback(() => {
    if (!active) return;
    const { base, ext } = fileName(active.idx > 0 ? '-edited' : '');
    download(state.bytes, base + ext, state.report.format.mime);
    toast(`Saved ${base}${ext} with ${active.idx} change${active.idx === 1 ? '' : 's'}`);
  }, [active, state, fileName, toast]);

  const exportAs = useCallback((kind) => {
    if (!active) return;
    const { base } = fileName('-metadata');
    if (kind === 'json') download(JSON.stringify(exportReport(state.report, active.forensics), null, 2), `${base}.json`, 'application/json');
    if (kind === 'csv') download(exportCsv(state.report, active.forensics), `${base}.csv`, 'text/csv');
    if (kind === 'txt') download(exportText(state.report, active.forensics), `${base}.txt`, 'text/plain');
    toast(`Exported ${base}.${kind}`);
  }, [active, state, fileName, toast]);

  const removeFile = useCallback((id) => {
    setFiles((fs) => {
      const f = fs.find((x) => x.id === id);
      f?.history.forEach((h) => URL.revokeObjectURL(h.url));
      const rest = fs.filter((x) => x.id !== id);
      if (id === activeId) setActiveId(rest[0]?.id || null);
      return rest;
    });
  }, [activeId]);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (dialog) return;
      const tag = (e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 's' && active) {
        e.preventDefault();
        save();
      } else if (e.key === '/' && !typing && active) {
        e.preventDefault();
        document.getElementById('field-search')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, save, dialog, active]);

  // ---- action dispatcher (rows + section actions) ----
  const R = state?.report;
  const act = useCallback((a) => {
    if (!R) return;
    switch (a.type) {
      case 'edit':
        setDialog({ kind: 'edit', spec: a.spec, row: a.row });
        break;
      case 'delete': {
        const d = a.spec;
        const label = `Deleted ${d.name || d.block}`;
        if (d.kind === 'exif') applyEdit(label, (b) => Edit.deleteExifTag(b, d.group, d.tag));
        else applyEdit(label, (b) => Edit.deleteBlock(b, d.block));
        break;
      }
      case 'section': {
        const s = a.action;
        if (s.id === 'addField') setDialog({ kind: 'addField' });
        else if (s.id === 'setGps') setDialog({ kind: 'gps', gps: R.gps });
        else if (s.id === 'addPngText') setDialog({ kind: 'edit', spec: { kind: 'pngtext', keyword: '', current: '', adding: true } });
        else if (s.id === 'deleteGroup') setDialog({ kind: 'confirm', title: `Remove all ${s.group} data?`, body: 'Every field in this group is deleted from the file. You can undo this.', confirm: 'Remove', danger: true, onConfirm: () => applyEdit(`Removed ${s.group}`, (b) => Edit.deleteExifGroup(b, s.group)) });
        else if (s.id === 'removeThumbnail') applyEdit('Removed EXIF thumbnail', (b) => Edit.removeThumbnail(b));
        else if (s.id === 'deleteBlock') setDialog({ kind: 'confirm', title: s.label, body: s.confirm || 'This metadata block is removed from the file without touching the pixels. You can undo this.', confirm: 'Delete', danger: true, onConfirm: () => applyEdit(s.label.replace('Delete', 'Deleted'), (b) => Edit.deleteBlock(b, s.block)) });
        break;
      }
      case 'strip':
        setDialog({ kind: 'strip' });
        break;
      default:
    }
  }, [R, applyEdit]);

  const dialogApi = {
    close: () => setDialog(null),
    submitEdit: async (spec, value, extra = {}) => {
      if (spec.kind === 'exif') return applyEdit(`${spec.adding ? 'Added' : 'Edited'} ${spec.name}`, (b) => Edit.setExifTag(b, spec.group, spec.tag, spec.type, value), spec.name);
      if (spec.kind === 'pngtext') return applyEdit(`${spec.adding ? 'Added' : 'Edited'} text "${extra.keyword}"`, (b) => Edit.setPngText(b, extra.keyword, value, spec.adding ? null : spec.offset), extra.keyword);
      if (spec.kind === 'comment') return applyEdit(value ? 'Edited JPEG comment' : 'Removed JPEG comment', (b) => Edit.setJpegComment(b, value));
      return false;
    },
    addField: (name, value) => applyEdit(`Added ${name}`, (b) => Edit.setExifByName(b, name, value), name),
    setGps: (g) => applyEdit('Updated GPS location', (b) => Edit.setGps(b, g), 'GPSLatitude'),
    strip: (opts) => applyEdit('Stripped all metadata', (b) => Edit.stripMetadata(b, opts)),
  };

  return (
    <div className="app">
      {!active ? (
        <Hero
          onFiles={addFiles}
          busy={busy}
          theme={theme}
          setTheme={setTheme}
          openCount={files.length}
          onResume={() => setActiveId(files[0].id)}
          onError={(m) => toast(m, 'error')}
        />
      ) : (
        <Workspace
          files={files}
          active={active}
          state={state}
          sections={sections}
          busy={busy}
          onFiles={addFiles}
          onSelect={setActiveId}
          onRemove={removeFile}
          onUndo={undo}
          onRedo={redo}
          onJump={jumpTo}
          onSave={save}
          onExport={exportAs}
          onAct={act}
          theme={theme}
          setTheme={setTheme}
          onHome={() => setActiveId(null)}
        />
      )}
      <DialogHost dialog={dialog} api={dialogApi} report={R} />
      <Toasts toasts={toasts} />
    </div>
  );
}
