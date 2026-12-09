/**
 * Front-end screens: title, mode select, team and driver select, track select, and
 * the results table (Product Spec sections 5 and 11).
 *
 * Plain DOM over the canvas. Every screen works with the keyboard - arrows to move,
 * Enter to confirm, Escape to go back - because this is a keyboard game, and with
 * the mouse as well for convenience.
 */
import { TEAMS, teamName, driverName, findTeam } from '../data/teams.js';
import { TRACKS } from '../data/tracks.js';
import { solveClosure } from '../track/trackGeometry.js';
import { teamBadgeCanvas, driverPortraitCanvas, f1CarCanvas } from '../render/carModel.js';
import { STEERING_LEVELS, DEFAULT_STEERING_LEVEL } from '../physics/vehicle.js';
import { RACE_LENGTHS, DEFAULT_RACE_LENGTH } from '../race/raceState.js';
import { stopSecondsFor, stopSecondsRange } from '../race/pitStrategy.js';
import { formatTime } from './hud.js';
import {
  MAX_NAME, ordinal, cleanName, PRIZE_COST, podiumPointsFor, rankProfiles,
} from '../profiles.js';
import { customEntry } from '../data/teams.js';
import { CALENDAR } from '../championship.js';
import { PENALTY_TYPES, normalisePenalties } from '../race/penalties.js';
import { EVENT_TIMES, normaliseEventTime } from '../data/eventTimes.js';
import { heatLevelOf } from '../race/temperature.js';
import { controlLabel, classicLabel } from '../input.js';
import { clear, el, header, hint, hideUI, makeSelectable } from './dom.js';
import { driversChampionPanel } from './weekendScreens.js';
import { onSettingsChange } from './settings.js';

export { hideUI };

/* --------------------------- choose a device ----------------------- */

/**
 * The first screen: what are you playing on?
 *
 * Desktop keeps everything as it is - keyboard, and two players if you want one.
 * Mobile swaps the keyboard for on-screen controls and is one player only, because
 * there is one screen and one pair of thumbs.
 *
 * @param suggested 'mobile' or 'desktop' - which one to start highlighted
 * @returns 'desktop' | 'mobile'
 */
export function showDeviceSelect(suggested = 'desktop') {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen device-screen');

    const brand = el('div', 'brand');
    brand.appendChild(el('div', 'brand-mark', 'APEX'));
    brand.appendChild(el('div', 'brand-sub', 'GRAND PRIX'));
    wrap.appendChild(brand);

    wrap.appendChild(header('Choose your device',
      'You can change this any time by coming back to this screen.'));

    const grid = el('div', 'event-grid');
    const options = [
      {
        id: 'desktop', title: 'Desktop',
        desc: 'Keyboard controls. One player, or two on a split screen.',
        keys: 'P1: W A S D + C · P2: arrow keys + Shift',
      },
      {
        id: 'mobile', title: 'Mobile',
        desc: 'On-screen controls for a phone or tablet. One player.',
        keys: 'Choose keyboard keys or arrow buttons next',
      },
    ];

    const cards = options.map((option) => {
      const card = el('div', 'card event-card device-card');
      card.appendChild(el('div', 'card-title', option.title));
      card.appendChild(el('div', 'card-desc', option.desc));
      card.appendChild(el('div', 'card-keys', option.keys));
      grid.appendChild(card);
      return card;
    });
    grid.style.setProperty('--cols', '2');

    wrap.appendChild(grid);
    wrap.appendChild(hint('Tap a card, or use the arrow keys and Enter'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: 2,
      initialFocus: Math.max(0, options.findIndex((o) => o.id === suggested)),
      onChoose: (i) => { teardown(); resolve(options[i].id); },
    });
  });
}

/* ---------------------- choose mobile controls --------------------- */

/** How each touch layout is described on the menus. */
const TOUCH_LAYOUT_KEYS = {
  joystick: 'Left and right arrows on the left · forward, back, brake and camera on the right',
  keyboard: 'Arrow keys on the right · Space to brake and Shift for camera on the left',
};

/**
 * Shown after "Mobile": which on-screen controls to race with.
 *
 * Both drive the car through the same input as the keyboard; they differ only in how
 * the buttons are laid out, so the player can pick whichever suits their hands.
 *
 * @param suggested 'joystick' or 'keyboard' - which one to start highlighted
 * @returns 'keyboard' | 'joystick'
 */
export function showMobileControlsSelect(suggested = 'joystick') {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen device-screen controls-screen');

    const brand = el('div', 'brand');
    brand.appendChild(el('div', 'brand-mark', 'APEX'));
    brand.appendChild(el('div', 'brand-sub', 'GRAND PRIX'));
    wrap.appendChild(brand);

    wrap.appendChild(header('Choose your controls',
      'How the on-screen buttons are laid out. Both drive exactly the same car.'));

    const grid = el('div', 'event-grid');
    const options = [
      {
        id: 'keyboard', title: 'Keyboard',
        desc: 'Keyboard-style keys on screen, laid out like the arrow keys.',
        keys: TOUCH_LAYOUT_KEYS.keyboard,
        preview: ['SHIFT', 'SPACE', '▲', '◀', '▼', '▶'],
      },
      {
        id: 'joystick', title: 'Joystick',
        desc: 'Big round arcade buttons: steer with one thumb, drive with the other.',
        keys: TOUCH_LAYOUT_KEYS.joystick,
        preview: ['◀', '▶', 'CAM', 'BRAKE', '▲', '▼'],
      },
    ];

    const cards = options.map((option) => {
      const card = el('div', `card event-card device-card controls-card controls-${option.id}`);
      const preview = el('div', 'controls-preview');
      const left = el('div', 'controls-preview-side');
      const right = el('div', 'controls-preview-side');
      // The first two sit on the left of the screen, the rest on the right.
      option.preview.forEach((label, i) => {
        (i < 2 ? left : right).appendChild(el('span', 'controls-preview-btn', label));
      });
      preview.appendChild(left);
      preview.appendChild(right);
      card.appendChild(preview);
      card.appendChild(el('div', 'card-title', option.title));
      card.appendChild(el('div', 'card-desc', option.desc));
      card.appendChild(el('div', 'card-keys', option.keys));
      grid.appendChild(card);
      return card;
    });
    grid.style.setProperty('--cols', '2');

    wrap.appendChild(grid);
    wrap.appendChild(hint('Tap a card to choose · change it any time from the device screen'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: 2,
      initialFocus: Math.max(0, options.findIndex((o) => o.id === suggested)),
      onChoose: (i) => { teardown(); resolve(options[i].id); },
    });
  });
}

/* ----------------------------- title ------------------------------- */

/**
 * @param device 'desktop' or 'mobile'
 * @param layout on mobile, which on-screen controls were chosen
 * @returns 1, 2, or the string 'device' to go back and change device
 */
export function showTitle(device = 'desktop', layout = 'joystick') {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen title-screen');

    const brand = el('div', 'brand');
    brand.appendChild(el('div', 'brand-mark', 'APEX'));
    brand.appendChild(el('div', 'brand-sub', 'GRAND PRIX'));
    wrap.appendChild(brand);

    wrap.appendChild(el('p', 'tagline',
      `${TEAMS.length} teams · ${TEAMS.length * 2} cars · ${TRACKS.length} circuits · single races or a full championship`));

    const cards = [];
    const grid = el('div', 'mode-grid');

    // On a phone there is one screen and one pair of thumbs, so mobile is one player.
    const modes = device === 'mobile' ? [
      {
        mode: 1, title: 'Start racing',
        desc: `You against ${TEAMS.length * 2 - 1} AI drivers.`,
        keys: TOUCH_LAYOUT_KEYS[layout] || TOUCH_LAYOUT_KEYS.joystick,
      },
      {
        mode: 'championship', title: 'Championship',
        desc: 'Full race weekends: practice, qualifying, then the race.',
        keys: `All ${TRACKS.length} circuits · chase the world drivers' title`,
      },
      {
        mode: 'mycard', title: 'My Driver Card',
        desc: 'Your own F1 driver card, rated on your real results.',
        keys: 'Team, number, flag and your photo',
      },
      {
        mode: 'rankings', title: 'Rankings',
        desc: 'Every driver with an account, ranked.',
        keys: 'Titles, then wins, podiums and fastest laps',
      },
      {
        mode: 'awards', title: 'Awards',
        desc: 'Track records, and who holds them.',
        keys: 'Every record anybody on this computer has taken',
      },
      {
        mode: 'device', title: 'Change device',
        desc: 'Go back and switch to desktop, or pick other on-screen controls.',
        keys: 'Two-player split screen lives on desktop',
      },
    ] : [
      {
        mode: 1, title: '1 Player',
        desc: `You against ${TEAMS.length * 2 - 1} AI drivers.`,
        keys: `${controlLabel(0, 1)} · ${classicLabel(0, 1)}`,
      },
      {
        mode: 2, title: '2 Players',
        desc: `Split top and bottom, against ${TEAMS.length * 2 - 2} AI drivers.`,
        keys: `P1 ${controlLabel(0, 2)} · P2 ${controlLabel(1, 2)}`
          + ` · classic views on R and Enter`,
      },
      {
        mode: 3, title: '3 Players',
        desc: 'Three columns: P1 left, P3 middle, P2 right.',
        keys: `P3 ${controlLabel(2, 3)}`,
      },
      {
        mode: 4, title: '4 Players',
        desc: 'Quarters: P4 and P1 on top, P3 and P2 below.',
        keys: `P3 ${controlLabel(2, 4)} · P4 ${controlLabel(3, 4)}`,
      },
      {
        mode: 'championship', title: 'Championship',
        desc: 'Full race weekends: four practice sessions, qualifying, then the race.',
        keys: `All ${TRACKS.length} circuits · chase the world drivers' title`,
      },
      {
        mode: 'mycard', title: 'My Driver Card',
        desc: 'Your own F1 driver card, rated on your real results.',
        keys: 'Team, number, flag and your photo',
      },
      {
        mode: 'rankings', title: 'Rankings',
        desc: 'Every driver with an account, ranked.',
        keys: 'Titles, then wins, podiums and fastest laps',
      },
      {
        mode: 'awards', title: 'Awards',
        desc: 'Track records, and who holds them.',
        keys: 'Every record anybody on this computer has taken',
      },
      {
        mode: 'device', title: 'Change device',
        desc: 'Go back and switch to touch controls for a phone or tablet.',
        keys: '',
      },
    ];

    for (const m of modes) {
      const card = el('div', 'card mode-card' + (m.mode === 'device' ? ' quiet-card' : ''));
      card.appendChild(el('div', 'card-title', m.title));
      card.appendChild(el('div', 'card-desc', m.desc));
      if (m.keys) card.appendChild(el('div', 'card-keys', m.keys));
      grid.appendChild(card);
      cards.push(card);
    }
    // Desktop: the four player counts in a row, then Championship, My Driver Card,
    // Rankings and Awards, and the way out underneath.
    const columns = device === 'mobile' ? 2 : 4;
    grid.style.setProperty('--cols', String(columns));
    wrap.appendChild(grid);
    wrap.appendChild(hint(device === 'mobile'
      ? 'Tap a card to choose'
      : 'Arrow keys to choose · Enter to select'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns,
      onChoose: (i) => { teardown(); resolve(modes[i].mode); },
    });
  });
}

/* ----------------------------- rankings ---------------------------- */

/**
 * One card per account on this computer, ranked best first (profiles.js
 * rankProfiles): the place, the name, and the record that earned it.
 */
export function showRankings(store) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen rankings-screen');
    const rows = rankProfiles(store.list());
    wrap.appendChild(header('Rankings', rows.length
      ? `${rows.length} driver${rows.length === 1 ? '' : 's'} with an account. Ranked by `
        + 'championship titles, then race wins, podiums and fastest laps.'
      : 'Nobody has an account yet.'));

    if (!rows.length) {
      wrap.appendChild(el('div', 'storage-warning',
        'Add an account from the "who’s driving" screen and it will be ranked here.'));
    }

    const grid = el('div', 'ranking-grid');
    for (const r of rows) {
      const card = el('div', `ranking-card rank-${Math.min(r.rank, 4)}`);
      const top = el('div', 'ranking-top');
      top.appendChild(el('div', 'ranking-place', ordinal(r.rank)));
      const who = el('div', 'ranking-who');
      who.appendChild(el('div', 'ranking-name', r.profile.name));
      who.appendChild(el('div', 'ranking-sub', r.races
        ? `${r.races} race${r.races === 1 ? '' : 's'}`
          + (r.bestFinish ? ` · best finish ${ordinal(r.bestFinish)}` : '')
        : 'No races yet'));
      top.appendChild(who);
      card.appendChild(top);

      const stats = el('div', 'ranking-stats');
      for (const [label, value] of [
        ['Titles', r.titles], ['Wins', r.wins], ['Podiums', r.podiums],
        ['Fastest laps', r.fastestLaps], ['Track records', r.records],
      ]) {
        const stat = el('div', 'ranking-stat');
        stat.appendChild(el('div', 'ranking-value', String(value)));
        stat.appendChild(el('div', 'ranking-label', label));
        stats.appendChild(stat);
      }
      card.appendChild(stats);
      grid.appendChild(card);
    }
    wrap.appendChild(grid);

    const backCard = el('div', 'card action-card');
    backCard.appendChild(el('div', 'card-title', 'Back'));
    backCard.appendChild(el('div', 'card-desc', 'Return to the menu'));
    const actionsRow = el('div', 'actions');
    actionsRow.appendChild(backCard);
    wrap.appendChild(actionsRow);
    wrap.appendChild(hint('Enter or Esc to go back'));
    ui.appendChild(wrap);

    const teardown = makeSelectable([backCard], {
      columns: 1,
      onChoose: () => { teardown(); resolve(); },
      onCancel: () => { teardown(); resolve(); },
    });
  });
}

/* ------------------------------ awards ----------------------------- */

/**
 * Whose awards to look at, and then all of them.
 *
 * Both halves live on one screen rather than two: with a handful of accounts the
 * picker is a single row, and putting it above the list means you can flick between
 * people and compare without going back and forth.
 *
 * Every award is a track record, so every award has a circuit and a time - and the
 * time is the point of it, which is why it is the biggest thing on the row.
 *
 * @returns nothing; settles when the player is done looking
 */
export function showAwards(store) {
  return new Promise((resolve) => {
    // Which account is being shown. Kept outside the redraw so flicking between
    // people does not lose your place.
    let showing = store.lastUsed(0)?.id || store.list()[0]?.id || null;

    const draw = () => {
      const ui = clear();
      const wrap = el('div', 'screen awards-screen');
      const accounts = store.list();
      const profile = store.get(showing) || accounts[0] || null;
      if (profile) showing = profile.id;

      wrap.appendChild(header('Awards',
        'A track record is the fastest lap anybody on this computer has done at a '
        + 'circuit. They are kept for good - even once somebody goes quicker.'));

      const cards = [];
      const actions = [];

      /* --- whose --- */
      if (accounts.length) {
        const block = el('div', 'setting-block');
        const head = el('div', 'setting-head');
        head.appendChild(el('span', 'setting-title', 'Whose awards?'));
        head.appendChild(el('span', 'setting-note',
          accounts.length > 1 ? 'Pick a name to see what they have won' : ''));
        block.appendChild(head);

        const row = el('div', 'setting-row');
        for (const person of accounts) {
          const count = person.achievements?.length || 0;
          const option = el('div', 'setting-option');
          option.classList.toggle('chosen', person.id === showing);
          option.appendChild(el('div', 'setting-option-name', person.name));
          option.appendChild(el('div', 'setting-option-blurb',
            count ? `${count} award${count === 1 ? '' : 's'}` : 'no awards yet'));
          row.appendChild(option);
          cards.push(option);
          actions.push({ kind: 'show', id: person.id });
        }
        block.appendChild(row);
        wrap.appendChild(block);
      } else {
        wrap.appendChild(el('div', 'storage-warning',
          'There are no accounts on this computer yet. Add one from the '
          + '"who’s driving" screen and any records they take will appear here.'));
      }

      /* --- and what they have won --- */
      const won = [...(profile?.achievements || [])].reverse();
      if (profile && won.length) {
        const list = el('div', 'awards-list');
        for (const a of won) {
          const track = TRACKS.find((t) => t.id === a.trackId);
          const standing = store.trackRecord(a.trackId);
          const stillHolds = standing && standing.profileId === profile.id
            && Math.abs(standing.time - a.time) < 1e-9;

          const row = el('div', `award-card${stillHolds ? ' standing' : ''}`);

          // The car, drawn in code. Painted in the game's own colours rather than a
          // team's: an award belongs to the person, not to whoever they drove for.
          const art = el('div', 'award-art');
          const car = f1CarCanvas(58, stillHolds
            ? { primary: '#ffd34d', secondary: '#fff6d8', accent: '#0b1016' }
            : { primary: '#6d7480', secondary: '#c3c9d2', accent: '#0b1016' });
          car.className = 'award-car';
          art.appendChild(car);
          row.appendChild(art);

          const body = el('div', 'award-body');
          body.appendChild(el('div', 'award-title', track ? track.name : a.trackId));
          body.appendChild(el('div', 'award-sub', track ? track.country : ''));
          body.appendChild(el('div', 'award-how', a.backfilled
            ? 'From a best lap set before records were kept'
            : (a.previous
              ? `Beat ${a.previous.own ? 'their own' : a.previous.name} by `
                + `${(a.previous.time - a.time).toFixed(3)}s`
              : 'The first lap anybody had done here')));
          row.appendChild(body);

          const side = el('div', 'award-side');
          side.appendChild(el('div', 'award-time', formatTime(a.time)));
          side.appendChild(el('div', `award-flag${stillHolds ? ' standing' : ''}`,
            stillHolds ? 'STILL STANDS'
              : `beaten · now ${standing ? formatTime(standing.time) : '-'}`));
          row.appendChild(side);

          list.appendChild(row);
        }
        wrap.appendChild(list);
      } else if (profile) {
        const none = el('div', 'awards-empty');
        const car = f1CarCanvas(90, { primary: '#3a4048', secondary: '#5b636e', accent: '#0b1016' });
        car.className = 'award-car';
        none.appendChild(car);
        none.appendChild(el('div', 'awards-empty-text',
          `${profile.name} has not taken a track record yet. Set the fastest lap `
          + 'anybody here has done at a circuit and it will appear on this page.'));
        wrap.appendChild(none);
      }

      /* --- out --- */
      const backCard = el('div', 'card action-card');
      backCard.appendChild(el('div', 'card-title', 'Back'));
      backCard.appendChild(el('div', 'card-desc', 'Return to the menu'));
      const actionsRow = el('div', 'actions');
      actionsRow.appendChild(backCard);
      wrap.appendChild(actionsRow);
      cards.push(backCard);
      actions.push({ kind: 'back' });

      wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
      ui.appendChild(wrap);

      const teardown = makeSelectable(cards, {
        columns: Math.max(1, accounts.length),
        initialFocus: Math.max(0, actions.findIndex(
          (a) => a.kind === 'show' && a.id === showing)),
        onChoose: (i) => {
          const action = actions[i];
          if (action.kind === 'back') { teardown(); resolve(); return undefined; }
          showing = action.id;
          teardown();
          draw();
          return 'stay';
        },
        onCancel: () => { teardown(); resolve(); },
      });
    };

    draw();
  });
}

/* --------------------------- who's playing ------------------------- */

/**
 * Pick which person is at the keyboard, or add a new one.
 *
 * @param store        ProfileStore
 * @param playerIndex  0 or 1
 * @param takenIds     profiles already claimed by the other player
 * @param options.title / options.subtitle  other wording, for other uses (My Driver Card)
 * @returns the chosen profile
 */
export function showProfileSelect(store, playerIndex, mode, takenIds = [], options = {}) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');

    const who = options.title
      || (mode > 1 ? `Player ${playerIndex + 1}: who's driving?` : "Who's driving?");
    wrap.appendChild(header(who, options.subtitle
      || ('Your steering, your best laps and your results are saved under your name, '
      + 'on this computer only.')));

    // If the browser will not keep anything, say so plainly rather than letting
    // somebody build up a record that quietly disappears.
    if (!store.persistent) {
      const warn = el('div', 'storage-warning',
        'This browser is not letting the game save anything, so players will be '
        + 'forgotten when you close the window. Private browsing usually causes this.');
      wrap.appendChild(warn);
    }

    const grid = el('div', 'profile-grid');
    const cards = [];
    const actions = [];

    for (const profile of store.list()) {
      const claimed = takenIds.includes(profile.id);
      const card = el('div', 'card profile-card' + (claimed ? ' taken' : ''));
      card.appendChild(el('div', 'profile-name', profile.name));

      const c = profile.career;
      const stats = el('div', 'profile-stats');
      const stat = (label, value) => {
        const row = el('div', 'profile-stat');
        row.appendChild(el('span', 'profile-stat-value', String(value)));
        row.appendChild(el('span', 'profile-stat-label', label));
        stats.appendChild(row);
      };
      stat('races', c.races);
      stat('wins', c.wins);
      stat('podiums', c.podiums);
      stat('points', profile.prize?.points ?? 0);
      card.appendChild(stats);

      // Records taken. A count only - the detail lives on the achievements screen.
      const won = profile.achievements?.length || 0;
      if (won) {
        card.appendChild(el('div', 'profile-records',
          `★ ${won} track record${won === 1 ? '' : 's'}`));
      }

      // The prize, when there is one to shout about.
      if (profile.customDriver) {
        card.appendChild(el('div', 'profile-prize',
          `★ ${profile.customDriver.name} is ready to drive`));
      } else if ((profile.prize?.points ?? 0) >= PRIZE_COST) {
        card.appendChild(el('div', 'profile-prize', '★ You have won your own driver!'));
      }

      const circuits = Object.keys(profile.bestLaps).length;
      card.appendChild(el('div', 'card-keys', c.races || circuits
        ? `Best finish ${ordinal(c.bestFinish)} · ${circuits} circuit${circuits === 1 ? '' : 's'} timed`
        : 'No races yet'));

      if (claimed) card.appendChild(el('div', 'taken-flag', 'PLAYING'));
      grid.appendChild(card);
      if (!claimed) {
        cards.push(card);
        actions.push({ kind: 'pick', profile });
      }
    }

    /* --- add a new player --- */
    const addCard = el('div', 'card profile-card add-card');
    addCard.appendChild(el('div', 'profile-name', '+  Add player'));
    addCard.appendChild(el('div', 'card-desc', 'Start a new set of records'));
    const nameBox = el('div', 'name-entry');
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = MAX_NAME;
    input.placeholder = 'Type a name, then Enter';
    input.className = 'name-input';
    nameBox.appendChild(input);
    addCard.appendChild(nameBox);
    grid.appendChild(addCard);
    cards.push(addCard);
    actions.push({ kind: 'add' });

    wrap.appendChild(grid);
    const hintLine = hint(
      'Arrow keys to move · Enter to choose · ⚙ Settings to rename or delete a player');
    wrap.appendChild(hintLine);
    ui.appendChild(wrap);

    const finish = (profile) => {
      teardown();
      unsubscribe();
      store.setLastUsed(playerIndex, profile.id);
      resolve(profile);
    };

    const beginAdd = () => {
      addCard.classList.add('adding');
      input.value = '';
      input.focus();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const profile = store.create(input.value);
        if (profile) finish(profile);
        else input.placeholder = 'Please type a name first';
      } else if (e.key === 'Escape') {
        addCard.classList.remove('adding');
        input.blur();
      }
    });

    /* Renaming and deleting live behind the settings gear, where the password is
     * asked for. This screen only has to notice when one of them has happened and
     * draw itself again, so a name that has just changed is not left stale on the
     * card in front of the person who changed it. */
    const unsubscribe = onSettingsChange(() => {
      teardown();
      unsubscribe();
      showProfileSelect(store, playerIndex, mode, takenIds).then(resolve, reject);
    });

    // Start on whoever played as this player last time.
    const previous = store.lastUsed(playerIndex);
    const startAt = Math.max(0, actions.findIndex(
      (a) => a.kind === 'pick' && previous && a.profile.id === previous.id
    ));

    const teardown = makeSelectable(cards, {
      columns: 3,
      initialFocus: startAt,
      onChoose: (i) => {
        const action = actions[i];
        if (action.kind === 'add') { beginAdd(); return 'stay'; }
        finish(action.profile);
        return undefined;
      },
      onCancel: () => {
        teardown();
        unsubscribe();
        reject(new Error('cancelled'));
      },
    });

    // With nobody saved yet, go straight to typing a name.
    if (!store.list().length) beginAdd();
  });
}

/* ------------------------------ the prize --------------------------- */

/**
 * Offered when somebody has earned 100 prize points: build your own driver.
 *
 * Pick any team, type a name, and you get a seat at that team for your next outing.
 * It can be skipped - the points stay banked, so nothing is lost by saying not now.
 *
 * @returns { name, teamId } or null if they skipped
 */
export function showPrizeScreen(profile) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen prize-screen');

    wrap.appendChild(header(`${profile.name}, you have won a driver!`,
      `${PRIZE_COST} points earned. Spend them on a driver of your own - your name, `
      + 'your team - for your next race, or a whole championship if you start one.'));

    const banner = el('div', 'prize-banner');
    banner.appendChild(el('span', 'prize-star', '★'));
    banner.appendChild(el('span', 'prize-count', String(profile.prize.points)));
    banner.appendChild(el('span', 'prize-word', 'prize points'));
    wrap.appendChild(banner);

    /* --- the name --- */
    const nameBlock = el('div', 'setting-block');
    const nameHead = el('div', 'setting-head');
    nameHead.appendChild(el('span', 'setting-title', 'What is your driver called?'));
    nameHead.appendChild(el('span', 'setting-note', `Up to ${MAX_NAME} letters`));
    nameBlock.appendChild(nameHead);

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = MAX_NAME;
    input.placeholder = 'Type a name';
    input.className = 'name-input prize-name';
    input.value = profile.name;
    nameBlock.appendChild(input);
    wrap.appendChild(nameBlock);

    /* --- the team --- */
    let teamId = TEAMS[0].id;
    const grid = el('div', 'team-grid prize-teams');
    const teamCards = TEAMS.map((team) => {
      const card = el('div', 'team-card prize-team');
      card.style.setProperty('--team', team.primary);
      card.style.setProperty('--team2', team.secondary);
      const badge = teamBadgeCanvas(team, 56);
      badge.className = 'badge';
      card.appendChild(badge);
      card.appendChild(el('div', 'team-name', teamName(team)));
      card.appendChild(el('div', 'card-keys', 'Drive for them'));
      grid.appendChild(card);
      return card;
    });
    wrap.appendChild(grid);

    const paintTeams = () => TEAMS.forEach((team, i) =>
      teamCards[i].classList.toggle('chosen', team.id === teamId));
    paintTeams();

    const actions = el('div', 'actions');
    const makeCard = el('div', 'card action-card');
    makeCard.appendChild(el('div', 'card-title', 'Create my driver'));
    makeCard.appendChild(el('div', 'card-desc', `Spends ${PRIZE_COST} points`));
    const skipCard = el('div', 'card action-card');
    skipCard.appendChild(el('div', 'card-title', 'Not now'));
    skipCard.appendChild(el('div', 'card-desc', 'Keep the points for later'));
    actions.appendChild(makeCard);
    actions.appendChild(skipCard);
    wrap.appendChild(actions);

    const note = el('div', 'hint', 'Pick a team, check the name, then create your driver');
    wrap.appendChild(note);
    ui.appendChild(wrap);

    const allCards = [...teamCards, makeCard, skipCard];
    const finish = (value) => { teardown(); resolve(value); };

    input.addEventListener('keydown', (e) => e.stopPropagation());

    const teardown = makeSelectable(allCards, {
      columns: TEAMS.length,
      initialFocus: 0,
      onChoose: (i) => {
        if (i < teamCards.length) {
          teamId = TEAMS[i].id;
          paintTeams();
          return 'stay';
        }
        if (allCards[i] === skipCard) { finish(null); return undefined; }
        const name = cleanName(input.value);
        if (!name) {
          note.textContent = 'Please type a name for your driver first';
          input.focus();
          return 'stay';
        }
        finish({ name, teamId });
        return undefined;
      },
    });
  });
}

/* ------------------------- single race or season -------------------- */

/**
 * Single race, a fresh championship, or carry on with a saved one.
 *
 * @param saved  a Championship restored from storage, or null
 * @returns 'single' | 'season' | 'resume'
 */
export function showEventSelect(saved = null) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header('What are we racing?',
      `A single race, or a whole championship across all ${TRACKS.length} circuits.`));

    const choices = [];
    const cards = [];
    const grid = el('div', 'event-grid');

    const add = (kind, title, desc, keys) => {
      const card = el('div', 'card event-card');
      card.appendChild(el('div', 'card-title', title));
      card.appendChild(el('div', 'card-desc', desc));
      if (keys) card.appendChild(el('div', 'card-keys', keys));
      grid.appendChild(card);
      cards.push(card);
      choices.push(kind);
    };

    if (saved) {
      const teams = saved.teamStandings();
      const leader = teams[0];
      const next = TRACKS.find((t) => t.id === saved.nextTrackId);
      add('resume', 'Continue the championship',
        `Round ${saved.round} of ${saved.total} is next: ${next ? next.name : 'the next circuit'}`
        + ` (${next ? next.country : ''}).`,
        `${teamName(leader.team)} lead on ${leader.points} points`);
    }

    add('season', saved ? 'Start a new championship' : 'Championship',
      `All ${TRACKS.length} circuits, one after another. Points after every race - `
      + 'the team with the most points at the end wins.',
      '25 points for a win, down to 1 for tenth, plus 1 for the fastest lap');

    add('single', 'Single race',
      'One circuit of your choosing, on its own. Practice laps live here too.',
      'Nothing is carried over between races');

    // One column per card, so what the arrow keys do matches what is on the screen.
    grid.style.setProperty('--cols', String(cards.length));

    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: cards.length,
      onChoose: (i) => { teardown(); resolve(choices[i]); },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/**
 * Sets up a new championship: how long each race is, and a look at the calendar.
 * Practice is deliberately not offered - a season is made of proper races.
 *
 * @returns { laps }
 */
export function showSeasonSetup(profiles = []) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header('The championship',
      `${CALENDAR.length} races, ${TEAMS.length * 2} drivers, ${TEAMS.length} teams. Every race counts.`));

    const lengths = RACE_LENGTHS.filter((r) => !r.practice);
    let laps = lengths.some((r) => r.laps === rememberedLaps)
      ? rememberedLaps : lengths[0].laps;

    const block = el('div', 'setting-block');
    const head = el('div', 'setting-head');
    head.appendChild(el('span', 'setting-title', 'How long is each race?'));
    head.appendChild(el('span', 'setting-note',
      `The same for all ${CALENDAR.length} rounds. Three laps is the quick way through a season.`));
    block.appendChild(head);

    const row = el('div', 'setting-row');
    const lapCards = lengths.map((option) => {
      const card = el('div', 'setting-option');
      card.appendChild(el('div', 'setting-option-name', option.name));
      card.appendChild(el('div', 'setting-option-blurb', option.blurb));
      // A championship race pays a podium exactly as a single race does, so the
      // choice of length is a choice about points here too - nine times over.
      card.appendChild(el('div', 'setting-option-prize',
        `★ ${podiumPointsFor(option.laps)} points for a podium`));
      const stops = option.stops || 0;
      card.appendChild(el('div', 'setting-option-note',
        stops === 1 ? '1 pit stop each' : `${stops} pit stops each`));
      row.appendChild(card);
      return card;
    });
    block.appendChild(row);
    wrap.appendChild(block);

    const paint = () => lengths.forEach((option, i) =>
      lapCards[i].classList.toggle('chosen', option.laps === laps));
    paint();

    let eventTime = normaliseEventTime(
      rememberedEventTime || profiles[0]?.settings.eventTime);
    const times = eventTimeBlock('Every round of the season is raced at this time of day.');
    wrap.appendChild(times.block);
    times.paint(eventTime);

    /* --- the calendar --- */
    const calendar = el('div', 'calendar');
    CALENDAR.forEach((id, i) => {
      const t = TRACKS.find((x) => x.id === id);
      if (!t) return;
      const item = el('div', 'calendar-item');
      item.appendChild(el('span', 'calendar-round', `R${i + 1}`));
      const names = el('span', 'calendar-names');
      names.appendChild(el('span', 'calendar-name', t.name));
      names.appendChild(el('span', 'calendar-country', t.country));
      item.appendChild(names);
      calendar.appendChild(item);
    });
    wrap.appendChild(calendar);

    const startCard = el('div', 'card action-card wide-action');
    startCard.appendChild(el('div', 'card-title', 'Start the season'));
    startCard.appendChild(el('div', 'card-desc',
      `Round 1 is ${TRACKS.find((t) => t.id === CALENDAR[0])?.name || 'the first circuit'}, `
      + `the easiest circuit of the ${CALENDAR.length}.`));
    wrap.appendChild(startCard);

    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);

    const allCards = [...lapCards, ...times.cards, startCard];
    const teardown = makeSelectable(allCards, {
      columns: lapCards.length,
      initialFocus: Math.max(0, lengths.findIndex((r) => r.laps === laps)),
      onChoose: (i) => {
        if (i < lapCards.length) {
          laps = lengths[i].laps;
          rememberedLaps = laps;
          paint();
          return 'stay';
        }
        if (i < lapCards.length + times.cards.length) {
          eventTime = EVENT_TIMES[i - lapCards.length].id;
          rememberedEventTime = eventTime;
          times.paint(eventTime);
          return 'stay';
        }
        teardown();
        resolve({ laps, eventTime });
        return undefined;
      },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/* --------------------------- standings ----------------------------- */

/**
 * The points table between rounds, and the champion once the season is over.
 *
 * Teams first, because the championship is won by a team - the drivers' table sits
 * underneath it.
 *
 * @returns 'next' | 'quit'  (or 'done' on the final screen)
 */
export function showStandings(champ, options = {}) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen standings-screen');

    const teams = champ.teamStandings();
    const drivers = champ.standings();
    const finished = champ.complete;
    const next = finished ? null : TRACKS.find((t) => t.id === champ.nextTrackId);
    const justRaced = options.justRaced
      ? TRACKS.find((t) => t.id === options.justRaced) : null;

    if (finished && champ.weekend) {
      /* Championship mode crowns a driver: the World Drivers' Champion and their
       * team, then every driver's final points, then the constructors. */
      wrap.appendChild(header('World Drivers\' Champion',
        `${champ.total} race weekends done · final standings`));
      wrap.appendChild(driversChampionPanel(drivers[0]));
    } else if (finished) {
      const champTeam = teams[0];
      const champDriver = drivers[0];
      wrap.appendChild(header('Championship won',
        `${champ.total} races done. The team with the most points wins the championship.`));

      const trophy = el('div', 'champion-panel');
      trophy.style.setProperty('--team', champTeam.team.primary);
      const badge = teamBadgeCanvas(champTeam.team, 110);
      badge.className = 'champion-badge';
      trophy.appendChild(badge);
      const text = el('div', 'champion-text');
      text.appendChild(el('div', 'champion-label', 'CONSTRUCTORS CHAMPIONS'));
      text.appendChild(el('div', 'champion-name', teamName(champTeam.team)));
      text.appendChild(el('div', 'champion-points',
        `${champTeam.points} points · ${champTeam.wins} race win${champTeam.wins === 1 ? '' : 's'}`));
      text.appendChild(el('div', 'champion-second',
        `Drivers' champion: ${driverName(champDriver.driver)} `
        + `(${teamName(champDriver.team)}) on ${champDriver.points} points`));
      trophy.appendChild(text);
      wrap.appendChild(trophy);
    } else {
      const title = justRaced
        ? `${justRaced.name} done · round ${champ.done} of ${champ.total}`
        : `Championship · round ${champ.round} of ${champ.total}`;
      wrap.appendChild(header(title, next
        ? `Next race: ${next.name}, ${next.country} · ${champ.laps} laps`
        : 'The season is complete.'));
      if (champ.decided()) {
        wrap.appendChild(el('div', 'decided-note',
          `${teamName(teams[0].team)} cannot be caught - they have already won the championship.`));
      } else if (champ.lastRound) {
        wrap.appendChild(el('div', 'decided-note',
          'Final round: whoever leads after this race wins the championship.'));
      }
    }

    /* --- teams --- */
    const tables = [];
    const teamTable = el('div', 'standings-table teams');
    teamTable.appendChild(standingsHead('Constructors', ['Pos', 'Team', 'Drivers', 'Pts']));
    for (const row of teams) {
      const line = el('div', 'standings-row');
      line.style.setProperty('--team', row.team.primary);
      if (finished && row.rank === 1 && !champ.weekend) line.classList.add('champion');
      line.appendChild(el('div', 's-pos', String(row.rank)));

      const who = el('div', 's-name');
      const badge = teamBadgeCanvas(row.team, 28);
      badge.className = 'row-badge';
      who.appendChild(badge);
      who.appendChild(el('span', null, teamName(row.team)));
      line.appendChild(who);

      line.appendChild(el('div', 's-sub',
        row.drivers.map((d) => `${d.driver.code} ${d.points}`).join(' · ')));

      const pts = el('div', 's-pts');
      pts.appendChild(el('span', 's-total', String(row.points)));
      if (row.gained > 0) pts.appendChild(el('span', 's-gain', `+${row.gained}`));
      line.appendChild(pts);
      teamTable.appendChild(line);
    }
    tables.push(teamTable);

    /* --- drivers --- */
    const driverTable = el('div', 'standings-table drivers');
    driverTable.appendChild(standingsHead('Drivers', ['Pos', 'Driver', 'Team', 'Pts']));
    for (const row of drivers) {
      const line = el('div', 'standings-row');
      line.style.setProperty('--team', row.team.primary);
      if (options.playerDriverIds?.includes(row.driver.id)) line.classList.add('player');
      if (finished && champ.weekend && row.rank === 1) line.classList.add('champion');
      line.appendChild(el('div', 's-pos', String(row.rank)));

      const who = el('div', 's-name');
      const portrait = driverPortraitCanvas(row.team, row.driver, 30);
      portrait.className = 'row-badge';
      who.appendChild(portrait);
      who.appendChild(el('span', null, driverName(row.driver)));
      line.appendChild(who);

      line.appendChild(el('div', 's-sub', teamName(row.team)));

      const pts = el('div', 's-pts');
      pts.appendChild(el('span', 's-total', String(row.points)));
      if (row.gained > 0) pts.appendChild(el('span', 's-gain', `+${row.gained}`));
      line.appendChild(pts);
      driverTable.appendChild(line);
    }
    // Championship mode is a drivers' title, so its table comes first.
    if (champ.weekend) tables.unshift(driverTable); else tables.push(driverTable);
    for (const t of tables) wrap.appendChild(t);

    const actions = el('div', 'actions');
    const cards = [];
    const choices = [];
    // Championship mode rolls on to the next weekend by itself after a short look at
    // the table; the countdown is shown on the button and any key choice beats it.
    const autoSeconds = !finished && champ.weekend ? (options.autoAdvance ?? 12) : 0;
    const buttons = finished
      ? [['Back to the menu', 'quit', 'The season is over - start a new one any time']]
      : [
        [`Next ${champ.weekend ? 'weekend' : 'race'}: ${next ? next.name : 'go'}`, 'next',
          `Round ${champ.round} of ${champ.total} · ${next ? next.country : ''}`],
        ['Stop for now', 'quit', 'The season is saved - carry on next time'],
      ];
    for (const [label, action, desc] of buttons) {
      const b = el('div', 'card action-card');
      b.appendChild(el('div', 'card-title', label));
      b.appendChild(el('div', 'card-desc', desc));
      actions.appendChild(b);
      cards.push(b);
      choices.push(action);
    }
    wrap.appendChild(actions);
    wrap.appendChild(hint('Arrow keys to move · Enter to select'));
    ui.appendChild(wrap);

    let timer = null;
    const teardown = makeSelectable(cards, {
      columns: cards.length,
      onChoose: (i) => { clearInterval(timer); teardown(); resolve(choices[i]); },
    });
    if (autoSeconds > 0) {
      let left = autoSeconds;
      const desc = cards[0].children[cards[0].children.length - 1];
      const base = desc.textContent;
      const show = () => { desc.textContent = `${base} · starts in ${left}s`; };
      show();
      timer = setInterval(() => {
        left--;
        if (!cards[0].isConnected && cards[0].isConnected !== undefined) {
          clearInterval(timer);
          return;
        }
        if (left > 0) { show(); return; }
        clearInterval(timer);
        teardown();
        resolve('next');
      }, 1000);
    }
  });
}

function standingsHead(title, labels) {
  const head = el('div', 'standings-head');
  head.appendChild(el('div', 'standings-title', title));
  const row = el('div', 'standings-row head');
  ['s-pos', 's-name', 's-sub', 's-pts'].forEach((cls, i) => {
    row.appendChild(el('div', cls, labels[i]));
  });
  head.appendChild(row);
  return head;
}

/* ------------------------ team / driver select --------------------- */

/** Remembers each player's steering choice between races. */
const rememberedSteering = [
  DEFAULT_STEERING_LEVEL, DEFAULT_STEERING_LEVEL,
  DEFAULT_STEERING_LEVEL, DEFAULT_STEERING_LEVEL,
];

/**
 * Where each player's half, third or quarter of the screen is, by player count.
 * Must match computeViewports in ui/layout.js - this is only the wording of it.
 */
const WHERE = {
  2: ['top half', 'bottom half'],
  3: ['left column', 'right column', 'middle column'],
  4: ['top right', 'bottom right', 'bottom left', 'top left'],
};

/** Each seat's penalty choices, remembered between races for anyone without an account. */
const rememberedPenalties = [];

/**
 * @param playerIndex 0 or 1
 * @param taken       driver ids already claimed by the other player
 * @returns { teamId, driverId, steering }
 */
export function showDriverSelect(playerIndex, taken, mode, profile = null) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');

    const who = profile ? `${profile.name}: choose your driver`
      : (mode > 1 ? `Player ${playerIndex + 1}` : 'Choose your driver');
    // In a shared race, remind this player which keys are theirs and where on the
    // screen they will be looking - which is the thing everybody forgets.
    // The classic switch only exists for players one and two, so it is only
    // mentioned to the people who have one.
    const classic = classicLabel(playerIndex, mode);
    const seat = mode > 1
      ? `Player ${playerIndex + 1}${WHERE[mode]?.[playerIndex] ? `, ${WHERE[mode][playerIndex]}` : ''}`
        + ` · ${controlLabel(playerIndex, mode)}${classic ? ` · ${classic}` : ''}`
      : `Pick your steering and penalties, then a driver. The ${TEAMS.length * 2 - mode} AI cars take every other driver.`
        + `${classic ? ` ${classic[0].toUpperCase()}${classic.slice(1)}.` : ''}`;
    wrap.appendChild(header(who, seat));

    /* --- steering sensitivity --- */
    let steering = profile?.settings.steering
      || rememberedSteering[playerIndex] || DEFAULT_STEERING_LEVEL;

    const steerBlock = el('div', 'setting-block');
    const steerHead = el('div', 'setting-head');
    steerHead.appendChild(el('span', 'setting-title', 'Steering sensitivity'));
    steerHead.appendChild(el('span', 'setting-note',
      'How sharply the car turns when you hold a steering key'));
    steerBlock.appendChild(steerHead);

    const steerRow = el('div', 'setting-row');
    const steerCards = [];
    for (const level of STEERING_LEVELS) {
      const card = el('div', 'setting-option');
      card.appendChild(el('div', 'setting-option-name', level.name));
      card.appendChild(el('div', 'setting-option-blurb', level.blurb));
      steerRow.appendChild(card);
      steerCards.push(card);
    }
    steerBlock.appendChild(steerRow);
    wrap.appendChild(steerBlock);

    const paintSteering = () => {
      STEERING_LEVELS.forEach((level, i) => {
        steerCards[i].classList.toggle('chosen', level.id === steering);
      });
    };
    paintSteering();

    /* --- race penalties: a checklist, each one switched on or off on its own --- */
    let penalties = normalisePenalties(
      profile?.settings.penalties || rememberedPenalties[playerIndex]);

    const penBlock = el('div', 'setting-block penalty-block');
    const penHead = el('div', 'setting-head');
    penHead.appendChild(el('span', 'setting-title', 'Race Penalties'));
    penHead.appendChild(el('span', 'setting-note',
      'Ticked means the stewards will hand out that penalty to you. Time penalties are added at the flag.'));
    penBlock.appendChild(penHead);

    const penRow = el('div', 'setting-row penalty-row');
    const penBoxes = [];
    const penCards = PENALTY_TYPES.map((type) => {
      const card = el('div', 'setting-option penalty-option');
      card.setAttribute('role', 'checkbox');
      card.setAttribute('data-penalty', type.id);
      const line = el('div', 'penalty-line');
      const tick = el('span', 'penalty-box');
      penBoxes.push(tick);
      line.appendChild(tick);
      line.appendChild(el('span', 'setting-option-name', type.name));
      card.appendChild(line);
      card.appendChild(el('div', 'setting-option-blurb', type.blurb));
      penRow.appendChild(card);
      return card;
    });
    penBlock.appendChild(penRow);
    wrap.appendChild(penBlock);

    const paintPenalties = () => {
      PENALTY_TYPES.forEach((type, i) => {
        const on = !!penalties[type.id];
        penCards[i].classList.toggle('checked', on);
        penCards[i].setAttribute('aria-checked', on ? 'true' : 'false');
        penBoxes[i].textContent = on ? '✓' : '';
      });
    };
    paintPenalties();

    const grid = el('div', 'team-grid');
    const cards = [];
    const options = [];

    /* --- the prize driver, shown only while there is one to use --- */
    const custom = profile?.customDriver || null;
    const customCard = custom ? customEntry(custom) : null;
    if (customCard) {
      const panel = el('div', 'team-card custom-team');
      panel.style.setProperty('--team', customCard.team.primary);
      panel.style.setProperty('--team2', customCard.team.secondary);
      panel.appendChild(el('div', 'custom-flag', 'YOUR PRIZE DRIVER'));

      const badge = teamBadgeCanvas(customCard.team, 64);
      badge.className = 'badge';
      panel.appendChild(badge);
      panel.appendChild(el('div', 'team-name', teamName(customCard.team)));

      const row = el('div', 'driver-row');
      const dCard = el('div', 'driver-card custom-driver');
      const portrait = driverPortraitCanvas(customCard.team, customCard.driver, 92);
      portrait.className = 'portrait';
      dCard.appendChild(portrait);
      const info = el('div', 'driver-info');
      info.appendChild(el('div', 'driver-name', customCard.driver.name));
      info.appendChild(el('div', 'driver-num', `#${customCard.driver.number} · ${customCard.driver.code}`));
      const bars = el('div', 'stat-bars');
      bars.appendChild(statBar('Pace', customCard.driver.skill));
      bars.appendChild(statBar('Consistency', customCard.driver.consistency));
      info.appendChild(bars);
      info.appendChild(el('div', 'card-keys', 'One outing only: this race, or a whole season'));
      dCard.appendChild(info);
      row.appendChild(dCard);
      panel.appendChild(row);
      grid.appendChild(panel);

      cards.push(dCard);
      options.push({
        kind: 'driver', teamId: customCard.team.id,
        driverId: customCard.driver.id, custom,
      });
    }

    for (const team of TEAMS) {
      const teamCard = el('div', 'team-card');
      teamCard.style.setProperty('--team', team.primary);
      teamCard.style.setProperty('--team2', team.secondary);

      const badge = teamBadgeCanvas(team, 64);
      badge.className = 'badge';
      teamCard.appendChild(badge);
      teamCard.appendChild(el('div', 'team-name', teamName(team)));
      /* How quick this team's crew are. It is the one thing that separates the teams
       * in the pits, and it is worth more than a second a stop between the best and
       * the worst - so it belongs where the team is being chosen. */
      const crew = el('div', 'team-crew');
      crew.appendChild(el('span', 'team-crew-label', 'Pit crew'));
      crew.appendChild(el('span', 'team-crew-time', `${stopSecondsFor(team).toFixed(2)}s`));
      if (stopSecondsFor(team) === stopSecondsRange().fastest) {
        crew.appendChild(el('span', 'team-crew-flag', 'FASTEST'));
      }
      teamCard.appendChild(crew);

      const drivers = el('div', 'driver-row');
      for (const driver of team.drivers) {
        const isTaken = taken.includes(driver.id);
        const dCard = el('div', 'driver-card' + (isTaken ? ' taken' : ''));
        const portrait = driverPortraitCanvas(team, driver, 92);
        portrait.className = 'portrait';
        dCard.appendChild(portrait);
        const info = el('div', 'driver-info');
        info.appendChild(el('div', 'driver-name', driverName(driver)));
        // Some teams race without car numbers on show (number: null): give the
        // three-letter code there instead.
        info.appendChild(el('div', 'driver-num',
          driver.number == null ? driver.code : `#${driver.number}`));
        const bars = el('div', 'stat-bars');
        bars.appendChild(statBar('Pace', driver.skill));
        bars.appendChild(statBar('Consistency', driver.consistency));
        info.appendChild(bars);
        dCard.appendChild(info);
        if (isTaken) dCard.appendChild(el('div', 'taken-flag', 'TAKEN'));
        drivers.appendChild(dCard);

        if (!isTaken) {
          cards.push(dCard);
          options.push({ kind: 'driver', teamId: team.id, driverId: driver.id });
        }
      }
      teamCard.appendChild(drivers);
      grid.appendChild(teamCard);
    }

    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);

    // The steering options join the same arrow-key list as the drivers, so there is
    // only ever one way to get around this screen. Choosing one sets the value and
    // stays put; choosing a driver confirms and starts the race.
    const allCards = [...steerCards, ...penCards, ...cards];
    const allOptions = [
      ...STEERING_LEVELS.map((l) => ({ kind: 'steering', id: l.id })),
      ...PENALTY_TYPES.map((t) => ({ kind: 'penalty', id: t.id })),
      ...options,
    ];

    const teardown = makeSelectable(allCards, {
      columns: STEERING_LEVELS.length,
      // Start on the steering setting so it is noticed, already on the current value.
      initialFocus: Math.max(0, STEERING_LEVELS.findIndex((l) => l.id === steering)),
      onChoose: (i) => {
        const choice = allOptions[i];
        if (choice.kind === 'steering') {
          steering = choice.id;
          rememberedSteering[playerIndex] = steering;
          paintSteering();
          return 'stay';
        }
        if (choice.kind === 'penalty') {
          penalties = { ...penalties, [choice.id]: !penalties[choice.id] };
          rememberedPenalties[playerIndex] = penalties;
          paintPenalties();
          return 'stay';
        }
        teardown();
        // The penalties go with the driver: they are saved as the race starts, and
        // only the ones ticked here are enforced in it.
        resolve({ ...choice, steering, penalties: { ...penalties } });
        return undefined;
      },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

function statBar(label, value) {
  const row = el('div', 'stat-row');
  row.appendChild(el('span', 'stat-label', label));
  const track = el('span', 'stat-track');
  const fill = el('span', 'stat-fill');
  // Spread the 0.82-1.0 skill range over the full bar so it reads clearly.
  fill.style.width = `${Math.round(Math.max(0.06, (value - 0.68) / 0.34) * 100)}%`;
  track.appendChild(fill);
  row.appendChild(track);
  return row;
}

/* --------------------------- track select -------------------------- */

/** Remembered between races. */
let rememberedLaps = DEFAULT_RACE_LENGTH;
let rememberedEventTime = null;
/** Whether single races start with a qualifying session (remembered for the session). */
let rememberedQualifying = false;

/**
 * The Day / Evening / Night picker, shared by the single-race and season screens.
 * @returns { block, cards, paint(id) }
 */
function eventTimeBlock(note) {
  const block = el('div', 'setting-block');
  const head = el('div', 'setting-head');
  head.appendChild(el('span', 'setting-title', 'Event time'));
  head.appendChild(el('span', 'setting-note', note));
  block.appendChild(head);
  const row = el('div', 'setting-row');
  const cards = EVENT_TIMES.map((time) => {
    const card = el('div', `setting-option event-time event-${time.id}`);
    card.appendChild(el('div', 'setting-option-name', time.name));
    card.appendChild(el('div', 'setting-option-blurb', time.blurb));
    row.appendChild(card);
    return card;
  });
  block.appendChild(row);
  const paint = (id) => EVENT_TIMES.forEach((time, i) =>
    cards[i].classList.toggle('chosen', time.id === id));
  return { block, cards, paint };
}

/** @returns { trackId, laps } */
export function showTrackSelect(profiles = []) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header('Choose a circuit', 'Ordered from easiest to hardest'));

    /* --- race length --- */
    let laps = profiles[0]?.settings.laps ?? rememberedLaps;
    const lapBlock = el('div', 'setting-block');
    const lapHead = el('div', 'setting-head');
    lapHead.appendChild(el('span', 'setting-title', 'Race length'));
    lapHead.appendChild(el('span', 'setting-note',
      'All except the 5-lap race include a compulsory stop for fresh tyres, and every '
      + 'car makes the same number. A longer race pays more prize points for a podium.'));
    lapBlock.appendChild(lapHead);

    const lapRow = el('div', 'setting-row');
    const lapCards = [];
    for (const option of RACE_LENGTHS) {
      const card = el('div', 'setting-option');
      card.appendChild(el('div', 'setting-option-name', option.name));
      card.appendChild(el('div', 'setting-option-blurb', option.blurb));
      // What a podium here is worth, so the choice is made knowing it. Practice has
      // nobody to finish ahead of, so it pays nothing and says nothing.
      if (!option.practice) {
        card.appendChild(el('div', 'setting-option-prize',
          `★ ${podiumPointsFor(option.laps)} points for a podium`));
        // Read from the race's own strategy code, so the menu can never promise a
        // number of stops the race does not then run.
        const stops = option.stops || 0;
        card.appendChild(el('div', 'setting-option-note',
          stops === 1 ? '1 pit stop each' : `${stops} pit stops each`));
      }
      lapRow.appendChild(card);
      lapCards.push(card);
    }
    lapBlock.appendChild(lapRow);
    wrap.appendChild(lapBlock);

    const paintLaps = () => {
      RACE_LENGTHS.forEach((option, i) => {
        lapCards[i].classList.toggle('chosen', option.laps === laps);
      });
    };
    paintLaps();

    /* --- event time --- */
    let eventTime = normaliseEventTime(
      rememberedEventTime || profiles[0]?.settings.eventTime);
    const times = eventTimeBlock(
      'Lights the whole circuit - the sky, the road, the stands and the cars.');
    wrap.appendChild(times.block);
    times.paint(eventTime);

    /* --- qualifying --- */
    let qualifying = rememberedQualifying;
    const qBlock = el('div', 'setting-block');
    const qHead = el('div', 'setting-head');
    qHead.appendChild(el('span', 'setting-title', 'Qualifying'));
    qHead.appendChild(el('span', 'setting-note',
      'Drive a timed session first: your fastest valid lap decides where you start.'));
    qBlock.appendChild(qHead);
    const qRow = el('div', 'setting-row');
    const qCards = [
      [false, 'Straight to the race', 'The grid is set for you'],
      [true, 'Qualifying first', 'Everyone sets a lap time; fastest starts on pole'],
    ].map(([value, name, blurb]) => {
      const c = el('div', 'setting-option qualifying-option');
      c.appendChild(el('div', 'setting-option-name', name));
      c.appendChild(el('div', 'setting-option-blurb', blurb));
      qRow.appendChild(c);
      return c;
    });
    qBlock.appendChild(qRow);
    wrap.appendChild(qBlock);
    const paintQualifying = () => qCards.forEach((c, i) => c.classList.toggle('chosen', (i === 1) === qualifying));
    paintQualifying();

    const grid = el('div', 'track-grid');
    const cards = [];
    const available = TRACKS;

    available.forEach((t, i) => {
      const card = el('div', 'card track-card');
      const top = el('div', 'track-top');
      top.appendChild(el('div', 'track-index', String(i + 1)));
      const titles = el('div');
      titles.appendChild(el('div', 'card-title', t.name));
      titles.appendChild(el('div', 'track-country', t.country));
      top.appendChild(titles);
      card.appendChild(top);

      card.appendChild(trackThumb(t));

      const diff = el('div', 'difficulty');
      diff.appendChild(el('span', 'diff-label', 'Difficulty'));
      const pips = el('span', 'pips');
      const most = Math.max(...TRACKS.map((x) => x.difficulty));
      for (let d = 0; d < most; d++) {
        pips.appendChild(el('span', 'pip' + (d < t.difficulty ? ' on' : '')));
      }
      diff.appendChild(pips);
      card.appendChild(diff);

      // How hot it runs, which is how fast the engines heat up (race/temperature.js).
      const heat = heatLevelOf(t);
      const heatRow = el('div', `heat-level heat-${t.heat || 'medium'}`);
      heatRow.appendChild(el('span', 'diff-label', 'Heat'));
      heatRow.appendChild(el('span', 'heat-name', heat.name));
      card.appendChild(heatRow);

      card.appendChild(el('div', 'card-desc', t.notes || ''));

      // Each person's own best lap here, so there is something to beat.
      for (const profile of profiles) {
        const best = profile.bestLaps[t.id];
        if (best === undefined) continue;
        const row = el('div', 'best-lap');
        row.appendChild(el('span', 'best-lap-who',
          profiles.length > 1 ? `${profile.name} best` : 'Your best'));
        row.appendChild(el('span', 'best-lap-time', formatTime(best)));
        card.appendChild(row);
      }

      const lapNote = el('div', 'card-keys', '');
      card.appendChild(lapNote);
      card.__lapNote = lapNote;

      grid.appendChild(card);
      cards.push(card);
    });

    // Every circuit card shows the chosen length, so it updates with the setting.
    const paintCards = () => {
      const option = RACE_LENGTHS.find((r) => r.laps === laps) || RACE_LENGTHS[0];
      let note;
      if (option.practice) note = 'Practice · 1 lap on your own';
      else if (option.stops) {
        const stops = option.stops || 0;
        note = `${option.laps} laps · ${stops} pit stop${stops === 1 ? '' : 's'} each`;
      }
      else note = `${option.laps} laps`;
      for (const card of cards) card.__lapNote.textContent = note;
    };
    paintCards();

    if (TRACKS.length < 9) {
      const note = el('div', 'coming-soon');
      note.textContent = `${9 - TRACKS.length} more circuits are on the way — `
        + 'Italy, Belgium, Spain, England, USA, Japan, Canada and Monaco.';
      grid.appendChild(note);
    }

    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to move · Enter to race · Esc to go back'));
    ui.appendChild(wrap);

    // Race length joins the same arrow-key list as the circuits: choosing a length
    // sets it and stays put, choosing a circuit starts the race.
    const allCards = [...lapCards, ...times.cards, ...qCards, ...cards];
    const settingCount = lapCards.length + times.cards.length + qCards.length;
    const teardown = makeSelectable(allCards, {
      columns: RACE_LENGTHS.length,
      initialFocus: Math.max(0, RACE_LENGTHS.findIndex((r) => r.laps === laps)),
      onChoose: (i) => {
        if (i < lapCards.length) {
          laps = RACE_LENGTHS[i].laps;
          rememberedLaps = laps;
          paintLaps();
          paintCards();
          return 'stay';
        }
        if (i >= lapCards.length + times.cards.length && i < settingCount) {
          qualifying = i - lapCards.length - times.cards.length === 1;
          rememberedQualifying = qualifying;
          paintQualifying();
          return 'stay';
        }
        if (i < settingCount) {
          eventTime = EVENT_TIMES[i - lapCards.length].id;
          rememberedEventTime = eventTime;
          times.paint(eventTime);
          return 'stay';
        }
        teardown();
        // A practice lap is on your own: there is nobody to qualify against.
        const practice = RACE_LENGTHS.find((r) => r.laps === laps)?.practice;
        resolve({ trackId: available[i - settingCount].id, laps, eventTime,
          qualifying: qualifying && !practice });
        return undefined;
      },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/** Small drawing of the circuit shape, generated from its own geometry. */
function trackThumb(def) {
  const canvas = document.createElement('canvas');
  canvas.width = 260; canvas.height = 130;
  canvas.className = 'track-thumb';
  const ctx = canvas.getContext('2d');

  // Trace the SOLVED segments, not the authored ones. The closure solver adjusts
  // lengths, radii and angles to make the lap join up, so drawing the raw numbers
  // would show a circuit subtly different from the one you are about to drive.
  const { segments } = solveClosure(def.segments);

  const pts = [];
  let x = 0, z = 0, heading = 0;
  for (const seg of segments) {
    if (seg.s !== undefined) {
      const n = Math.max(1, Math.round(seg.s / 6));
      for (let i = 0; i < n; i++) {
        x += Math.sin(heading) * (seg.s / n);
        z += Math.cos(heading) * (seg.s / n);
        pts.push([x, z]);
      }
    } else {
      const angle = (seg.a * Math.PI) / 180;
      const arc = Math.abs(angle) * seg.r;
      const n = Math.max(2, Math.round(arc / 6));
      for (let i = 0; i < n; i++) {
        heading += angle / n;
        x += Math.sin(heading) * (arc / n);
        z += Math.cos(heading) * (arc / n);
        pts.push([x, z]);
      }
    }
  }
  // Close the loop visually the same way the builder does.
  const [ex, ez] = [pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]];
  pts.forEach((p, i) => {
    const t = i / (pts.length - 1);
    p[0] -= ex * t; p[1] -= ez * t;
  });

  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const pad = 14;
  const scale = Math.min(
    (canvas.width - pad * 2) / Math.max(1, maxX - minX),
    (canvas.height - pad * 2) / Math.max(1, maxZ - minZ)
  );
  const ox = (canvas.width - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = (canvas.height - (maxZ - minZ) * scale) / 2 - minZ * scale;

  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach(([px, pz], i) => {
    const cx = ox + px * scale, cy = oy + pz * scale;
    if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
  });
  ctx.closePath();
  ctx.stroke();

  // Start line marker.
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(ox + pts[0][0] * scale, oy + pts[0][1] * scale, 4.5, 0, 7);
  ctx.fill();
  return canvas;
}

/* --------------------------- results ------------------------------- */

/**
 * Results screen (spec section 11): finishing positions, total race time, fastest
 * lap, average speed, overtake count and spin-off count, in team colours with the
 * original driver portraits.
 */
export function showResults(race, track, options = {}) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen results-screen');

    const results = race.results();
    const fastest = race.fastestLap();

    // In a championship the round has already been scored by the time we get here,
    // so `done` is the race that has just been run.
    const champ = options.championship || null;
    const scored = champ ? champ.results[champ.done - 1] : null;
    const title = race.practice ? 'Practice lap'
      : (champ ? `Round ${champ.done} of ${champ.total}` : 'Race result');
    wrap.appendChild(header(title,
      `${track.name} · ${track.country} · ${race.laps} lap${race.laps === 1 ? '' : 's'}`));

    /* --- how each person did, and whether they beat their own best --- */
    if (options.playerReports?.length) {
      const strip = el('div', 'player-reports');
      for (const report of options.playerReports) {
        const box = el('div', 'player-report' + (report.personalBest ? ' pb' : ''));
        box.appendChild(el('div', 'report-name', report.profile.name));
        const line = el('div', 'report-line');
        if (!race.practice) {
          line.appendChild(el('span', 'report-pos', ordinal(report.position)));
        }
        line.appendChild(el('span', 'report-lap', formatTime(report.bestLap)));
        box.appendChild(line);
        box.appendChild(el('div', 'report-note', report.personalBest
          ? (report.previousBest
            ? `New personal best here, by ${(report.previousBest - report.bestLap).toFixed(3)}s`
            : 'First time round this circuit')
          : `Your best here is ${formatTime(report.previousBest)}`));
        /* The record, if this lap took it. Says the circuit and the time, because an
         * achievement nobody can read the detail of is just a badge. */
        if (report.achievement) {
          const a = report.achievement;
          const box2 = el('div', 'report-record');
          box2.appendChild(el('div', 'record-title', '★ TRACK RECORD'));
          box2.appendChild(el('div', 'record-where',
            `${track.name} · ${formatTime(a.time)}`));
          if (a.previous) {
            const by = a.previous.time - a.time;
            box2.appendChild(el('div', 'record-beat',
              `Beat ${a.previous.own ? 'your own' : a.previous.name + "'s"} `
              + `${formatTime(a.previous.time)} by ${by.toFixed(3)}s`));
          } else {
            box2.appendChild(el('div', 'record-beat', a.backfilled
              ? 'From a best lap set before records were kept'
              : 'The first time anybody has lapped here'));
          }
          box.appendChild(box2);
        }
        if (report.prizeGained) {
          // Worth saying which race length paid it: the same podium is worth four
          // times as much over ten laps as over three, and that is the point of it.
          box.appendChild(el('div', 'report-prize',
            `★ +${report.prizeGained} prize points for a ${race.laps}-lap podium`
            + ` · ${report.prizePoints} of ${PRIZE_COST}`));
        }
        if (report.rating != null && !race.practice) {
          const diff = report.rating - (report.ratingBefore ?? report.rating);
          box.appendChild(el('div', 'report-rating',
            `Driver card rating ${report.rating}`
            + (diff ? ` (${diff > 0 ? '+' : ''}${diff})` : '')));
        }
        const c = report.profile.career;
        box.appendChild(el('div', 'report-career',
          `${c.races} race${c.races === 1 ? '' : 's'} · ${c.wins} win${c.wins === 1 ? '' : 's'} `
          + `· ${c.podiums} podium${c.podiums === 1 ? '' : 's'} · ${c.fastestLaps} fastest lap${c.fastestLaps === 1 ? '' : 's'}`));
        strip.appendChild(box);
      }
      wrap.appendChild(strip);
    }

    const table = el('div', 'results-table' + (scored ? ' scoring' : ''));
    const head = el('div', 'results-row head');
    const columns = [
      ['c-pos', 'Pos'], ['c-driver', 'Driver'], ['c-team', 'Team'],
      ['c-time', 'Race time'], ['c-lap', 'Fastest lap'], ['c-avg', 'Avg speed'],
      ['c-top', 'Top speed'], ['c-stops', 'Stops'], ['c-ot', 'Overtakes'],
      ['c-spin', 'Spins'],
    ];
    if (scored) columns.push(['c-pts', 'Points']);
    for (const [cls, label] of columns) head.appendChild(el('div', cls, label));
    table.appendChild(head);

    const leaderTime = results[0]?.totalTime;

    for (const r of results) {
      const row = el('div', 'results-row' + (r.car.isPlayer ? ' player' : ''));
      row.style.setProperty('--team', r.team.primary);

      row.appendChild(el('div', 'c-pos', String(r.position)));

      const d = el('div', 'c-driver');
      const portrait = driverPortraitCanvas(r.team, r.driver, 40);
      portrait.className = 'row-portrait';
      d.appendChild(portrait);
      const names = el('div');
      names.appendChild(el('div', 'row-name', driverName(r.driver)));
      const sub = el('div', 'row-sub');
      sub.textContent = r.car.isPlayer
        ? (race.mode > 1 ? `PLAYER ${r.car.playerIndex + 1}` : 'YOU')
        : `from P${r.gridPosition}`;
      names.appendChild(sub);
      d.appendChild(names);
      row.appendChild(d);

      row.appendChild(el('div', 'c-team', teamName(r.team)));

      // "+1 lap" only for cars genuinely a lap behind on the road, measured by
      // distance. Going by lap counters instead labels everyone still on their last
      // lap as lapped, which in a short race is almost the whole field.
      const timeText = r.position === 1
        ? formatTime(r.totalTime)
        : (r.lapsDown >= 1
          ? `+${r.lapsDown} lap${r.lapsDown > 1 ? 's' : ''}`
          : `+${(r.totalTime - leaderTime).toFixed(3)}`);
      const timeCell = el('div', 'c-time', timeText);
      if (r.penaltySeconds > 0) {
        const pen = el('span', 'pen-tag', `+${r.penaltySeconds}s pen`);
        pen.title = r.penalties.map((p) => `${p.seconds}s - ${p.reason}`).join('\n');
        timeCell.appendChild(pen);
      }
      row.appendChild(timeCell);

      const lapCell = el('div', 'c-lap', formatTime(r.bestLap));
      if (fastest && fastest === r.car) lapCell.classList.add('purple');
      row.appendChild(lapCell);

      row.appendChild(el('div', 'c-avg', `${r.averageSpeed.toFixed(0)} km/h`));
      row.appendChild(el('div', 'c-top', `${r.topSpeed.toFixed(0)} km/h`));
      row.appendChild(el('div', 'c-stops', String(r.pitStops)));
      row.appendChild(el('div', 'c-ot', String(r.overtakes)));
      row.appendChild(el('div', 'c-spin', String(r.spins)));

      if (scored) {
        const won = scored.points[r.driver.id] || 0;
        const cell = el('div', 'c-pts', won ? `+${won}` : '-');
        if (won) cell.classList.add('scored');
        row.appendChild(cell);
      }

      table.appendChild(row);
    }
    wrap.appendChild(table);

    const actions = el('div', 'actions');
    const cards = [];
    const choices = [];
    // In a championship you cannot re-run a round - the result stands, as it would
    // in a real season. The way on is the points table.
    const buttons = champ ? [
      ['Championship points', 'standings',
        champ.complete ? 'See who won the championship'
          : `Then on to round ${champ.round} of ${champ.total}`],
      ['Watch the replay', 'replay', 'One minute of your best moments'],
      ['Movie', 'movie', 'The whole race, start to finish, in your hands'],
    ] : [
      ['Watch the replay', 'replay', 'One minute of your best moments'],
      ['Movie', 'movie', 'The whole race, start to finish, in your hands'],
      ['Race again', 'again', 'Same circuit, same driver'],
      ['Back to menu', 'menu', 'Pick a new driver or circuit'],
    ];
    for (const [label, action, desc] of buttons) {
      if (action === 'replay' && !options.canReplay) continue;
      // The film is built from the same snapshots as the replay. No snapshots, no
      // film - which only happens if the race was over before it began.
      if (action === 'movie' && !options.canWatchMovie) continue;
      const b = el('div', 'card action-card');
      b.appendChild(el('div', 'card-title', label));
      b.appendChild(el('div', 'card-desc', desc));
      actions.appendChild(b);
      cards.push(b);
      choices.push(action);
    }
    wrap.appendChild(actions);
    wrap.appendChild(hint('Arrow keys to move · Enter to select'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: cards.length,
      onChoose: (i) => { teardown(); resolve(choices[i]); },
    });
  });
}

/* --------------------------- celebration --------------------------- */

/** How long the message sits on screen before the results appear. */
export const CELEBRATION_SECONDS = 3;

/**
 * The moment just after the flag: a message across the race, and confetti if it went
 * well. Sits over the 3D view, so the cars are still there behind it.
 *
 * Deliberately a plain overlay rather than part of the results screen - the point is
 * to have a beat between the racing and the table of numbers.
 *
 * @param kind 'podium' | 'try' | 'champion'
 * @param options.subtitle  a line under the message, e.g. the points earned
 * @returns a promise that settles when the three seconds are up
 */
export function showCelebration(kind, options = {}) {
  const ui = clear();
  // The 3D view stays visible behind it, unlike every other screen.
  ui.classList.add('celebration-layer');

  const wrap = el('div', 'screen celebration');
  const party = kind !== 'try';

  const messages = {
    podium: 'Congrats, you got on the podium!',
    try: 'Good Try. Keep on racing.',
    champion: 'You are the Champions! Congrats',
  };

  if (party) wrap.appendChild(confetti());

  const card = el('div', 'celebration-card' + (party ? ' good' : ''));
  card.appendChild(el('div', 'celebration-icon', party ? '🏆' : '🏁'));
  card.appendChild(el('div', 'celebration-text', messages[kind] || messages.try));
  if (options.subtitle) card.appendChild(el('div', 'celebration-sub', options.subtitle));
  wrap.appendChild(card);
  ui.appendChild(wrap);

  return new Promise((resolve) => {
    setTimeout(() => {
      ui.classList.remove('celebration-layer');
      resolve();
    }, CELEBRATION_SECONDS * 1000);
  });
}

/**
 * Confetti, built in code like everything else here.
 *
 * Sixty pieces, each with its own colour, size, sideways drift and timing, animated
 * by CSS so the browser does the work and the frame rate is not affected. No images
 * and no library.
 */
function confetti(pieces = 60) {
  const field = el('div', 'confetti');
  const colours = ['#ffd34d', '#8ef08e', '#6fc9ff', '#ff8fb0', '#ffffff', '#ff8f6b'];
  for (let i = 0; i < pieces; i++) {
    const bit = el('span', 'confetti-bit');
    const size = 7 + Math.random() * 9;
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.width = `${size}px`;
    bit.style.height = `${size * (0.4 + Math.random() * 0.8)}px`;
    bit.style.background = colours[i % colours.length];
    bit.style.animationDelay = `${Math.random() * 0.9}s`;
    bit.style.animationDuration = `${1.8 + Math.random() * 1.6}s`;
    bit.style.setProperty('--drift', `${(Math.random() - 0.5) * 260}px`);
    bit.style.setProperty('--spin', `${360 + Math.random() * 720}deg`);
    field.appendChild(bit);
  }
  return field;
}

/* ------------------------- simple overlays ------------------------- */

export function showLoading(text) {
  const ui = clear();
  const wrap = el('div', 'screen loading-screen');
  wrap.appendChild(el('div', 'spinner'));
  wrap.appendChild(el('div', 'loading-text', text));
  ui.appendChild(wrap);
}

export function showError(message) {
  const ui = clear();
  const wrap = el('div', 'screen');
  wrap.appendChild(header('Something went wrong', message));
  wrap.appendChild(hint('Reload the page to try again.'));
  ui.appendChild(wrap);
}
