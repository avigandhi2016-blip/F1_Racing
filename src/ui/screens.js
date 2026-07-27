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
import { teamBadgeCanvas, driverPortraitCanvas } from '../render/carModel.js';
import { STEERING_LEVELS, DEFAULT_STEERING_LEVEL } from '../physics/vehicle.js';
import { RACE_LENGTHS, DEFAULT_RACE_LENGTH } from '../race/raceState.js';
import { formatTime } from './hud.js';

const root = () => document.getElementById('ui');

function clear() {
  const el = root();
  el.innerHTML = '';
  el.classList.remove('hidden');
  return el;
}

export function hideUI() {
  root().classList.add('hidden');
  root().innerHTML = '';
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Wires arrow-key and mouse navigation over a list of cards.
 *
 * onChoose may return the string 'stay' to keep the screen open - used by settings
 * that are adjusted in place rather than confirming and moving on.
 *
 * @returns a teardown function
 */
function makeSelectable(cards, { columns, onChoose, onCancel, onFocusChange, initialFocus = 0 }) {
  let focus = Math.max(0, Math.min(cards.length - 1, initialFocus));
  const apply = () => {
    cards.forEach((c, i) => c.classList.toggle('focused', i === focus));
    cards[focus]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    onFocusChange?.(focus);
  };

  const move = (delta) => {
    focus = (focus + delta + cards.length) % cards.length;
    apply();
  };

  const onKey = (e) => {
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

  return () => window.removeEventListener('keydown', onKey);
}

function header(title, subtitle) {
  const h = el('div', 'screen-header');
  h.appendChild(el('h1', null, title));
  if (subtitle) h.appendChild(el('p', 'subtitle', subtitle));
  return h;
}

function hint(text) {
  return el('div', 'hint', text);
}

/* ----------------------------- title ------------------------------- */

export function showTitle() {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen title-screen');

    const brand = el('div', 'brand');
    brand.appendChild(el('div', 'brand-mark', 'APEX'));
    brand.appendChild(el('div', 'brand-sub', 'GRAND PRIX'));
    wrap.appendChild(brand);

    wrap.appendChild(el('p', 'tagline',
      '7 teams · 14 cars · 9 circuits · 5, 7 or 10 laps · no gimmicks'));

    const cards = [];
    const grid = el('div', 'mode-grid');

    const modes = [
      {
        mode: 1, title: '1 Player',
        desc: 'You against 13 AI drivers.',
        keys: 'Arrow keys to drive · Shift to change camera',
      },
      {
        mode: 2, title: '2 Players',
        desc: 'Split screen, you and a friend against 12 AI drivers.',
        keys: 'P1: WASD + C · P2: Arrow keys + Shift',
      },
    ];

    for (const m of modes) {
      const card = el('div', 'card mode-card');
      card.appendChild(el('div', 'card-title', m.title));
      card.appendChild(el('div', 'card-desc', m.desc));
      card.appendChild(el('div', 'card-keys', m.keys));
      grid.appendChild(card);
      cards.push(card);
    }
    wrap.appendChild(grid);
    wrap.appendChild(hint('Arrow keys to choose · Enter to select'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: 2,
      onChoose: (i) => { teardown(); resolve(modes[i].mode); },
    });
  });
}

/* ------------------------ team / driver select --------------------- */

/** Remembers each player's steering choice between races. */
const rememberedSteering = [DEFAULT_STEERING_LEVEL, DEFAULT_STEERING_LEVEL];

/**
 * @param playerIndex 0 or 1
 * @param taken       driver ids already claimed by the other player
 * @returns { teamId, driverId, steering }
 */
export function showDriverSelect(playerIndex, taken, mode) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');

    const who = mode === 2 ? `Player ${playerIndex + 1}` : 'Choose your driver';
    wrap.appendChild(header(who, mode === 2
      ? 'Pick your steering, then a driver. Player 2 cannot take Player 1\'s driver.'
      : 'Pick your steering, then a driver. The 13 AI cars take every other driver.'));

    /* --- steering sensitivity --- */
    let steering = rememberedSteering[playerIndex] || DEFAULT_STEERING_LEVEL;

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

    const grid = el('div', 'team-grid');
    const cards = [];
    const options = [];

    for (const team of TEAMS) {
      const teamCard = el('div', 'team-card');
      teamCard.style.setProperty('--team', team.primary);
      teamCard.style.setProperty('--team2', team.secondary);

      const badge = teamBadgeCanvas(team, 64);
      badge.className = 'badge';
      teamCard.appendChild(badge);
      teamCard.appendChild(el('div', 'team-name', teamName(team)));

      const drivers = el('div', 'driver-row');
      for (const driver of team.drivers) {
        const isTaken = taken.includes(driver.id);
        const dCard = el('div', 'driver-card' + (isTaken ? ' taken' : ''));
        const portrait = driverPortraitCanvas(team, driver, 92);
        portrait.className = 'portrait';
        dCard.appendChild(portrait);
        const info = el('div', 'driver-info');
        info.appendChild(el('div', 'driver-name', driverName(driver)));
        info.appendChild(el('div', 'driver-num', `#${driver.number}`));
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
    const allCards = [...steerCards, ...cards];
    const allOptions = [
      ...STEERING_LEVELS.map((l) => ({ kind: 'steering', id: l.id })),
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
        teardown();
        resolve({ ...choice, steering });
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

/** @returns { trackId, laps } */
export function showTrackSelect() {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen');
    wrap.appendChild(header('Choose a circuit', 'Ordered from easiest to hardest'));

    /* --- race length --- */
    let laps = rememberedLaps;
    const lapBlock = el('div', 'setting-block');
    const lapHead = el('div', 'setting-head');
    lapHead.appendChild(el('span', 'setting-title', 'Race length'));
    lapHead.appendChild(el('span', 'setting-note',
      'The longer races include a compulsory pit stop for fresh tyres'));
    lapBlock.appendChild(lapHead);

    const lapRow = el('div', 'setting-row');
    const lapCards = [];
    for (const option of RACE_LENGTHS) {
      const card = el('div', 'setting-option');
      card.appendChild(el('div', 'setting-option-name', option.name));
      card.appendChild(el('div', 'setting-option-blurb', option.blurb));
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
      for (let d = 0; d < 9; d++) {
        pips.appendChild(el('span', 'pip' + (d < t.difficulty ? ' on' : '')));
      }
      diff.appendChild(pips);
      card.appendChild(diff);

      card.appendChild(el('div', 'card-desc', t.notes || ''));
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
      else if (option.pitLap) note = `${option.laps} laps · pit stop on lap ${option.pitLap}`;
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
    const allCards = [...lapCards, ...cards];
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
        teardown();
        resolve({ trackId: available[i - lapCards.length].id, laps });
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

    wrap.appendChild(header('Race result', `${track.name} · ${track.country} · ${race.laps} laps`));

    const table = el('div', 'results-table');
    const head = el('div', 'results-row head');
    for (const [cls, label] of [
      ['c-pos', 'Pos'], ['c-driver', 'Driver'], ['c-team', 'Team'],
      ['c-time', 'Race time'], ['c-lap', 'Fastest lap'], ['c-avg', 'Avg speed'],
      ['c-top', 'Top speed'], ['c-ot', 'Overtakes'], ['c-spin', 'Spins'],
    ]) head.appendChild(el('div', cls, label));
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
        ? (race.mode === 2 ? `PLAYER ${r.car.playerIndex + 1}` : 'YOU')
        : `from P${r.gridPosition}`;
      names.appendChild(sub);
      d.appendChild(names);
      row.appendChild(d);

      row.appendChild(el('div', 'c-team', teamName(r.team)));

      const timeText = r.position === 1
        ? formatTime(r.totalTime)
        : (r.car.lapsCompleted < race.laps
          ? `+${race.laps - r.car.lapsCompleted} lap${race.laps - r.car.lapsCompleted > 1 ? 's' : ''}`
          : `+${(r.totalTime - leaderTime).toFixed(3)}`);
      row.appendChild(el('div', 'c-time', timeText));

      const lapCell = el('div', 'c-lap', formatTime(r.bestLap));
      if (fastest && fastest === r.car) lapCell.classList.add('purple');
      row.appendChild(lapCell);

      row.appendChild(el('div', 'c-avg', `${r.averageSpeed.toFixed(0)} km/h`));
      row.appendChild(el('div', 'c-top', `${r.topSpeed.toFixed(0)} km/h`));
      row.appendChild(el('div', 'c-ot', String(r.overtakes)));
      row.appendChild(el('div', 'c-spin', String(r.spins)));

      table.appendChild(row);
    }
    wrap.appendChild(table);

    const actions = el('div', 'actions');
    const cards = [];
    const choices = [];
    const buttons = [
      ['Watch the replay', 'replay', 'One minute of your best moments'],
      ['Race again', 'again', 'Same circuit, same driver'],
      ['Back to menu', 'menu', 'Pick a new driver or circuit'],
    ];
    for (const [label, action, desc] of buttons) {
      if (action === 'replay' && !options.canReplay) continue;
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
