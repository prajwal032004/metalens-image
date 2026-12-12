'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import Icon from './Icon';
import { TYPE_NAMES, ENUMS, findTag } from '@/lib/tags';

function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const prevFocus = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    prevFocus.current = document.activeElement;
    const el = ref.current;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce) {
      gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.2 });
      gsap.fromTo(el.querySelector('.modal'), { y: 30, scale: 0.97, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.4, ease: 'expo.out' });
    }
    const first = el.querySelector('input, textarea, select, button.btn-primary');
    first?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab') {
        const f = Array.from(el.querySelectorAll('button, input, textarea, select, a[href]')).filter((x) => !x.disabled);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus.current?.focus?.();
    };
  }, []);
  return (
    <div className="scrim" ref={ref} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header className="modal-head">
          <h2 id="modal-title">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

const HINTS = {
  2: 'Text',
  3: 'Whole number (0–65535). Separate several with commas.',
  4: 'Whole number. Separate several with commas.',
  5: 'Number or fraction, e.g. 1/250, 2.8 or 50',
  10: 'Signed number or fraction, e.g. -1/3 or 0.7',
  1: 'Byte values 0–255, comma separated',
  7: 'Text',
};

function exifHint(spec) {
  if (/^GPS(Dest)?(Latitude|Longitude)$/.test(spec.name)) return 'Decimal degrees, e.g. 28.6139 (direction is set by the …Ref field), or "28 36 50"';
  if (spec.name === 'GPSTimeStamp') return 'UTC time as HH:MM:SS';
  if (spec.name === 'GPSDateStamp') return 'YYYY:MM:DD';
  if (/DateTime/.test(spec.name)) return 'YYYY:MM:DD HH:MM:SS (EXIF format)';
  if (/^OffsetTime/.test(spec.name)) return 'UTC offset like +05:30 or -08:00';
  if (/^SubSecTime/.test(spec.name)) return 'Digits only, e.g. 123';
  if (/Ref$/.test(spec.name)) return 'Single letter reference, e.g. N/S, E/W, T/M, K/M/N';
  if (spec.name.startsWith('XP') || ['UserComment', 'GPSProcessingMethod', 'GPSAreaInformation'].includes(spec.name)) return 'Text (Unicode supported)';
  return HINTS[spec.type] || '';
}

function toLocalInput(exifDate) {
  const m = String(exifDate || '').match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : '';
}

function EditDialog({ spec, row, api }) {
  const [value, setValue] = useState(spec.current ?? '');
  const [keyword, setKeyword] = useState(spec.keyword ?? '');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const isEnum = spec.kind === 'exif' && row?.enumOptions;
  const enumOpts = isEnum ? row.enumOptions : spec.kind === 'exif' && spec.adding && ENUMS[spec.name] && spec.type !== 2 ? ENUMS[spec.name] : null;
  const isDate = spec.kind === 'exif' && spec.type === 2 && /DateTime/.test(spec.name) && !/Offset|SubSec/.test(spec.name);
  const multiline = spec.kind !== 'exif' || /Comment|Description|Copyright|XP|UserComment|ImageDescription/.test(spec.name);
  const curEnumKey = enumOpts ? Object.keys(enumOpts).find((k) => enumOpts[k] === row?.value || k === String(spec.current)) ?? Object.keys(enumOpts)[0] : null;
  useEffect(() => { if (enumOpts && (spec.current === '' || isEnum)) setValue(curEnumKey); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const title = spec.kind === 'exif' ? `${spec.adding ? 'Add' : 'Edit'} ${spec.name}` : spec.kind === 'pngtext' ? (spec.adding ? 'Add PNG text chunk' : `Edit text "${spec.keyword}"`) : 'JPEG comment';
  const submit = async (e) => {
    e?.preventDefault();
    setErr('');
    if (spec.kind === 'pngtext' && !keyword.trim()) return setErr('Enter a keyword, e.g. Title, Author, Description.');
    setSaving(true);
    const ok = await api.submitEdit(spec, value, { keyword: keyword.trim() });
    setSaving(false);
    if (ok) api.close();
    else setErr('The change was not applied — check the value format.');
  };
  return (
    <Modal title={title} onClose={api.close} footer={(
      <>
        <button type="button" className="btn" onClick={api.close}>Cancel</button>
        <button type="submit" form="edit-form" className="btn btn-primary" disabled={saving}><Icon name="check" />{saving ? 'Applying…' : spec.adding ? 'Add field' : 'Apply change'}</button>
      </>
    )}>
      <form id="edit-form" onSubmit={submit} className="form">
        {spec.kind === 'exif' && (
          <p className="form-meta">{spec.group} · tag 0x{spec.tag.toString(16).padStart(4, '0')} · {TYPE_NAMES[spec.type] || spec.type}{row?.desc ? ` — ${row.desc}` : ''}</p>
        )}
        {spec.kind === 'pngtext' && (
          <label className="field">
            <span>Keyword</span>
            <input value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={79} placeholder="Title, Author, Description, Copyright…" list="png-keywords" />
            <datalist id="png-keywords">{['Title', 'Author', 'Description', 'Copyright', 'Creation Time', 'Software', 'Disclaimer', 'Warning', 'Source', 'Comment'].map((k) => <option key={k} value={k} />)}</datalist>
          </label>
        )}
        <label className="field">
          <span>Value</span>
          {enumOpts ? (
            <select value={value} onChange={(e) => setValue(e.target.value)}>
              {Object.entries(enumOpts).map(([k, l]) => <option key={k} value={k}>{l} ({k})</option>)}
            </select>
          ) : multiline ? (
            <textarea rows={5} value={value} onChange={(e) => setValue(e.target.value)} />
          ) : (
            <input value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} autoComplete="off" />
          )}
          {spec.kind === 'exif' && !enumOpts && <small>{exifHint(spec)}</small>}
        </label>
        {isDate && (
          <label className="field">
            <span>Pick date & time</span>
            <input type="datetime-local" step="1" value={toLocalInput(value)} onChange={(e) => {
              const v = e.target.value;
              if (v) setValue(`${v.slice(0, 4)}:${v.slice(5, 7)}:${v.slice(8, 10)} ${v.slice(11, 19).padEnd(8, ':00').slice(0, 8)}`);
            }} />
          </label>
        )}
        {spec.kind === 'comment' && <small className="muted">Leave empty and apply to remove the comment.</small>}
        {err && <p className="form-err" role="alert">{err}</p>}
      </form>
    </Modal>
  );
}

const ADDABLE = [
  ['Image', ['ImageDescription', 'Make', 'Model', 'Software', 'Artist', 'Copyright', 'DateTime', 'Orientation', 'HostComputer', 'XPTitle', 'XPComment', 'XPAuthor', 'XPKeywords', 'XPSubject', 'Rating']],
  ['Photo', ['DateTimeOriginal', 'DateTimeDigitized', 'OffsetTime', 'OffsetTimeOriginal', 'OffsetTimeDigitized', 'SubSecTimeOriginal', 'UserComment', 'ExposureTime', 'FNumber', 'ISOSpeedRatings', 'FocalLength', 'FocalLengthIn35mmFilm', 'ExposureProgram', 'MeteringMode', 'Flash', 'WhiteBalance', 'ExposureBiasValue', 'ColorSpace', 'SceneCaptureType', 'ImageUniqueID']],
  ['Owner, serials & lens', ['CameraOwnerName', 'BodySerialNumber', 'LensMake', 'LensModel', 'LensSerialNumber', 'LensSpecification']],
  ['GPS', ['GPSDateStamp', 'GPSTimeStamp', 'GPSImgDirection', 'GPSImgDirectionRef', 'GPSSpeed', 'GPSSpeedRef', 'GPSTrack', 'GPSTrackRef', 'GPSMapDatum', 'GPSProcessingMethod', 'GPSAreaInformation', 'GPSHPositioningError']],
];

function AddFieldDialog({ api }) {
  const [name, setName] = useState('Artist');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const info = findTag(name);
  const enumOpts = info && info.type !== 2 ? ENUMS[name] : null;
  useEffect(() => { setValue(enumOpts ? Object.keys(enumOpts)[0] : ''); }, [name]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const ok = await api.addField(name, value);
    setSaving(false);
    if (ok) api.close();
  };
  return (
    <Modal title="Add EXIF field" onClose={api.close} footer={(
      <>
        <button type="button" className="btn" onClick={api.close}>Cancel</button>
        <button type="submit" form="add-form" className="btn btn-primary" disabled={saving}><Icon name="plus" />Add field</button>
      </>
    )}>
      <form id="add-form" className="form" onSubmit={submit}>
        <label className="field">
          <span>Field</span>
          <select value={name} onChange={(e) => setName(e.target.value)}>
            {ADDABLE.map(([g, list]) => <optgroup key={g} label={g}>{list.map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>)}
          </select>
          {info?.desc && <small>{info.desc}</small>}
        </label>
        <label className="field">
          <span>Value</span>
          {enumOpts ? (
            <select value={value} onChange={(e) => setValue(e.target.value)}>{Object.entries(enumOpts).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          ) : (
            <input value={value} onChange={(e) => setValue(e.target.value)} required />
          )}
          {info && !enumOpts && <small>{exifHint({ ...info, name })}</small>}
        </label>
        <p className="muted">To set coordinates use <strong>Add location</strong> in the GPS section.</p>
      </form>
    </Modal>
  );
}

function GpsDialog({ gps, api }) {
  const [lat, setLat] = useState(gps?.lat != null ? gps.lat.toFixed(6) : '');
  const [lon, setLon] = useState(gps?.lon != null ? gps.lon.toFixed(6) : '');
  const [alt, setAlt] = useState(gps?.alt != null ? String(gps.alt) : '');
  const [paste, setPaste] = useState('');
  const [err, setErr] = useState('');
  const [locating, setLocating] = useState(false);
  const fromPaste = (s) => {
    setPaste(s);
    const m = s.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/) || s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (m) { setLat(m[1]); setLon(m[2]); }
  };
  const useMine = () => {
    if (!navigator.geolocation) return setErr('Geolocation is not available in this browser.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLat(p.coords.latitude.toFixed(6)); setLon(p.coords.longitude.toFixed(6)); if (p.coords.altitude != null) setAlt(p.coords.altitude.toFixed(1)); setLocating(false); },
      (e) => { setErr(`Could not get your location: ${e.message}`); setLocating(false); },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };
  const submit = async (e) => {
    e.preventDefault();
    const la = Number(lat), lo = Number(lon);
    if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return setErr('Latitude must be between −90 and 90, longitude between −180 and 180.');
    const ok = await api.setGps({ lat: la, lon: lo, alt: alt === '' ? null : Number(alt) });
    if (ok) api.close();
  };
  return (
    <Modal title={gps?.lat != null ? 'Change location' : 'Add location'} onClose={api.close} footer={(
      <>
        <button type="button" className="btn" onClick={api.close}>Cancel</button>
        <button type="submit" form="gps-form" className="btn btn-primary"><Icon name="pin" />Write location</button>
      </>
    )}>
      <form id="gps-form" className="form" onSubmit={submit}>
        <label className="field">
          <span>Paste coordinates or a Google Maps link</span>
          <input value={paste} onChange={(e) => fromPaste(e.target.value)} placeholder="28.6139, 77.2090" />
        </label>
        <div className="field-row">
          <label className="field"><span>Latitude</span><input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} required /></label>
          <label className="field"><span>Longitude</span><input inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} required /></label>
          <label className="field"><span>Altitude (m)</span><input inputMode="decimal" value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="optional" /></label>
        </div>
        <button type="button" className="btn btn-sm" onClick={useMine} disabled={locating}><Icon name="locate" size={15} />{locating ? 'Locating…' : 'Use my current location'}</button>
        {err && <p className="form-err" role="alert">{err}</p>}
      </form>
    </Modal>
  );
}

function StripDialog({ api, report }) {
  const [keepIcc, setKeepIcc] = useState(true);
  const [keepOrientation, setKeepOrientation] = useState(true);
  const submit = async () => {
    const ok = await api.strip({ keepIcc, keepOrientation });
    if (ok) api.close();
  };
  return (
    <Modal title="Remove all metadata" onClose={api.close} footer={(
      <>
        <button type="button" className="btn" onClick={api.close}>Cancel</button>
        <button type="button" className="btn btn-danger-solid" onClick={submit}><Icon name="eraser" />Remove metadata</button>
      </>
    )}>
      <div className="form">
        <p>Removes EXIF, GPS, XMP, IPTC, Photoshop data, comments, C2PA, embedded thumbnails and anything appended after the image. Pixels are copied untouched, so there is no quality loss.</p>
        <label className="check"><input type="checkbox" checked={keepIcc} onChange={(e) => setKeepIcc(e.target.checked)} /><span>Keep the color profile{report?.icc ? ` (${report.icc.description || 'ICC'})` : ''} so colors stay accurate</span></label>
        <label className="check"><input type="checkbox" checked={keepOrientation} onChange={(e) => setKeepOrientation(e.target.checked)} /><span>Keep the orientation flag so the photo isn't shown sideways</span></label>
        <p className="muted">You can undo this, and nothing is saved until you click Save image.</p>
      </div>
    </Modal>
  );
}

function ConfirmDialog({ d, api }) {
  return (
    <Modal title={d.title} onClose={api.close} footer={(
      <>
        <button type="button" className="btn" onClick={api.close}>Cancel</button>
        <button type="button" className={`btn ${d.danger ? 'btn-danger-solid' : 'btn-primary'}`} onClick={async () => { api.close(); await d.onConfirm(); }}>{d.confirm}</button>
      </>
    )}>
      <p>{d.body}</p>
    </Modal>
  );
}

export function DialogHost({ dialog, api, report }) {
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'edit': return <EditDialog spec={dialog.spec} row={dialog.row} api={api} />;
    case 'addField': return <AddFieldDialog api={api} />;
    case 'gps': return <GpsDialog gps={dialog.gps} api={api} />;
    case 'strip': return <StripDialog api={api} report={report} />;
    case 'confirm': return <ConfirmDialog d={dialog} api={api} />;
    default: return null;
  }
}
