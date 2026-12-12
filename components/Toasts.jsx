'use client';

import { useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import Icon from './Icon';

function Toast({ t }) {
  const ref = useRef(null);
  useGSAP(() => {
    gsap.from(ref.current, { y: 24, opacity: 0, scale: 0.96, duration: 0.35, ease: 'back.out(1.6)' });
  }, []);
  return (
    <div ref={ref} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
      <Icon name={t.kind === 'error' ? 'x' : t.kind === 'info' ? 'history' : 'check'} size={16} />
      <span>{t.message}</span>
    </div>
  );
}

export default function Toasts({ toasts }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => <Toast key={t.id} t={t} />)}
    </div>
  );
}
