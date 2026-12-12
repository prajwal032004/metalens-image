'use client';

import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { APPS } from '@/lib/apps';

export function AppLinks({ onPick }) {
  return (
    <ul className="app-links">
      {APPS.map((a) => (
        <li key={a.name}>
          <a href={a.url} target="_blank" rel="noopener" onClick={onPick}>
            <img src={a.icon} alt="" width="36" height="36" />
            <span><strong>{a.name}</strong><small>{a.tag}</small></span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Closes a popover on Escape (returning focus to its button) or on a press outside it. */
export function useDismiss(open, close) {
  const ref = useRef(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) closeRef.current(); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      ref.current?.querySelector('[aria-expanded="true"]')?.focus();
      closeRef.current();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return ref;
}

export default function AppsMenu({ compact = false }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="apps-menu" ref={ref}>
      <button
        type="button"
        className={compact ? 'icon-btn' : 'nav-link'}
        aria-expanded={open}
        aria-controls="apps-pop"
        aria-label={compact ? 'More tools' : undefined}
        title={compact ? 'More tools' : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {compact ? <Icon name="blocks" /> : <>More tools<Icon name="chevron" size={15} className="caret" /></>}
      </button>
      {open && (
        <div className="apps-pop" id="apps-pop">
          <AppLinks onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
