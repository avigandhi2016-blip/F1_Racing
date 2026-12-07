/**
 * My Driver Card: the screens.
 *
 *   account  ->  (first time) team -> number -> country -> picture  ->  the card
 *                (after that)  the card, with team / number / country / picture to edit
 *
 * Every screen works with the arrow keys, Enter and Escape like the rest of the game.
 * The card is drawn by driverCard.js; its statistics are the account's real career.
 */
import { TEAMS, teamName } from '../data/teams.js';
import {
  renderCard, drawPortrait, drawFlag, driverRating, cardStats, cardTier, RATING_WEIGHTS,
  COUNTRIES, findCountry, takenNumbers, NUMBER_MIN, NUMBER_MAX, newCard, loadPhoto,
  readPhotoFile, SKIN_TONES, HAIR_COLOURS, HAIR_STYLES, normaliseLook, AWARD_POINTS, RACES_FULL, TITLES_FULL,
} from '../driverCard.js';
import { teamBadgeCanvas } from '../render/carModel.js';
import { showProfileSelect } from './screens.js';
import { clear, el, header, hint, makeSelectable } from './dom.js';

const cancelled = (e) => e && e.message === 'cancelled';
const teamOf = (card) => TEAMS.find((t) => t.id === card.teamId) || TEAMS[0];

/**
 * The whole feature, from the title screen. Returns when the player backs out.
 */
export async function runDriverCard(store) {
  for (;;) {
    let profile;
    try {
      profile = await showProfileSelect(store, 0, 1, [], {
        title: 'My Driver Card: whose card?',
        subtitle: 'Every account has its own card, rated on its own race results.',
      });
    } catch (e) {
      if (cancelled(e)) return;
      throw e;
    }
    await cardHub(store, profile.id);
  }
}

/** One account's card: made if it is new, then shown, with everything editable. */
export async function cardHub(store, profileId) {
  if (!store.driverCard(profileId)) {
    const made = await createCard(store, profileId);
    if (!made) return;
  }
  for (;;) {
    const action = await showCardView(store, profileId);
    if (action === 'back') return;
    const card = { ...store.driverCard(profileId) };
    try {
      if (action === 'team') card.teamId = await pickTeam(card);
      if (action === 'number') card.number = await pickNumber(store, profileId, card);
      if (action === 'country') card.country = await pickCountry(card);
      if (action === 'picture') Object.assign(card, await pickPicture(card));
      if (!store.saveDriverCard(profileId, card)) saveWarning = SAVE_FAILED;
    } catch (e) {
      if (!cancelled(e)) throw e;               // Escape: nothing changed
    }
  }
}

/** Shown on the card once, after a save the browser's storage refused. */
let saveWarning = '';
const SAVE_FAILED = "That change could not be saved - the browser's storage is full. "
  + 'Try a smaller photo.';

/** The first card: team, number, country and picture, one page each. Esc steps back. */
async function createCard(store, profileId) {
  const card = newCard(store, profileId);
  const steps = [
    async () => { card.teamId = await pickTeam(card, 'Step 1 of 4'); },
    async () => { card.number = await pickNumber(store, profileId, card, 'Step 2 of 4'); },
    async () => { card.country = await pickCountry(card, 'Step 3 of 4'); },
    async () => { Object.assign(card, await pickPicture(card, 'Step 4 of 4')); },
  ];
  for (let i = 0; i < steps.length;) {
    try {
      await steps[i]();
      i++;
    } catch (e) {
      if (!cancelled(e)) throw e;
      if (i === 0) return null;                  // backed out before starting
      i--;
    }
  }
  if (!store.saveDriverCard(profileId, card)) {
    // Keep the card without the photo that would not fit.
    saveWarning = SAVE_FAILED;
    if (!store.saveDriverCard(profileId, { ...card, photo: null })) return null;
  }
  return card;
}

/* ------------------------------ the card ---------------------------- */

/** The card itself, the rating's make-up, and the edit buttons. */
export async function showCardView(store, profileId) {
  const profile = store.get(profileId);
  const card = profile.driverCard;
  const photoImg = await loadPhoto(card.photo);
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen driver-card-screen');
    wrap.appendChild(header(`${profile.name}'s driver card`,
      'Rated from 0 to 100 on your real results. It updates after every race and season.'));
    if (saveWarning) {
      wrap.appendChild(el('div', 'number-note warn', saveWarning));
      saveWarning = '';
    }

    const layout = el('div', 'driver-card-layout');
    const canvas = document.createElement('canvas');
    canvas.className = 'driver-card-canvas';
    renderCard(canvas, { profile, card, photoImg }, 2);
    layout.appendChild(canvas);

    /* --- how the rating is made up --- */
    const side = el('div', 'driver-card-side');
    const { rating, parts } = driverRating(profile);
    const tier = cardTier(rating);
    const top = el('div', 'rating-head');
    top.appendChild(el('div', 'rating-big', String(rating)));
    const words = el('div');
    words.appendChild(el('div', 'rating-title', 'Overall rating'));
    words.appendChild(el('div', 'rating-tier', `${tier.name} card`));
    top.appendChild(words);
    side.appendChild(top);

    const s = cardStats(profile);
    const pct = (n) => (s.races ? `${Math.round((n / s.races) * 100)}%` : '-');
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const lines = [
      ['Races', parts.races, RATING_WEIGHTS.races,
        `${plural(s.races, 'race')} completed · full marks at ${RACES_FULL}`],
      ['Race wins', parts.wins, RATING_WEIGHTS.wins, `${plural(s.wins, 'win')} · ${pct(s.wins)} of races`],
      ['Podiums', parts.podiums, RATING_WEIGHTS.podiums, `${plural(s.podiums, 'podium')} · ${pct(s.podiums)} of races`],
      ['Championships', parts.championships, RATING_WEIGHTS.championships,
        `${plural(s.titles, 'title')} won · full marks at ${TITLES_FULL}`],
      ['Awards', parts.awards, RATING_WEIGHTS.awards,
        `${plural(s.records, 'track record')} · ${plural(s.fastestLaps, 'fastest lap')}`],
    ];
    for (const [label, got, max, note] of lines) {
      const row = el('div', 'rating-part');
      const headRow = el('div', 'rating-part-head');
      headRow.appendChild(el('span', 'rating-part-label', label));
      headRow.appendChild(el('span', 'rating-part-score', `${got.toFixed(1)} / ${max}`));
      row.appendChild(headRow);
      const bar = el('div', 'rating-bar');
      const fill = el('div', 'rating-bar-fill');
      fill.style.width = `${Math.round((got / max) * 100)}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el('div', 'rating-part-note', note));
      side.appendChild(row);
    }
    if (!s.races) {
      side.appendChild(el('div', 'rating-tip',
        'Every card starts low. Race, finish on the podium, win, take track records and '
        + 'championships, and it climbs.'));
    }

    const buttons = [
      ['Change team', 'team', teamName(teamOf(card))],
      ['Change number', 'number', card.number != null ? `#${card.number}` : 'none'],
      ['Change country', 'country', findCountry(card.country)?.name || 'No flag'],
      ['Change picture', 'picture', card.photo ? 'Your photo' : 'Generated driver'],
      ['Back', 'back', 'Choose another account'],
    ];
    const actions = el('div', 'driver-card-actions');
    const cards = buttons.map(([label, , desc]) => {
      const b = el('div', 'card action-card');
      b.appendChild(el('div', 'card-title', label));
      b.appendChild(el('div', 'card-desc', desc));
      actions.appendChild(b);
      return b;
    });
    side.appendChild(actions);
    layout.appendChild(side);
    wrap.appendChild(layout);
    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: 2,
      onChoose: (i) => { teardown(); resolve(buttons[i][1]); },
      onCancel: () => { teardown(); resolve('back'); },
    });
  });
}

/* ------------------------------- team ------------------------------- */

/** Every team, each shown with the suit you would wear. @returns teamId */
export function pickTeam(card, step = '') {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header(`${step ? `${step} · ` : ''}Choose your team`,
      'Your team sets your race suit, its colours, and the badge on your card.'));
    const grid = el('div', 'card-team-grid');
    const cards = TEAMS.map((team) => {
      const c = el('div', 'card card-team' + (team.id === card.teamId ? ' chosen' : ''));
      c.style.setProperty('--team', team.primary);
      const art = document.createElement('canvas');
      art.width = 120; art.height = 120;
      art.className = 'card-team-art';
      const ctx = art.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 0, 120);
      g.addColorStop(0, team.primary);
      g.addColorStop(1, team.accent);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 120, 120);
      drawPortrait(ctx, 10, 6, 100, 114, team, { ...card, photo: null }, null);
      c.appendChild(art);
      const names = el('div', 'card-team-names');
      const badge = teamBadgeCanvas(team, 28);
      badge.className = 'row-badge';
      names.appendChild(badge);
      names.appendChild(el('div', 'card-title', teamName(team)));
      c.appendChild(names);
      const swatches = el('div', 'card-team-swatches');
      for (const col of [team.primary, team.secondary, team.accent]) {
        const sw = el('span', 'swatch');
        sw.style.background = col;
        swatches.appendChild(sw);
      }
      c.appendChild(swatches);
      grid.appendChild(c);
      return c;
    });
    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);
    const teardown = makeSelectable(cards, {
      columns: 4,
      initialFocus: Math.max(0, TEAMS.findIndex((t) => t.id === card.teamId)),
      onChoose: (i) => { teardown(); resolve(TEAMS[i].id); },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/* ------------------------------ number ------------------------------ */

/**
 * 1 to 99. A number on another account's card is shown but cannot be taken - two
 * accounts in one championship never share. Real drivers' numbers can be taken.
 * @returns the number
 */
export function pickNumber(store, profileId, card, step = '') {
  return new Promise((resolve, reject) => {
    const taken = takenNumbers(store, profileId);
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header(`${step ? `${step} · ` : ''}Choose your number`,
      'Shown big on your card. Any number is yours to take, unless another account '
      + 'already has it (those are greyed out).'));
    const note = el('div', 'number-note', card.number != null ? `Current number: #${card.number}` : '');
    wrap.appendChild(note);
    const grid = el('div', 'number-grid');
    const numbers = [];
    const cards = [];
    for (let n = NUMBER_MIN; n <= NUMBER_MAX; n++) {
      const who = taken.get(n);
      const tile = el('div', 'number-tile' + (who ? ' taken' : '') + (n === card.number ? ' chosen' : ''), String(n));
      if (who) tile.title = `Used by ${who}`;
      grid.appendChild(tile);
      cards.push(tile);
      numbers.push(n);
    }
    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);
    const start = numbers.indexOf(card.number);
    const teardown = makeSelectable(cards, {
      columns: 11,
      initialFocus: start >= 0 ? start : 0,
      onChoose: (i) => {
        const n = numbers[i];
        if (taken.has(n)) {
          note.textContent = `#${n} is taken - ${taken.get(n)}'s card already has it. Pick another.`;
          note.classList.add('warn');
          return 'stay';
        }
        teardown();
        resolve(n);
        return undefined;
      },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/* ------------------------------ country ----------------------------- */

/** @returns a country code, or null for no flag */
export function pickCountry(card, step = '') {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header(`${step ? `${step} · ` : ''}Choose your country`,
      'Its flag goes on your card. Optional.'));
    const grid = el('div', 'country-grid');
    const options = [null, ...COUNTRIES.map((c) => c.code)];
    const cards = options.map((code) => {
      const tile = el('div', 'card country-tile' + (code === (card.country ?? null) ? ' chosen' : ''));
      const flag = document.createElement('canvas');
      flag.width = 54; flag.height = 34;
      flag.className = 'country-flag';
      if (code) drawFlag(flag.getContext('2d'), code, 0, 0, 54, 34);
      tile.appendChild(flag);
      tile.appendChild(el('div', 'country-name', code ? findCountry(code).name : 'No flag'));
      grid.appendChild(tile);
      return tile;
    });
    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);
    const teardown = makeSelectable(cards, {
      columns: 6,
      initialFocus: Math.max(0, options.indexOf(card.country ?? null)),
      onChoose: (i) => { teardown(); resolve(options[i]); },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/* ------------------------------ picture ----------------------------- */

/**
 * Your own photo, framed into the team's race suit, or a generated driver.
 * @returns { photo, look }
 */
export function pickPicture(card, step = '') {
  const team = teamOf(card);
  let photo = card.photo ? { ...card.photo } : null;
  const look = normaliseLook(card.look);
  let photoImg = null;
  let focus = 0;
  let message = '';

  return new Promise((resolve, reject) => {
    const draw = async () => {
      photoImg = photo ? await loadPhoto(photo) : null;
      const ui = clear();
      const wrap = el('div', 'screen picture-screen');
      wrap.appendChild(header(`${step ? `${step} · ` : ''}Your picture`,
        'Upload a photo of yourself and it goes on your card exactly as it is. '
        + 'Or use a generated driver.'));

      const layout = el('div', 'picture-layout');
      const preview = document.createElement('canvas');
      preview.width = 250; preview.height = 300;
      preview.className = 'picture-preview';
      const pctx = preview.getContext('2d');
      const g = pctx.createLinearGradient(0, 0, 0, 300);
      g.addColorStop(0, team.primary);
      g.addColorStop(1, team.accent);
      pctx.fillStyle = g;
      pctx.fillRect(0, 0, 250, 300);
      drawPortrait(pctx, 0, 0, 250, 300, team, { look, photo }, photoImg);
      layout.appendChild(preview);

      const controls = el('div', 'picture-controls');
      const cards = [];
      const acts = [];
      const add = (rowEl, label, act, extra = '') => {
        const b = el('div', `card picture-option${extra}`);
        b.appendChild(el('div', 'card-title', label));
        rowEl.appendChild(b);
        cards.push(b);
        acts.push(act);
        return b;
      };

      const photoRow = el('div', 'picture-row');
      add(photoRow, photo ? 'Upload a different photo' : 'Upload a photo', 'upload');
      if (photo) add(photoRow, 'Use a generated driver instead', 'remove');
      controls.appendChild(el('div', 'picture-row-title', 'Photo (optional)'));
      controls.appendChild(photoRow);

      if (photo) {
        controls.appendChild(el('div', 'picture-row-title',
          `Framing · ${Math.round((photo.zoom || 1) * 100)}% - the whole photo fits at 100%`));
        const frame = el('div', 'picture-row');
        for (const [label, act] of [['Zoom in', 'zin'], ['Zoom out', 'zout'], ['Up', 'up'],
          ['Down', 'down'], ['Left', 'left'], ['Right', 'right'], ['Fit whole photo', 'fit']]) {
          add(frame, label, act, ' small');
        }
        controls.appendChild(frame);
      } else {
        controls.appendChild(el('div', 'picture-row-title', 'Generated driver: skin tone'));
        const skin = el('div', 'picture-row');
        SKIN_TONES.forEach((col, i) => {
          const b = add(skin, '', `skin:${i}`, ` swatch-option${look.skin === i ? ' chosen' : ''}`);
          b.style.background = col;
        });
        controls.appendChild(skin);
        controls.appendChild(el('div', 'picture-row-title', 'Hair colour'));
        const hair = el('div', 'picture-row');
        HAIR_COLOURS.forEach((col, i) => {
          const b = add(hair, '', `hair:${i}`, ` swatch-option${look.hair === i ? ' chosen' : ''}`);
          b.style.background = col;
        });
        controls.appendChild(hair);
        controls.appendChild(el('div', 'picture-row-title', 'Hair style'));
        const style = el('div', 'picture-row');
        HAIR_STYLES.forEach((name, i) => {
          add(style, name[0].toUpperCase() + name.slice(1), `style:${i}`,
            ` small${look.style === i ? ' chosen' : ''}`);
        });
        controls.appendChild(style);
      }

      if (message) controls.appendChild(el('div', 'number-note warn', message));
      const doneRow = el('div', 'picture-row');
      add(doneRow, 'Done', 'done', ' action-card');
      controls.appendChild(doneRow);
      layout.appendChild(controls);
      wrap.appendChild(layout);

      // The file picker itself: hidden, opened by the Upload card.
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.id = 'card-photo-input';
      input.className = 'hidden-input';
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        try {
          const read = await readPhotoFile(file);
          photo = { data: read.data, zoom: 1, dx: 0, dy: 0 };
          message = read.original ? ''
            : `Your photo was too large to keep in this browser, so it is stored smaller (${read.width}×${read.height}) - same picture, same proportions.`;
        } catch (e) {
          message = e.message;
        }
        teardown();
        draw();
      });
      wrap.appendChild(input);

      wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
      ui.appendChild(wrap);

      const teardown = makeSelectable(cards, {
        columns: 6,
        initialFocus: Math.min(focus, cards.length - 1),
        onFocusChange: (i) => { focus = i; },
        onChoose: (i) => {
          const act = acts[i];
          if (act === 'done') {
            teardown();
            resolve({ photo, look });
            return undefined;
          }
          if (act === 'upload') { input.click?.(); return 'stay'; }
          if (act === 'remove') photo = null;
          if (photo) {
            if (act === 'zin') photo.zoom = Math.min(5, (photo.zoom || 1) * 1.12);
            if (act === 'zout') photo.zoom = Math.max(0.4, (photo.zoom || 1) / 1.12);
            if (act === 'fit') { photo.zoom = 1; photo.dx = 0; photo.dy = 0; }
            if (act === 'up') photo.dy = (photo.dy || 0) - 0.08;
            if (act === 'down') photo.dy = (photo.dy || 0) + 0.08;
            if (act === 'left') photo.dx = (photo.dx || 0) - 0.08;
            if (act === 'right') photo.dx = (photo.dx || 0) + 0.08;
          }
          const [kind, value] = act.split(':');
          if (value !== undefined) look[kind] = Number(value);
          teardown();
          draw();
          return 'stay';
        },
        onCancel: () => { teardown(); reject(new Error('cancelled')); },
      });
    };
    draw();
  });
}


