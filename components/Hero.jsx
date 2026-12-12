'use client';

import { useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import Icon from './Icon';
import Logo from './Logo';
import SiteNav from './SiteNav';
import VideoPlayer from './VideoPlayer';
import { APPS } from '@/lib/apps';
import { FAQ } from '@/lib/faq';

gsap.registerPlugin(useGSAP);

// These are the values embedded in public/sample.jpg
const SAMPLE = [
  ['pin', 'Where', '57.9826, 7.0467'],
  ['clock', 'When', '14 Jun 2025, 22:41'],
  ['camera', 'Camera', 'Fujifilm X-T4'],
  ['fingerprint', 'Serial', 'SAMPLE-0042'],
  ['edit', 'Software', 'Lightroom 13.2'],
];

const READS = [
  ['Where and when', [
    ['GPS location', 'Coordinates, altitude and camera direction on a map'],
    ['Date and time', 'Capture, edit and GPS times, with the time zone worked out'],
    ['File properties', 'Real format, size and last-modified date, even if the file was renamed'],
  ]],
  ['Camera and shot', [
    ['Camera and lens', 'Make, model, firmware, focal length and field of view'],
    ['Serial numbers', 'Body, lens and unique image IDs that can link photos together'],
    ['Exposure', 'Shutter, aperture, ISO, metering, flash and white balance'],
  ]],
  ['Edits and origin', [
    ['Editing history', 'Software used, Photoshop data and Camera Raw settings'],
    ['AI generation', 'Prompts, seeds, models and generator traces'],
    ['Content Credentials', 'C2PA claims, actions, ingredients and who signed them'],
    ['Captions and rights', 'IPTC and XMP: author, copyright and keywords'],
  ]],
  ['Hidden in the file', [
    ['Thumbnails and previews', 'Old embedded versions that can show what was cropped out'],
    ['Depth and gain maps', 'Extra images stored by phones'],
    ['Structure and hashes', 'Every segment, data appended after the image, MD5 to SHA-512'],
    ['Pixel forensics', 'Error levels, noise, edges and histograms'],
  ]],
];

const FORMATS = [
  ['JPEG', true], ['PNG', true], ['WebP', true], ['HEIC / HEIF', false], ['AVIF', false], ['JPEG XL', false],
  ['TIFF', false], ['GIF', false], ['Camera RAW', false], ['PSD', false], ['SVG', false], ['BMP', false],
];

export const ACCEPT = 'image/*,.heic,.heif,.avif,.jxl,.dng,.cr2,.cr3,.crw,.nef,.nrw,.arw,.srf,.sr2,.orf,.rw2,.raf,.pef,.srw,.3fr,.erf,.kdc,.dcr,.mos,.mrw,.x3f,.iiq,.rwl,.gpr,.tif,.tiff,.psd,.svg,.bmp,.ico';

export function useDropTarget(onFiles) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  return {
    over,
    handlers: {
      onDragEnter: (e) => { e.preventDefault(); depth.current++; setOver(true); },
      onDragOver: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
      onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
      onDrop: (e) => { e.preventDefault(); depth.current = 0; setOver(false); onFiles(e.dataTransfer.files); },
    },
  };
}

export default function Hero({ onFiles, busy, theme, setTheme, openCount, onResume, onError }) {
  const root = useRef(null);
  const input = useRef(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const { over, handlers } = useDropTarget(onFiles);
  const browse = () => input.current?.click();

  const openSample = async () => {
    setLoadingSample(true);
    try {
      const res = await fetch('/sample.jpg');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onFiles([new File([await res.blob()], 'sample-lighthouse.jpg', { type: 'image/jpeg' })]);
    } catch (e) {
      onError(`Could not load the sample photo: ${e.message}`);
    } finally {
      setLoadingSample(false);
    }
  };

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.timeline({ defaults: { ease: 'power3.out' } })
        .from('.scene', { opacity: 0, duration: 0.9 })
        .from('.hero-copy > *', { opacity: 0, y: 18, duration: 0.6, stagger: 0.08 }, 0.1)
        .from('.readout li', { opacity: 0, y: 10, duration: 0.4, stagger: 0.07 }, 0.5);
    });
    return () => mm.revert();
  }, { scope: root });

  return (
    <div className="home" id="top" ref={root} {...handlers}>
      <SiteNav theme={theme} setTheme={setTheme} openCount={openCount} onResume={onResume} onOpen={browse} busy={busy} />
      <main>
        <section className="hero">
          <img className="scene" src="/scene-wide.svg" alt="" />
          <div className="hero-in wrap">
            <div className="hero-copy">
              <h1>See what your photos give away</h1>
              <p>A free image metadata viewer and EXIF remover. Find the location, camera, edits and AI traces in any photo, then change or erase them.</p>
              <div className="drop-wrap">
                <button type="button" className={`drop ${over ? 'is-over' : ''}`} onClick={browse} disabled={busy}>
                  <span className="drop-icon"><Icon name="upload" size={26} /></span>
                  <span className="drop-t">
                    <strong>{busy ? 'Reading…' : over ? 'Release to open' : 'Drop images here'}</strong>
                    <small>or click to browse, or paste with Ctrl/⌘ V</small>
                  </span>
                </button>
              </div>
              <p className="hero-note"><Icon name="shield" size={17} />Your images stay on your device. Nothing is uploaded.</p>
            </div>
            <aside className="readout" aria-label="Sample photo">
              <h2>This picture is a file too. It says:</h2>
              <ul>
                {SAMPLE.map(([icon, k, v]) => <li key={k}><Icon name={icon} size={17} /><span>{k}</span><b>{v}</b></li>)}
              </ul>
              <button type="button" className="btn" onClick={openSample} disabled={busy || loadingSample}>{loadingSample ? 'Opening…' : 'Open this sample'}</button>
            </aside>
          </div>
          <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </section>

        <section className="band wrap video" id="video">
          <div className="video-head">
            <h2>Watch MetaLens at work</h2>
            <p>One minute, from a photo full of hidden data to a clean copy you can share.</p>
          </div>
          <VideoPlayer />
        </section>

        <section className="band wrap" id="reads">
          <h2>Image metadata it can read</h2>
          <div className="reads">
            {READS.map(([group, items]) => (
              <div key={group}>
                <h3>{group}</h3>
                <dl>{items.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
              </div>
            ))}
          </div>
        </section>

        <section className="band formats" id="formats">
          <div className="wrap formats-in">
            <div>
              <h2>Opens almost any image, edits the common ones</h2>
              <p>Edits are lossless. Only the metadata is rewritten, so the pixels stay exactly as they were, and every change can be undone.</p>
            </div>
            <ul>
              {FORMATS.map(([f, edit]) => <li key={f} className={edit ? 'can-edit' : ''}><b>{f}</b><span>{edit ? 'Read and edit' : 'Read'}</span></li>)}
            </ul>
          </div>
        </section>

        <section className="band wrap faq" id="faq">
          <h2>Questions about photo metadata</h2>
          <div>
            {FAQ.map(([q, a]) => <details key={q}><summary>{q}<Icon name="chevron" size={18} /></summary><p>{a}</p></details>)}
          </div>
        </section>

        <section className="band wrap" id="more-tools">
          <h2>More tools from the maker of MetaLens</h2>
          <ul className="apps">
            {APPS.map((a) => (
              <li key={a.name}>
                <a href={a.url} target="_blank" rel="noopener">
                  <img src={a.icon} alt="" width="56" height="56" />
                  <span className="app-t"><strong>{a.name}</strong><small>{a.tag}</small></span>
                  <Icon name="external" size={17} />
                  <span className="app-d">{a.text}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="site-foot">
        <div className="wrap">
          <div className="foot-brand">
            <span className="brand"><Logo />MetaLens</span>
            <p>A private image metadata viewer and editor that runs in your browser.</p>
          </div>
          <nav aria-label="More tools">
            {APPS.map((a) => <a key={a.name} href={a.url} target="_blank" rel="noopener"><img src={a.icon} alt="" width="22" height="22" />{a.name}</a>)}
          </nav>
        </div>
      </footer>
    </div>
  );
}
