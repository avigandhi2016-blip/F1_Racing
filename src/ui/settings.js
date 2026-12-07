/**
 * The settings gear, and the panel behind it.
 *
 * The gear sits in the corner of every menu screen and disappears once a race
 * starts. What is inside it is account management and nothing else: rename an
 * account, change this computer's password, or delete an account for good.
 *
 * Three rules the whole file exists to enforce:
 *
 *   - The password belongs to the computer, not to a person. One password, shared by
 *     everybody who plays here.
 *   - It is never needed to play. It is asked for on the way OUT of something -
 *     renaming, changing it, deleting - and at no other time.
 *   - It is chosen the first time somebody opens this panel, not before, so nobody is
 *     ever stopped at a password box when all they wanted was a race.
 *
 * The panel opens on top of whatever screen is showing rather than replacing it, so
 * nobody loses their place halfway through picking a circuit. dom.js's modal count is
 * what stops the screen underneath from also reacting to the arrow keys.
 */
import {
  el, makeSelectable, pushModal, popModal, ensureElement,
} from './dom.js';
import { CORNER_ID } from './nav.js';
import { MAX_NAME, PASSWORD_MIN, PASSWORD_MAX, ordinal } from '../profiles.js';
import { TRACKS } from '../data/tracks.js';
import { formatTime } from './hud.js';

/* --------------------------- the gear icon -------------------------- */

let store = null;
let context = {};
let gearEl = null;
let modalEl = null;
/** Screens that show account details register here so they can refresh after a change. */
const listeners = new Set();

/**
 * Called once, when the game starts.
 *
 * @param profileStore  the ProfileStore everything is read from and written to
 * @param options.currentProfileId  who the panel should open on - the person playing
 * @param options.onChange          told after anything is renamed or deleted
 */
export function installSettings(profileStore, options = {}) {
  store = profileStore;
  context = options;
  gearEl = ensureElement('gear', 'button', 'corner-button gear-button hidden', CORNER_ID);
  modalEl = ensureElement('modal', 'div', 'hidden');

  gearEl.title = 'Settings';
  gearEl.setAttribute('aria-label', 'Settings');
  if (!gearEl.textContent) gearEl.textContent = '⚙';

  gearEl.addEventListener('click', () => openSettings());
  // The gear is a real button, so a screen reader and the Tab key both find it, but
  // Enter and Space on it must not also fall through to the screen behind.
  gearEl.addEventListener('keydown', (e) => e.stopPropagation());
  return { open: openSettings };
}

/** Hidden while racing - there is nothing in it that belongs mid-race. */
export function showGear(visible) {
  gearEl?.classList.toggle('hidden', !visible);
}

/**
 * Lets a screen rebuild itself when an account is renamed or deleted underneath it.
 * @returns an unsubscribe function
 */
export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function announceChange() {
  context.onChange?.();
  for (const fn of [...listeners]) fn();
}

/**
 * Forgets every screen waiting to hear about a change.
 *
 * Used when the home button abandons a screen mid-flow: the screen it walked away
 * from is still subscribed, and would otherwise rebuild itself over the top of
 * whatever is showing the next time somebody renamed an account.
 */
export function clearSettingsListeners() {
  listeners.clear();
}

/* ---------------------------- the panel ----------------------------- */

let teardown = null;
let open = false;
/** Which account the actions apply to, and which form is showing. */
let state = null;

export function openSettings() {
  if (open || !store) return;
  open = true;
  pushModal();
  state = {
    view: store.hasPassword() ? 'menu' : 'setup',
    accountId: pickStartingAccount(),
    notice: null,
    error: null,
  };
  render();
}

export function closeSettings() {
  if (!open) return;
  teardown?.();
  teardown = null;
  open = false;
  state = null;
  popModal();
  modalEl.innerHTML = '';
  modalEl.classList.add('hidden');
}

/** Whoever is playing, or failing that whoever played last, or the first name saved. */
function pickStartingAccount() {
  const wanted = context.currentProfileId?.();
  if (wanted && store.get(wanted)) return wanted;
  return store.lastUsed(0)?.id || store.list()[0]?.id || null;
}

/**
 * Rebuilds the whole panel from `state`.
 *
 * Every action re-renders rather than patching what is on screen: there are five
 * small views here and one of them can delete the account the others are describing,
 * so building from scratch each time is the version that cannot go stale.
 */
function render() {
  teardown?.();
  modalEl.innerHTML = '';
  modalEl.classList.remove('hidden');

  const backdrop = el('div', 'modal-backdrop');
  backdrop.addEventListener('click', () => closeSettings());
  modalEl.appendChild(backdrop);

  const panel = el('div', 'settings-panel');
  const close = el('button', 'panel-close', '×');
  close.setAttribute('aria-label', 'Close settings');
  close.addEventListener('click', () => closeSettings());
  panel.appendChild(close);

  const view = VIEWS[state.view] || VIEWS.menu;
  const built = view(panel);

  if (state.error) panel.appendChild(el('div', 'panel-error', state.error));
  else if (state.notice) panel.appendChild(el('div', 'panel-notice', state.notice));

  panel.appendChild(el('div', 'panel-hint', built.hint
    || 'Arrow keys to move · Enter to choose · Esc to close'));

  modalEl.appendChild(panel);

  teardown = makeSelectable(built.cards, {
    modal: true,
    columns: built.columns || 3,
    initialFocus: built.initialFocus || 0,
    onChoose: (i) => built.onChoose(i),
    onCancel: () => (state.view === 'menu' ? closeSettings() : goMenu()),
  });

  // A form is here to be typed into, so put the cursor in it rather than making
  // somebody click the box first.
  built.focusInput?.focus();
}

function goMenu(notice = null) {
  state = { view: 'menu', accountId: state.accountId, notice, error: null };
  render();
}

function fail(message) {
  state.error = message;
  state.notice = null;
  render();
}

/* ---------------------------- the views ----------------------------- */

const VIEWS = {};

/** A labelled text box, returned with its input so the view can read it back. */
function field(label, { type = 'text', maxLength, placeholder = '', value = '' } = {}) {
  const row = el('label', 'panel-field');
  row.appendChild(el('span', 'panel-field-label', label));
  const input = document.createElement('input');
  input.type = type;
  if (maxLength) input.maxLength = maxLength;
  input.placeholder = placeholder;
  input.value = value;
  input.className = 'name-input';
  row.appendChild(input);
  return { row, input };
}

/**
 * Wires every text box in a form so that typing goes into the box and Enter confirms
 * the form, instead of the arrow keys moving the highlight behind it.
 */
function wireForm(inputs, submit) {
  for (const input of inputs) {
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.preventDefault(); goMenu(); }
    });
  }
}

/** A pair of cards at the bottom of a form: do it, or go back. */
function formActions(panel, confirmLabel, confirmDesc, { danger = false } = {}) {
  const actions = el('div', 'actions');
  const go = el('div', `card action-card${danger ? ' danger-card' : ''}`);
  go.appendChild(el('div', 'card-title', confirmLabel));
  go.appendChild(el('div', 'card-desc', confirmDesc));
  const back = el('div', 'card action-card');
  back.appendChild(el('div', 'card-title', 'Cancel'));
  back.appendChild(el('div', 'card-desc', 'Leave everything as it is'));
  actions.appendChild(go);
  actions.appendChild(back);
  panel.appendChild(actions);
  return [go, back];
}

/* --- the first thing anybody sees: choosing the password --- */

VIEWS.setup = (panel) => {
  panel.appendChild(el('h2', 'panel-title', 'Set a password for this computer'));
  panel.appendChild(el('p', 'panel-sub',
    'One password, shared by everybody who plays here. You will never need it to '
    + 'race - only to rename an account, to change this password, or to delete an '
    + 'account and the records saved under it.'));

  const first = field('Password', {
    type: 'password', maxLength: PASSWORD_MAX,
    placeholder: `At least ${PASSWORD_MIN} characters`,
  });
  const again = field('Type it again', { type: 'password', maxLength: PASSWORD_MAX });
  panel.appendChild(first.row);
  panel.appendChild(again.row);

  panel.appendChild(el('div', 'panel-warning',
    'Write it down somewhere. There is no way to recover it, because nothing here '
    + 'leaves this computer.'));

  const submit = () => {
    if (first.input.value !== again.input.value) {
      fail('The two passwords are not the same.');
      return;
    }
    const result = store.setPassword(first.input.value);
    if (!result.ok) { fail(result.error); return; }
    goMenu('Password set. You will be asked for it before anything is renamed or deleted.');
  };

  wireForm([first.input, again.input], submit);
  const [go, back] = formActions(panel, 'Save password', 'Then the settings open');

  return {
    cards: [go, back],
    columns: 2,
    focusInput: first.input,
    hint: 'Type a password · Enter to save · Esc to close',
    onChoose: (i) => (i === 0 ? submit() : closeSettings()),
  };
};

/* --- the settings themselves --- */

VIEWS.menu = (panel) => {
  panel.appendChild(el('h2', 'panel-title', 'Settings'));

  const accounts = store.list();
  const current = store.get(state.accountId) || accounts[0] || null;
  if (current) state.accountId = current.id;

  panel.appendChild(el('p', 'panel-sub', accounts.length > 1
    ? 'Choose an account, then what to do with it.'
    : 'Everything here is about the account saved on this computer.'));

  const cards = [];
  const choices = [];

  /* --- which account --- */
  if (accounts.length) {
    const block = el('div', 'setting-block');
    const head = el('div', 'setting-head');
    head.appendChild(el('span', 'setting-title', 'Account'));
    head.appendChild(el('span', 'setting-note',
      accounts.length > 1 ? 'The one these settings apply to' : ''));
    block.appendChild(head);

    const row = el('div', 'setting-row');
    for (const profile of accounts) {
      const option = el('div', 'setting-option');
      option.classList.toggle('chosen', profile.id === state.accountId);
      option.appendChild(el('div', 'setting-option-name', profile.name));
      option.appendChild(el('div', 'setting-option-blurb',
        `${profile.career.races} race${profile.career.races === 1 ? '' : 's'} · `
        + `best finish ${ordinal(profile.career.bestFinish)}`));
      row.appendChild(option);
      cards.push(option);
      choices.push({ kind: 'pick', id: profile.id });
    }
    block.appendChild(row);
    panel.appendChild(block);
  } else {
    panel.appendChild(el('div', 'panel-warning',
      'There are no accounts on this computer yet. Add one from the "who\'s driving" '
      + 'screen and it will appear here.'));
  }

  /* --- what to do with it --- */
  const actions = el('div', 'actions panel-actions');
  const add = (kind, title, desc, danger = false) => {
    const card = el('div', `card action-card${danger ? ' danger-card' : ''}`);
    card.appendChild(el('div', 'card-title', title));
    card.appendChild(el('div', 'card-desc', desc));
    if (!current) card.classList.add('taken');
    actions.appendChild(card);
    cards.push(card);
    choices.push({ kind });
  };

  const who = current ? `"${current.name}"` : 'this account';
  const wonCount = current?.achievements?.length || 0;
  add('achievements', 'Track records',
    wonCount
      ? `${wonCount} record${wonCount === 1 ? '' : 's'} taken by ${who}`
      : `${who} has not taken a track record yet`);
  add('rename', 'Rename account', `Give ${who} a different name, keeping every record`);
  add('password', 'Change password', 'You will need the current one to set a new one');
  add('delete', 'Delete account', `Removes ${who} and everything saved under it`, true);
  panel.appendChild(actions);

  const closeCard = el('div', 'card action-card quiet-card');
  closeCard.appendChild(el('div', 'card-title', 'Close'));
  closeCard.appendChild(el('div', 'card-desc', 'Back to the game'));
  const closeRow = el('div', 'actions');
  closeRow.appendChild(closeCard);
  panel.appendChild(closeRow);
  cards.push(closeCard);
  choices.push({ kind: 'close' });

  return {
    cards,
    columns: Math.max(1, accounts.length),
    initialFocus: Math.max(0, accounts.findIndex((p) => p.id === state.accountId)),
    onChoose: (i) => {
      const choice = choices[i];
      if (choice.kind === 'pick') {
        state.accountId = choice.id;
        state.error = null;
        render();
        return;
      }
      if (choice.kind === 'close') { closeSettings(); return; }
      if (!current) { fail('There is no account to change yet.'); return; }
      state = { view: choice.kind, accountId: state.accountId, notice: null, error: null };
      render();
    },
  };
};

/* --- the trophy cabinet --- */

/**
 * Every track record this account has ever taken.
 *
 * Shown newest first, and NONE of them are ever removed - a record somebody else has
 * since beaten is still a record you set, so it stays on the list with the time and
 * the day, marked as no longer standing rather than deleted.
 */
VIEWS.achievements = (panel) => {
  const profile = store.get(state.accountId);
  if (!profile) return backToMenuBecauseItIsGone(panel);

  const won = [...(profile.achievements || [])].reverse();
  panel.appendChild(el('h2', 'panel-title', `${profile.name}: track records`));
  panel.appendChild(el('p', 'panel-sub', won.length
    ? 'Every circuit record this account has taken. They are kept even after somebody '
      + 'else goes quicker - you still set the time.'
    : 'None yet. Set the fastest lap anybody on this computer has done at a circuit '
      + 'and it will appear here.'));

  if (won.length) {
    const list = el('div', 'record-list');
    for (const a of won) {
      const track = TRACKS.find((t) => t.id === a.trackId);
      const standing = store.trackRecord(a.trackId);
      const stillHolds = standing && standing.profileId === profile.id
        && Math.abs(standing.time - a.time) < 1e-9;

      const row = el('div', `record-row${stillHolds ? ' standing' : ''}`);
      const left = el('div', 'record-row-main');
      left.appendChild(el('div', 'record-row-track', track ? track.name : a.trackId));
      /* Say which of the three it is. A backfilled one was worked out from a saved
       * best lap when this was added, so it must not claim to have been watched. */
      let how;
      if (a.backfilled) how = 'From your saved best lap, before records were kept';
      else if (a.previous) {
        how = `Beat ${a.previous.own ? 'their own' : a.previous.name} by `
          + `${(a.previous.time - a.time).toFixed(3)}s`;
      } else how = 'First lap anybody had done here';
      left.appendChild(el('div', 'record-row-when', how));
      row.appendChild(left);

      const right = el('div', 'record-row-side');
      right.appendChild(el('div', 'record-row-time', formatTime(a.time)));
      right.appendChild(el('div', 'record-row-flag',
        stillHolds ? 'STILL STANDS' : `now ${standing ? formatTime(standing.time) : '-'}`));
      row.appendChild(right);
      list.appendChild(row);
    }
    panel.appendChild(list);
  }

  const actions = el('div', 'actions');
  const back = el('div', 'card action-card');
  back.appendChild(el('div', 'card-title', 'Back'));
  back.appendChild(el('div', 'card-desc', 'Return to the settings'));
  actions.appendChild(back);
  panel.appendChild(actions);

  return {
    cards: [back],
    columns: 1,
    hint: 'Enter or Esc to go back',
    onChoose: () => goMenu(),
  };
};

/* --- rename --- */

VIEWS.rename = (panel) => {
  const profile = store.get(state.accountId);
  if (!profile) return backToMenuBecauseItIsGone(panel);

  panel.appendChild(el('h2', 'panel-title', `Rename "${profile.name}"`));
  panel.appendChild(el('p', 'panel-sub',
    'Every best lap, race result and prize point stays exactly where it is - only '
    + 'the name on the front changes.'));

  const name = field('New name', {
    maxLength: MAX_NAME, value: profile.name, placeholder: 'Type a name',
  });
  const password = field('This computer\'s password', {
    type: 'password', maxLength: PASSWORD_MAX,
  });
  panel.appendChild(name.row);
  panel.appendChild(password.row);

  const submit = () => {
    const result = store.renameProfile(profile.id, name.input.value, password.input.value);
    if (!result.ok) { fail(result.error); return; }
    announceChange();
    goMenu(`Renamed to "${result.name}".`);
  };

  wireForm([name.input, password.input], submit);
  const [go, back] = formActions(panel, 'Rename account', 'Keeps all of their records');

  return {
    cards: [go, back],
    columns: 2,
    focusInput: name.input,
    hint: 'Enter to rename · Esc to go back',
    onChoose: (i) => (i === 0 ? submit() : goMenu()),
  };
};

/* --- change the password --- */

VIEWS.password = (panel) => {
  panel.appendChild(el('h2', 'panel-title', 'Change the password'));
  panel.appendChild(el('p', 'panel-sub',
    'This is the password for the whole computer, so changing it changes it for '
    + 'everybody who plays here.'));

  const current = field('Current password', { type: 'password', maxLength: PASSWORD_MAX });
  const next = field('New password', {
    type: 'password', maxLength: PASSWORD_MAX,
    placeholder: `At least ${PASSWORD_MIN} characters`,
  });
  const again = field('Type the new one again', { type: 'password', maxLength: PASSWORD_MAX });
  panel.appendChild(current.row);
  panel.appendChild(next.row);
  panel.appendChild(again.row);

  const submit = () => {
    if (next.input.value !== again.input.value) {
      fail('The two new passwords are not the same.');
      return;
    }
    const result = store.changePassword(current.input.value, next.input.value);
    if (!result.ok) { fail(result.error); return; }
    goMenu('Password changed.');
  };

  wireForm([current.input, next.input, again.input], submit);
  const [go, back] = formActions(panel, 'Change password', 'Takes effect straight away');

  return {
    cards: [go, back],
    columns: 2,
    focusInput: current.input,
    hint: 'Enter to change it · Esc to go back',
    onChoose: (i) => (i === 0 ? submit() : goMenu()),
  };
};

/* --- delete --- */

VIEWS.delete = (panel) => {
  const profile = store.get(state.accountId);
  if (!profile) return backToMenuBecauseItIsGone(panel);

  panel.appendChild(el('h2', 'panel-title', `Delete "${profile.name}"`));
  panel.appendChild(el('p', 'panel-sub',
    'This cannot be undone. Nothing is saved anywhere else, so once it is gone it '
    + 'is gone.'));

  // Spelled out, because a list of what is about to be lost is a fairer warning than
  // the word "everything".
  const c = profile.career;
  const circuits = Object.keys(profile.bestLaps).length;
  const losing = el('div', 'panel-losing');
  const item = (value, label) => {
    const box = el('div', 'losing-item');
    box.appendChild(el('div', 'losing-value', String(value)));
    box.appendChild(el('div', 'losing-label', label));
    losing.appendChild(box);
  };
  item(c.races, c.races === 1 ? 'race' : 'races');
  item(c.wins, c.wins === 1 ? 'win' : 'wins');
  item(c.podiums, c.podiums === 1 ? 'podium' : 'podiums');
  item(circuits, circuits === 1 ? 'best lap' : 'best laps');
  item(profile.prize?.points ?? 0, 'prize points');
  panel.appendChild(losing);

  const password = field('This computer\'s password', {
    type: 'password', maxLength: PASSWORD_MAX,
  });
  panel.appendChild(password.row);

  const submit = () => {
    const result = store.deleteProfile(profile.id, password.input.value);
    if (!result.ok) { fail(result.error); return; }
    announceChange();
    state = {
      view: 'menu', accountId: store.list()[0]?.id || null,
      notice: `"${result.name}" has been deleted.`, error: null,
    };
    render();
  };

  wireForm([password.input], submit);
  const [go, back] = formActions(
    panel, 'Delete for good', 'The password must be right', { danger: true });

  return {
    cards: [go, back],
    columns: 2,
    focusInput: password.input,
    initialFocus: 1,       // start on Cancel, so Enter alone never deletes anybody
    hint: 'Type the password, then choose Delete · Esc to go back',
    onChoose: (i) => (i === 0 ? submit() : goMenu()),
  };
};

/** The account went away while this form was open - deleted from another screen. */
function backToMenuBecauseItIsGone(panel) {
  panel.appendChild(el('h2', 'panel-title', 'That account is no longer here'));
  panel.appendChild(el('p', 'panel-sub', 'It was deleted while this was open.'));

  const actions = el('div', 'actions');
  const back = el('div', 'card action-card');
  back.appendChild(el('div', 'card-title', 'Back to settings'));
  actions.appendChild(back);
  panel.appendChild(actions);

  return { cards: [back], columns: 1, onChoose: () => goMenu() };
}
