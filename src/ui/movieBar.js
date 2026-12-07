/**
 * The transport bar along the bottom of Movie mode.
 *
 * Movie mode is reachable from the results screen on a phone as well as a desktop,
 * and a phone has no keys - so the controls have to be things you can put a thumb on,
 * not a list of shortcuts. The keyboard works too; this is the same set of actions
 * with a face on.
 *
 * Owns no playback state of its own. It reports presses and is told what to show, so
 * what the film is actually doing lives in exactly one place - the MovieManager.
 */
import { ensureElement, el } from './dom.js';

let barEl = null;
let handlers = {};
let buttons = {};
let scrubEl = null;
let fillEl = null;
let labelEl = null;
let followEl = null;

/**
 * @param options.onPlayPause  play or pause
 * @param options.onSlower     one step back down the speed ladder (into rewind)
 * @param options.onFaster     one step up it
 * @param options.onSkipBack   jump back a few seconds
 * @param options.onSkipOn     jump forward a few seconds
 * @param options.onCamera     next camera view
 * @param options.onFollow     watch somebody else
 * @param options.onSeek       jump to a fraction of the way through, 0 to 1
 * @param options.onExit       close the film
 */
export function installMovieBar(options = {}) {
  handlers = options;
  barEl = ensureElement('movie-bar', 'div', 'movie-bar hidden');
  if (barEl.childNodes.length) return;   // already built

  /* --- the scrub bar --- */
  scrubEl = el('div', 'movie-scrub');
  fillEl = el('div', 'movie-scrub-fill');
  scrubEl.appendChild(fillEl);
  scrubEl.appendChild(el('div', 'movie-scrub-knob'));
  // Works for a click and for a finger dragged along it.
  const seekFromEvent = (e) => {
    const box = scrubEl.getBoundingClientRect?.();
    if (!box || !box.width) return;
    const x = (e.clientX ?? e.touches?.[0]?.clientX ?? 0) - box.left;
    handlers.onSeek?.(x / box.width);
  };
  scrubEl.addEventListener('pointerdown', (e) => {
    scrubEl.__dragging = true;
    scrubEl.setPointerCapture?.(e.pointerId);
    seekFromEvent(e);
  });
  scrubEl.addEventListener('pointermove', (e) => {
    if (scrubEl.__dragging) seekFromEvent(e);
  });
  const stop = (e) => {
    scrubEl.__dragging = false;
    scrubEl.releasePointerCapture?.(e.pointerId);
  };
  scrubEl.addEventListener('pointerup', stop);
  scrubEl.addEventListener('pointercancel', stop);
  barEl.appendChild(scrubEl);

  /* --- the buttons --- */
  const row = el('div', 'movie-buttons');
  const add = (name, glyph, title, handler) => {
    const b = el('button', 'movie-button', glyph);
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', () => handler?.());
    // Space and Enter on a focused button must not also reach the film's own keys.
    b.addEventListener('keydown', (e) => e.stopPropagation());
    row.appendChild(b);
    buttons[name] = b;
    return b;
  };

  add('skipBack', '⏮', 'Jump back', () => handlers.onSkipBack?.());
  add('slower', '⏪', 'Rewind', () => handlers.onSlower?.());
  add('playPause', '❚❚', 'Pause', () => handlers.onPlayPause?.());
  add('faster', '⏩', 'Fast forward', () => handlers.onFaster?.());
  add('skipOn', '⏭', 'Jump forward', () => handlers.onSkipOn?.());

  labelEl = el('div', 'movie-rate', '1×');
  row.appendChild(labelEl);

  add('camera', '🎥', 'Change camera', () => handlers.onCamera?.());
  followEl = add('follow', '👤', 'Watch another driver', () => handlers.onFollow?.());
  add('exit', '✕', 'Back to the results', () => handlers.onExit?.());

  barEl.appendChild(row);
}

export function showMovieBar(visible) {
  barEl?.classList.toggle('hidden', !visible);
}

/**
 * Redraws the bar from the film's own state.
 *
 * @param caption  what MovieManager.caption() returned
 * @param canFollow whether there is more than one car worth following
 */
export function updateMovieBar(caption, canFollow = true) {
  if (!barEl || !caption) return;

  if (fillEl) fillEl.style.width = `${Math.round(caption.progress * 1000) / 10}%`;

  const play = buttons.playPause;
  if (play) {
    play.textContent = caption.paused ? '▶' : '❚❚';
    play.title = caption.paused ? 'Play' : 'Pause';
    play.setAttribute('aria-label', play.title);
  }

  if (labelEl) {
    // Paused says "paused" rather than "0×", which reads as broken.
    labelEl.textContent = caption.paused ? 'paused'
      : `${caption.rate < 0 ? '◀ ' : ''}${Math.abs(caption.rate)}×`;
    labelEl.classList.toggle('rewinding', caption.rate < 0);
  }

  followEl?.classList.toggle('hidden', !canFollow);
}
