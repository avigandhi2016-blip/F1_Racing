/**
 * The small pieces every screen is built from: making an element, laying out a
 * header, and wiring the arrow keys over a row of cards.
 *
 * Pulled out of screens.js so the settings panel can be built the same way without
 * the two files having to import each other. Nothing in here knows anything about
 * racing - it is the furniture, not the game.
 */

const root = () => document.getElementById('ui');

export function clear() {
  const el = root();
  el.innerHTML = '';
  el.classList.remove('hidden');
  return el;
}

export function hideUI() {
  root().classList.add('hidden');
  root().innerHTML = '';
}

export function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function header(title, subtitle) {
  const h = el('div', 'screen-header');
  h.appendChild(el('h1', null, title));
  if (subtitle) h.appendChild(el('p', 'subtitle', subtitle));
  return h;
}

export function hint(text) {
  return el('div', 'hint', text);
}

/**
 * Finds one of the page's fixed elements, building it if the page did not provide it.
 *
 * The game's own page has them all in the markup. The test harness pages under tools/
 * have their own stripped-down HTML and do not, and the game has to boot there too -
 * a null element took every browser test down once already.
 *
 * @param parentId where to put it if it has to be built, falling back to the body
 */
export function ensureElement(id, tag, className, parentId = null) {
  const existing = document.getElementById(id);
  if (existing) return existing;
  const node = document.createElement(tag);
  node.id = id;
  node.className = className;
  const parent = parentId ? document.getElementById(parentId) : null;
  (parent || document.body)?.appendChild(node);
  return node;
}

/* ------------------------ leaving a screen early -------------------- */

/**
 * How to take down whichever screen is currently listening.
 *
 * The home button can be pressed in the middle of any screen, and the screen it
 * interrupts is simply abandoned - its promise never settles, which is fine, but its
 * keyboard listener would otherwise stay registered for the rest of the session,
 * quietly stealing arrow keys from every screen that came after it.
 */
let liveScreenTeardown = null;

export function abandonScreen() {
  const teardown = liveScreenTeardown;
  liveScreenTeardown = null;
  teardown?.();
}

/* ------------------------- who owns the keyboard -------------------- */

/**
 * How many panels are open on top of the screens.
 *
 * The settings panel sits over whatever screen is showing, and that screen is still
 * listening for the arrow keys. Without this, choosing "Delete account" would also
 * move the highlight on the circuit list behind it.
 */
let modals = 0;

export function pushModal() { modals++; }
export function popModal() { modals = Math.max(0, modals - 1); }
export function modalOpen() { return modals > 0; }

/**
 * Wires arrow-key and mouse navigation over a list of cards.
 *
 * onChoose may return the string 'stay' to keep the screen open - used by settings
 * that are adjusted in place rather than confirming and moving on.
 *
 * Pass `modal: true` for a panel that sits on top of a screen: it keeps its own keys
 * while ignoring the rule that silences everything underneath it.
 *
 * @returns a teardown function
 */
export function makeSelectable(cards, {
  columns, onChoose, onCancel, onFocusChange, initialFocus = 0, modal = false,
}) {
  let focus = Math.max(0, Math.min(cards.length - 1, initialFocus));
  const apply = () => {
    cards.forEach((c, i) => c.classList.toggle('focused', i === focus));
    cards[focus]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    onFocusChange?.(focus);
  };

  const move = (delta) => {
    if (!cards.length) return;
    focus = (focus + delta + cards.length) % cards.length;
    apply();
  };

  const onKey = (e) => {
    // While a name is being typed, the keyboard belongs to the text box.
    if (e.target && e.target.tagName === 'INPUT') return;
    // A screen underneath an open panel stays still until the panel is closed.
    if (!modal && modalOpen()) return;
    switch (e.key) {
      case 'ArrowRight': case 'd': case 'D': move(1); break;
      case 'ArrowLeft': case 'a': case 'A': move(-1); break;
      case 'ArrowDown': case 's': case 'S': move(columns); break;
      case 'ArrowUp': case 'w': case 'W': move(-columns); break;
      case 'Enter': case ' ':
        e.preventDefault();
        onChoose(focus);
        break;
      case 'Escape':
        onCancel?.();
        break;
      default: return;
    }
    e.preventDefault();
  };

  window.addEventListener('keydown', onKey);
  cards.forEach((card, i) => {
    card.addEventListener('mouseenter', () => { focus = i; apply(); });
    card.addEventListener('click', () => { focus = i; apply(); onChoose(i); });
  });
  apply();

  const teardown = () => window.removeEventListener('keydown', onKey);
  // A panel sits on top of a screen rather than replacing it, so it must not be
  // mistaken for the screen the home button has to take down.
  if (!modal) liveScreenTeardown = teardown;
  return teardown;
}
