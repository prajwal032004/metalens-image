'use client';

import { useState } from 'react';
import Icon from './Icon';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import AppsMenu, { AppLinks, useDismiss } from './AppsMenu';

const LINKS = [['#video', 'Video'], ['#reads', 'What it reads'], ['#formats', 'Formats'], ['#faq', 'FAQ']];

export default function SiteNav({ theme, setTheme, openCount, onResume, onOpen, busy }) {
  const [menu, setMenu] = useState(false);
  const ref = useDismiss(menu, () => setMenu(false));
  return (
    <header className="site-nav" ref={ref}>
      <div className="site-nav-bar">
        <a className="brand" href="#top" aria-label="MetaLens, back to top"><Logo />MetaLens</a>
        <nav className="nav-links" aria-label="Main">
          {LINKS.map(([h, l]) => <a key={h} className="nav-link" href={h}>{l}</a>)}
          <AppsMenu />
        </nav>
        <div className="nav-end">
          <ThemeToggle theme={theme} setTheme={setTheme} />
          {openCount > 0
            ? <button type="button" className="btn btn-primary" onClick={onResume}>Back to {openCount === 1 ? 'image' : `${openCount} images`}</button>
            : <button type="button" className="btn btn-primary" onClick={onOpen} disabled={busy}>Open image</button>}
          <button type="button" className="icon-btn nav-burger" aria-expanded={menu} aria-controls="nav-sheet" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu((m) => !m)}>
            <Icon name={menu ? 'x' : 'menu'} />
          </button>
        </div>
      </div>
      {menu && (
        <div className="nav-sheet" id="nav-sheet">
          {LINKS.map(([h, l]) => <a key={h} className="nav-link" href={h} onClick={() => setMenu(false)}>{l}</a>)}
          <p>More tools</p>
          <AppLinks onPick={() => setMenu(false)} />
        </div>
      )}
    </header>
  );
}
