'use client';

import { memo, useRef, useState } from 'react';
import gsap from 'gsap';
import Icon from './Icon';
import { OverviewBlock, MapBlock, ImagesBlock, CodeBlock, TableBlock, TimelineBlock, VerdictBlock, ForensicsBlock, LinksBlock } from './Blocks';

import { copyText } from './util';

function Highlight({ text, q }) {
  const s = String(text ?? '');
  if (!q) return s;
  const i = s.toLowerCase().indexOf(q);
  if (i < 0) return s;
  return (<>{s.slice(0, i)}<mark>{s.slice(i, i + q.length)}</mark>{s.slice(i + q.length)}</>);
}

const Row = memo(function Row({ row, onAct, q }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (row.header) return <li className="row-head">{row.header}</li>;
  const long = String(row.value ?? '').length > 220;
  const val = long && !open ? `${String(row.value).slice(0, 220)}…` : row.value;
  const cls = ['row', row.missing && 'is-missing', row.warn && 'is-warn', row.highlight && 'is-hl'].filter(Boolean).join(' ');
  return (
    <li className={cls} data-field={row.label}>
      <div className="row-k">
        <span className="row-label"><Highlight text={row.label} q={q} /></span>
        {row.desc && <span className="row-desc">{row.desc}</span>}
      </div>
      <div className="row-v">
        {row.links ? (
          <span className="row-links">{row.links.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}<Icon name="external" size={12} /></a>)}</span>
        ) : (
          <span className={`row-value ${row.mono || /^[0-9a-f]{16,}$/i.test(String(row.value)) ? 'is-mono' : ''}`}>
            <Highlight text={val} q={q} />
            {long && <button type="button" className="more" onClick={() => setOpen((o) => !o)}>{open ? 'Show less' : `Show all (${String(row.value).length.toLocaleString()} chars)`}</button>}
          </span>
        )}
        {row.sub && <span className="row-sub">{row.sub}</span>}
      </div>
      <div className="row-a">
        {!row.missing && !row.links && row.value != null && (
          <button type="button" className="mini" onClick={() => { copyText(row.value); setCopied(true); setTimeout(() => setCopied(false), 1200); }} aria-label={`Copy ${row.label}`} title="Copy value">
            <Icon name={copied ? 'check' : 'copy'} size={15} />
          </button>
        )}
        {row.edit && (
          <button type="button" className="mini" onClick={() => onAct({ type: 'edit', spec: row.edit, row })} aria-label={`${row.edit.adding ? 'Add' : 'Edit'} ${row.label}`} title={row.edit.adding ? 'Add this field' : 'Edit'}>
            <Icon name={row.edit.adding ? 'plus' : 'edit'} size={15} />
          </button>
        )}
        {row.del && (
          <button type="button" className="mini mini-danger" onClick={() => onAct({ type: 'delete', spec: row.del })} aria-label={`Delete ${row.label}`} title="Delete">
            <Icon name="trash" size={15} />
          </button>
        )}
      </div>
    </li>
  );
});

function Block({ b, report, forensics, forensicsError, imageUrl }) {
  switch (b.type) {
    case 'overview': return <OverviewBlock data={b.data} report={report} />;
    case 'map': return <MapBlock data={b.data} />;
    case 'images': return <ImagesBlock items={b.data} />;
    case 'code': return <CodeBlock title={b.title} text={b.data} />;
    case 'table': return <TableBlock title={b.title} rows={b.data} />;
    case 'timeline': return <TimelineBlock title={b.title} items={b.data} />;
    case 'verdict': return <VerdictBlock data={b.data} />;
    case 'forensics': return <ForensicsBlock F={forensics} error={forensicsError} imageUrl={imageUrl} />;
    case 'links': return <LinksBlock links={b.data} />;
    default: return null;
  }
}

export default function Section({ section: s, report, forensics, forensicsError, imageUrl, onAct, query }) {
  const [collapsed, setCollapsed] = useState(false);
  const body = useRef(null);
  const toggle = () => {
    const el = body.current;
    if (!el) return setCollapsed((c) => !c);
    if (collapsed) {
      setCollapsed(false);
      gsap.fromTo(el, { height: 0, opacity: 0 }, { height: 'auto', opacity: 1, duration: 0.35, ease: 'power2.out', clearProps: 'height' });
    } else {
      gsap.to(el, { height: 0, opacity: 0, duration: 0.3, ease: 'power2.in', onComplete: () => setCollapsed(true) });
    }
  };
  const tableBlocks = s.blocks.filter((b) => b.type === 'table');
  return (
    <section className="section" id={`sec-${s.id}`} aria-labelledby={`h-${s.id}`}>
      <header className="sec-head">
        <button type="button" className="sec-toggle" onClick={toggle} aria-expanded={!collapsed} aria-controls={`body-${s.id}`}>
          <span className="sec-icon"><Icon name={s.icon} size={20} /></span>
          <h2 id={`h-${s.id}`}>{s.title}</h2>
          {s.id !== 'overview' && <span className="sec-count">{s.count ?? s.rows.length}</span>}
          <Icon name="chevron" size={16} className={`sec-chev ${collapsed ? '' : 'is-open'}`} />
        </button>
        {s.actions.length > 0 && (
          <div className="sec-actions">
            {s.actions.map((a) => (
              <button key={a.id + (a.block || a.group || '')} type="button" className={`btn btn-sm ${a.danger ? 'btn-danger' : ''}`} onClick={() => onAct({ type: 'section', action: a })}>
                <Icon name={a.icon} size={15} />{a.label}
              </button>
            ))}
          </div>
        )}
      </header>
      {!collapsed && (
        <div className="sec-body" id={`body-${s.id}`} ref={body}>
          {s.summary && <p className="sec-summary">{s.summary}</p>}
          {s.blocks.filter((b) => b.type !== 'table' && b.type !== 'code').map((b, i) => <Block key={i} b={b} report={report} forensics={forensics} forensicsError={forensicsError} imageUrl={imageUrl} />)}
          {s.rows.length > 0 && <ul className="rows">{s.rows.map((r, i) => <Row key={`${r.label || r.header}-${i}`} row={r} onAct={onAct} q={query} />)}</ul>}
          {!s.rows.length && !s.blocks.length && s.empty && <p className="sec-empty">{s.empty}</p>}
          {!s.rows.length && s.blocks.length > 0 && s.empty && s.id !== 'forensics' && <p className="sec-empty">{s.empty}</p>}
          {tableBlocks.map((b, i) => <TableBlock key={`t${i}`} title={b.title} rows={b.data} onAct={onAct} />)}
          {s.blocks.filter((b) => b.type === 'code').map((b, i) => <CodeBlock key={`c${i}`} title={b.title} text={b.data} />)}
        </div>
      )}
    </section>
  );
}
