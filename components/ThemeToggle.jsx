'use client';

import Icon from './Icon';

export default function ThemeToggle({ theme, setTheme }) {
  const dark = theme === 'dark';
  return (
    <button type="button" className="icon-btn" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>
      <Icon name={dark ? 'sunsmall' : 'moon'} />
    </button>
  );
}
