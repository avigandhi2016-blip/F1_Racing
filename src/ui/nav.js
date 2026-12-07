/**
 * The buttons in the top corner: pause, home, and the settings gear beside them.
 *
 * Pause freezes the race where it stands. Home walks out of whatever is happening -
 * a race, a menu, the driver choice - and goes back to the very first screen, where
 * you pick whether you are on a desktop or a phone.
 *
 * They live outside #ui on purpose. Every screen rebuilds #ui from nothing when it
 * opens, so anything drawn in there would vanish with it; these have to survive the
 * screens changing underneath them, and be there during a race when there is no #ui
 * at all.
 *
 * This file only knows how to draw the buttons and report that they were pressed.
 * What pausing and going home actually mean belongs to the game, not to a button.
 */
import { ensureElement } from './dom.js';

let pauseEl = null;
let homeEl = null;
let backEl = null;
let handlers = {};

/** The container the gear joins too, so the three of them sit in a row. */
export const CORNER_ID = 'corner-controls';

/**
 * @param options.onPause   told when the pause button is pressed
 * @param options.onHome    told when the home button is pressed
 * @param options.onBack    told when the back button is pressed
 */
export function installControls(options = {}) {
  handlers = options;
  ensureElement(CORNER_ID, 'div', 'corner-controls');

  /* Back sits to the left of home: one step, rather than all the way out. It is
   * never offered during a race - there is no previous page to go to from a race,
   * and the way out of one is the home button. */
  backEl = ensureElement('back-button', 'button', 'corner-button hidden', CORNER_ID);
  backEl.title = 'Back one page';
  backEl.setAttribute('aria-label', 'Back one page');
  if (!backEl.textContent) backEl.textContent = '‹';
  backEl.addEventListener('click', () => handlers.onBack?.());
  backEl.addEventListener('keydown', (e) => e.stopPropagation());

  homeEl = ensureElement('home-button', 'button', 'corner-button hidden', CORNER_ID);
  homeEl.title = 'Back to the start';
  homeEl.setAttribute('aria-label', 'Back to the start');
  if (!homeEl.textContent) homeEl.textContent = '⌂';
  homeEl.addEventListener('click', () => handlers.onHome?.());
  homeEl.addEventListener('keydown', (e) => e.stopPropagation());

  pauseEl = ensureElement('pause-button', 'button', 'corner-button hidden', CORNER_ID);
  pauseEl.setAttribute('aria-label', 'Pause');
  if (!pauseEl.textContent) pauseEl.textContent = '❚❚';
  pauseEl.title = 'Pause';
  pauseEl.addEventListener('click', () => handlers.onPause?.());
  pauseEl.addEventListener('keydown', (e) => e.stopPropagation());
}

export function showPauseButton(visible) {
  pauseEl?.classList.toggle('hidden', !visible);
}

export function showHomeButton(visible) {
  homeEl?.classList.toggle('hidden', !visible);
}

/**
 * Shown only where there is somewhere to go back TO.
 *
 * Hidden during a race, and hidden on the very first screen, which has nothing
 * behind it - a button that does nothing is worse than no button.
 */
export function showBackButton(visible) {
  backEl?.classList.toggle('hidden', !visible);
}

/**
 * Keeps the button showing what pressing it will do now, rather than what the game
 * is currently doing - a paused game offers you Resume.
 */
export function setPauseButtonState(paused) {
  if (!pauseEl) return;
  pauseEl.textContent = paused ? '▶' : '❚❚';
  pauseEl.title = paused ? 'Resume' : 'Pause';
  pauseEl.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
  pauseEl.classList.toggle('is-paused', paused);
}
