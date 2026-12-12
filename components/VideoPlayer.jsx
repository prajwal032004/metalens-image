'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { CHAPTERS, VIDEO } from '@/lib/video';

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const chapterAt = (t) => CHAPTERS.reduce((cur, c, i) => (t >= c[0] ? i : cur), 0);

export default function VideoPlayer() {
  const box = useRef(null);
  const video = useRef(null);
  const idle = useRef(0);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [time, setTime] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [cue, setCue] = useState('');
  const [speed, setSpeed] = useState(1);
  const [full, setFull] = useState(false);
  const [canPip, setCanPip] = useState(false);
  const [hover, setHover] = useState(null);
  const [awake, setAwake] = useState(true);
  const duration = VIDEO.duration;

  const toggle = useCallback(() => {
    const v = video.current;
    if (v.paused) v.play().catch((e) => { if (e.name !== 'AbortError') setFailed(true); });
    else v.pause();
  }, []);

  const seek = useCallback((t) => {
    const v = video.current;
    const to = Math.min(duration - 0.05, Math.max(0, t));
    v.currentTime = to;
    setTime(to);
  }, [duration]);

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (box.current.requestFullscreen) box.current.requestFullscreen().catch(() => {});
    else video.current.webkitEnterFullscreen?.(); // iPhone only offers its own player
  }, []);

  // Show the controls on activity, hide them after a pause while playing
  const wake = useCallback(() => {
    setAwake(true);
    clearTimeout(idle.current);
    idle.current = setTimeout(() => setAwake(false), 2600);
  }, []);

  useEffect(() => {
    setCanPip(Boolean(document.pictureInPictureEnabled));
    const track = video.current.textTracks[0];
    const onCue = () => setCue(track.activeCues?.[0]?.text || '');
    const onFull = () => setFull(document.fullscreenElement === box.current);
    if (track) {
      track.mode = 'hidden'; // loaded, but drawn by this component
      track.addEventListener('cuechange', onCue);
    }
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      track?.removeEventListener('cuechange', onCue);
      document.removeEventListener('fullscreenchange', onFull);
      clearTimeout(idle.current);
    };
  }, []);

  // Smooth progress while playing; timeupdate alone only fires about four times a second
  useEffect(() => {
    if (!playing) return undefined;
    let id;
    const tick = () => { setTime(video.current.currentTime); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  const setVol = (n) => {
    const v = video.current;
    v.volume = n;
    v.muted = n === 0;
  };

  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = e.target.tagName === 'BUTTON';
    const onVolume = e.target.classList.contains('vp-vol');
    const v = video.current;
    const keys = {
      ' ': !onButton && toggle,
      k: toggle,
      ArrowLeft: !onVolume && (() => seek(v.currentTime - 5)),
      ArrowRight: !onVolume && (() => seek(v.currentTime + 5)),
      m: () => { v.muted = !v.muted; },
      c: () => setCaptions((c) => !c),
      f: toggleFull,
    };
    const run = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!run) return;
    e.preventDefault();
    wake();
    run();
  };

  const onHover = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHover({ x, t: x * duration });
  };

  const now = chapterAt(time);
  const silent = muted || volume === 0;
  const showBar = started && (awake || !playing);

  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={box}
        className={`vp ${showBar ? 'is-awake' : ''} ${full ? 'is-full' : ''}`}
        role="region"
        aria-label="MetaLens video player"
        onKeyDown={onKey}
        onPointerMove={wake}
        onPointerLeave={() => playing && setAwake(false)}
        onFocus={wake}
      >
        {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
        <video
          ref={video}
          src={VIDEO.src}
          poster={VIDEO.poster}
          preload="none"
          playsInline
          onClick={(e) => {
            // On touch, the first tap brings the controls back rather than pausing
            if (started && !showBar && e.nativeEvent.pointerType === 'touch') wake();
            else toggle();
          }}
          onDoubleClick={toggleFull}
          onPlay={() => { setStarted(true); setPlaying(true); setFailed(false); wake(); }}
          onPause={() => setPlaying(false)}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onCanPlay={() => setWaiting(false)}
          onError={() => setFailed(true)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onProgress={(e) => { const b = e.currentTarget.buffered; if (b.length) setBuffered(b.end(b.length - 1)); }}
          onVolumeChange={(e) => { setVolume(e.currentTarget.volume); setMuted(e.currentTarget.muted); }}
        >
          <track kind="captions" src={VIDEO.captions} srcLang="en" label="English" default />
        </video>

        {!started && (
          <button type="button" className="vp-start" onClick={toggle} aria-label={`Play video, ${clock(duration)}`}>
            <span><Icon name="play" size={34} /></span>
            <b>Play with sound</b>
            <small>{clock(duration)}</small>
          </button>
        )}
        {waiting && started && !failed && <span className="vp-wait" role="status" aria-label="Loading" />}
        {failed && <p className="vp-fail" role="alert">The video could not be loaded. Check your connection and press play to try again.</p>}
        {captions && cue && started && <p className="vp-cue">{cue}</p>}

        {started && (
          <div className="vp-bar">
            <div className="vp-seek" onPointerMove={onHover} onPointerLeave={() => setHover(null)}>
              <span className="vp-rail" aria-hidden>
                {CHAPTERS.map(([from], i) => {
                  const to = CHAPTERS[i + 1]?.[0] ?? duration;
                  const part = (t) => `${Math.min(1, Math.max(0, (t - from) / (to - from))) * 100}%`;
                  return (
                    <span key={from} style={{ flexGrow: to - from }}>
                      <i className="vp-buf" style={{ width: part(buffered) }} />
                      <i className="vp-fill" style={{ width: part(time) }} />
                    </span>
                  );
                })}
              </span>
              <span className="vp-knob" style={{ left: `${(time / duration) * 100}%` }} aria-hidden />
              {hover && <span className="vp-tip" style={{ left: `clamp(90px, ${hover.x * 100}%, calc(100% - 90px))` }} aria-hidden><b>{CHAPTERS[chapterAt(hover.t)][1]}</b>{clock(hover.t)}</span>}
              <input type="range" min="0" max={duration} step="0.1" value={time} onChange={(e) => seek(Number(e.target.value))} aria-label="Seek" aria-valuetext={`${clock(time)} of ${clock(duration)}, ${CHAPTERS[now][1]}`} />
            </div>
            <div className="vp-row">
              <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title={`${playing ? 'Pause' : 'Play'} (K)`}><Icon name={playing ? 'pause' : 'play'} size={22} /></button>
              <button type="button" className="vp-skip" onClick={() => seek(time - 10)} aria-label="Back 10 seconds" title="Back 10 seconds"><Icon name="back10" size={22} /></button>
              <button type="button" className="vp-skip" onClick={() => seek(time + 10)} aria-label="Forward 10 seconds" title="Forward 10 seconds"><Icon name="fwd10" size={22} /></button>
              <span className="vp-sound">
                <button type="button" onClick={() => { const v = video.current; if (v.volume === 0) setVol(0.6); else v.muted = !v.muted; }} aria-label={silent ? 'Unmute' : 'Mute'} title={`${silent ? 'Unmute' : 'Mute'} (M)`}><Icon name={silent ? 'mute' : 'volume'} size={22} /></button>
                <input className="vp-vol" type="range" min="0" max="1" step="0.05" value={silent ? 0 : volume} style={{ '--v': `${(silent ? 0 : volume) * 100}%` }} onChange={(e) => setVol(Number(e.target.value))} aria-label="Volume" />
              </span>
              <span className="vp-time">{clock(time)} / {clock(duration)}</span>
              <span className="vp-now">{CHAPTERS[now][1]}</span>
              <button type="button" className="vp-speed" onClick={() => { const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; video.current.playbackRate = s; setSpeed(s); }} aria-label={`Playback speed ${speed}×, change`} title="Playback speed">{speed}×</button>
              <button type="button" className={captions ? 'is-on' : ''} onClick={() => setCaptions((c) => !c)} aria-pressed={captions} aria-label="Captions" title="Captions (C)"><Icon name="captions" size={22} /></button>
              {canPip && <button type="button" className="vp-pip" onClick={() => (document.pictureInPictureElement ? document.exitPictureInPicture() : video.current.requestPictureInPicture()).catch(() => {})} aria-label="Picture in picture" title="Picture in picture"><Icon name="pip" size={22} /></button>}
              <button type="button" onClick={toggleFull} aria-label={full ? 'Exit full screen' : 'Full screen'} title={`${full ? 'Exit full screen' : 'Full screen'} (F)`}><Icon name={full ? 'unfull' : 'full'} size={22} /></button>
            </div>
          </div>
        )}
      </div>

      <ol className="vp-chapters">
        {CHAPTERS.map(([from, title], i) => (
          <li key={from}>
            <button type="button" aria-current={started && now === i ? 'true' : undefined} onClick={() => { seek(from); if (video.current.paused) toggle(); }}>
              <span>{clock(from)}</span>{title}
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}
