/**
 * Screens for Championship mode, where every round is a full race weekend:
 *
 *   setup            new season or carry on, race length, time of day, practice length
 *   weekend schedule what is next this weekend (P1, P2, P3, P4, qualifying, race)
 *   session results  the timing sheet after a practice session or qualifying
 *   starting grid    the grid exactly as qualifying set it, and the start button
 *
 * The points table between rounds, and the drivers' champion at the end, are the
 * ordinary standings screen (screens.js showStandings), which knows about weekends.
 *
 * Same look and the same keys as every other screen: arrows to move, Enter to choose,
 * Escape to go back where there is somewhere to go back to.
 */
import { TEAMS, teamName, driverName } from '../data/teams.js';
import { TRACKS } from '../data/tracks.js';
import { RACE_LENGTHS, SESSIONS } from '../race/raceState.js';
import { EVENT_TIMES, normaliseEventTime, findEventTime } from '../data/eventTimes.js';
import { CALENDAR } from '../championship.js';
import { driverPortraitCanvas, teamBadgeCanvas } from '../render/carModel.js';
import { formatTime } from './hud.js';
import { clear, el, header, hint, makeSelectable } from './dom.js';

/** How long each practice session can be, in minutes of game time. */
export const PRACTICE_LENGTHS = [
  { minutes: 1, name: '1 minute', blurb: 'A couple of laps to learn the corners' },
  { minutes: 2, name: '2 minutes', blurb: 'Time to find a rhythm' },
  { minutes: 4, name: '4 minutes', blurb: 'A proper session, lap after lap' },
];
export const DEFAULT_PRACTICE_MINUTES = 2;

/** The six parts of a weekend, in order, as the schedule shows them. */
export const WEEKEND_STEPS = [...SESSIONS.map((s) => s.id), 'race'];

function trackDef(id) { return TRACKS.find((t) => t.id === id) || null; }

function optionBlock(title, note, options, label) {
  const block = el('div', 'setting-block');
  const head = el('div', 'setting-head');
  head.appendChild(el('span', 'setting-title', title));
  if (note) head.appendChild(el('span', 'setting-note', note));
  block.appendChild(head);
  const row = el('div', 'setting-row');
  const cards = options.map((o) => {
    const card = el('div', 'setting-option');
    const parts = label(o);
    card.appendChild(el('div', 'setting-option-name', parts.name));
    card.appendChild(el('div', 'setting-option-blurb', parts.blurb));
    if (parts.note) card.appendChild(el('div', 'setting-option-note', parts.note));
    if (parts.extraClass) card.classList.add(...parts.extraClass.split(' '));
    row.appendChild(card);
    return card;
  });
  block.appendChild(row);
  return { block, cards };
}

/* ------------------------------- setup ------------------------------ */

/**
 * Championship mode's first page, after the driver is picked: carry on with the saved
 * season, or set up a new one.
 *
 * @param saved  a weekend Championship restored from storage, or null
 * @param profile the player's account, for remembered choices
 * @returns { resume: true } | { laps, eventTime, practiceMinutes }
 */
export function showWeekendSetup(saved = null, profile = null) {
  return new Promise((resolve, reject) => {
    const ui = clear();
    const wrap = el('div', 'screen weekend-setup');
    wrap.appendChild(header('Championship',
      `${CALENDAR.length} race weekends · four practice sessions, qualifying and the race`
      + ` at every one · ${TEAMS.length * 2} drivers chasing the world title`));

    const cards = [];
    let resumeCard = null;
    if (saved && !saved.complete) {
      const next = trackDef(saved.nextTrackId);
      const leader = saved.standings()[0];
      resumeCard = el('div', 'card action-card wide-action resume-card');
      resumeCard.appendChild(el('div', 'card-title', 'Continue the championship'));
      resumeCard.appendChild(el('div', 'card-desc',
        `Round ${saved.round} of ${saved.total}: ${next ? `${next.name}, ${next.country}` : 'next circuit'}`));
      resumeCard.appendChild(el('div', 'card-keys', saved.done > 0
        ? `${driverName(leader.driver)} leads on ${leader.points} points`
        : 'No rounds raced yet'));
      wrap.appendChild(resumeCard);
      cards.push(resumeCard);
    }

    const settings = profile?.settings || {};
    const lengths = RACE_LENGTHS.filter((r) => !r.practice);
    let laps = lengths.some((r) => r.laps === settings.laps) ? settings.laps : lengths[0].laps;
    let eventTime = normaliseEventTime(settings.eventTime);
    let practiceMinutes = DEFAULT_PRACTICE_MINUTES;

    const lapBlock = optionBlock(saved && !saved.complete ? 'Or start a new season: race length' : 'How long is each race?',
      `The same at all ${CALENDAR.length} rounds.`, lengths,
      (o) => ({ name: o.name, blurb: o.blurb,
        note: (o.stops || 0) === 1 ? '1 pit stop each' : `${o.stops || 0} pit stops each` }));
    const practiceBlock = optionBlock('How long is each practice session?',
      'Four sessions before every race. You can end any of them early.', PRACTICE_LENGTHS,
      (o) => ({ name: o.name, blurb: o.blurb }));
    const timeBlock = optionBlock('Time of day', 'Every session and race is run at this time.',
      EVENT_TIMES, (t) => ({ name: t.name, blurb: t.blurb, extraClass: `event-time event-${t.id}` }));
    wrap.appendChild(lapBlock.block);
    wrap.appendChild(practiceBlock.block);
    wrap.appendChild(timeBlock.block);

    const startCard = el('div', 'card action-card wide-action');
    startCard.appendChild(el('div', 'card-title', saved && !saved.complete
      ? 'Start a new championship' : 'Start the championship'));
    startCard.appendChild(el('div', 'card-desc', saved && !saved.complete
      ? 'The saved season is replaced'
      : `Round 1 is ${trackDef(CALENDAR[0])?.name || 'the first circuit'}`));
    wrap.appendChild(startCard);

    const paint = () => {
      lengths.forEach((o, i) => lapBlock.cards[i].classList.toggle('chosen', o.laps === laps));
      PRACTICE_LENGTHS.forEach((o, i) =>
        practiceBlock.cards[i].classList.toggle('chosen', o.minutes === practiceMinutes));
      EVENT_TIMES.forEach((t, i) => timeBlock.cards[i].classList.toggle('chosen', t.id === eventTime));
    };
    paint();

    wrap.appendChild(hint('Arrow keys to move · Enter to choose · Esc to go back'));
    ui.appendChild(wrap);

    const offset = cards.length;
    cards.push(...lapBlock.cards, ...practiceBlock.cards, ...timeBlock.cards, startCard);
    const a = offset;
    const b = a + lapBlock.cards.length;
    const c = b + practiceBlock.cards.length;
    const d = c + timeBlock.cards.length;
    const teardown = makeSelectable(cards, {
      columns: 3,
      onChoose: (i) => {
        if (resumeCard && i === 0) { teardown(); resolve({ resume: true }); return undefined; }
        if (i >= a && i < b) { laps = lengths[i - a].laps; paint(); return 'stay'; }
        if (i >= b && i < c) { practiceMinutes = PRACTICE_LENGTHS[i - b].minutes; paint(); return 'stay'; }
        if (i >= c && i < d) { eventTime = EVENT_TIMES[i - c].id; paint(); return 'stay'; }
        teardown();
        resolve({ laps, eventTime, practiceMinutes });
        return undefined;
      },
      onCancel: () => { teardown(); reject(new Error('cancelled')); },
    });
  });
}

/* ------------------------------ schedule ---------------------------- */

/**
 * The weekend at a glance, before its first session: the circuit, the six parts of
 * the weekend, and the button that sends the player out for P1.
 *
 * @param step  index into WEEKEND_STEPS of what is next
 * @returns 'go' | 'quit'
 */
export function showWeekendSchedule(champ, step = 0) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen weekend-schedule');
    const t = trackDef(champ.nextTrackId);
    wrap.appendChild(header(`Round ${champ.round} of ${champ.total}: ${t ? t.name : ''}`,
      `${t ? t.country : ''} · ${champ.laps}-lap race · ${findEventTime(champ.eventTime).name}`
      + ` · difficulty ${t ? t.difficulty : '?'} of ${TRACKS.length}`));

    const strip = el('div', 'weekend-steps');
    const names = [...SESSIONS.map((s) => s.name), 'Race'];
    names.forEach((name, i) => {
      const box = el('div', 'weekend-step' + (i < step ? ' done' : (i === step ? ' next' : '')));
      box.appendChild(el('div', 'weekend-step-short', i < SESSIONS.length ? SESSIONS[i].short : 'R'));
      box.appendChild(el('div', 'weekend-step-name', name));
      box.appendChild(el('div', 'weekend-step-note', i < 4 ? `${champ.practiceMinutes} min`
        : (i === 4 ? 'Sets the grid' : `${champ.laps} laps`)));
      strip.appendChild(box);
    });
    wrap.appendChild(strip);

    if (champ.done > 0) {
      const top = champ.standings().slice(0, 3);
      wrap.appendChild(el('div', 'decided-note',
        'Leading the championship: ' + top.map((r) => `${r.rank}. ${driverName(r.driver)} ${r.points}`).join(' · ')));
    }

    const actions = el('div', 'actions');
    const go = el('div', 'card action-card wide-action');
    go.appendChild(el('div', 'card-title', `Go out for ${names[step]}`));
    go.appendChild(el('div', 'card-desc', step < 4
      ? 'Learn the circuit. F ends the session early, X restarts it.'
      : 'Your fastest lap sets your grid slot.'));
    const quit = el('div', 'card action-card');
    quit.appendChild(el('div', 'card-title', 'Stop for now'));
    quit.appendChild(el('div', 'card-desc', 'The season is saved'));
    actions.appendChild(go);
    actions.appendChild(quit);
    wrap.appendChild(actions);
    wrap.appendChild(hint('Arrow keys to move · Enter to select'));
    ui.appendChild(wrap);

    const teardown = makeSelectable([go, quit], {
      columns: 2,
      onChoose: (i) => { teardown(); resolve(i === 0 ? 'go' : 'quit'); },
    });
  });
}

/* --------------------------- session results ------------------------ */

/**
 * The timing sheet after a session: everybody, fastest lap first.
 *
 * @param rows   RaceState.sessionResults()
 * @param options.nextLabel  what Continue leads to ("P2", "Qualifying", "the grid")
 * @returns 'continue' | 'restart' | 'quit'
 */
export function showSessionResults(rows, track, session, champ, options = {}) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen results-screen session-results');
    const qualifying = session.kind === 'qualifying';
    const pole = rows[0];
    wrap.appendChild(header(`${session.name} · ${track.name}`,
      `${champ ? `Round ${champ.round} of ${champ.total} · ` : ''}${track.country}`
      + (qualifying && pole?.bestLap != null
        ? ` · pole position: ${driverName(pole.driver)}, ${formatTime(pole.bestLap)}`
        : '')));

    const me = rows.find((r) => r.car.isPlayer);
    if (me) {
      wrap.appendChild(el('div', 'decided-note', me.bestLap != null
        ? `You were P${me.position} with a ${formatTime(me.bestLap)}`
          + (me.position > 1 ? `, ${me.gap.toFixed(3)}s off the top` : ' - fastest of all')
          + (qualifying ? `. You start the race from P${me.position}.` : '.')
        : `No lap time set${qualifying ? ` - you start from P${me.position}.` : '.'}`));
    }

    const table = el('div', 'results-table session-table');
    const head = el('div', 'results-row head');
    [['c-pos', 'Pos'], ['c-driver', 'Driver'], ['c-team', 'Team'],
      ['c-lap', qualifying ? 'Fastest lap' : 'Best lap'], ['c-time', 'Gap'], ['c-ot', 'Laps']]
      .forEach(([cls, label]) => head.appendChild(el('div', cls, label)));
    table.appendChild(head);

    for (const r of rows) {
      const row = el('div', 'results-row' + (r.car.isPlayer ? ' player' : '')
        + (qualifying && r.position === 1 ? ' pole' : ''));
      row.style.setProperty('--team', r.team.primary);
      row.appendChild(el('div', 'c-pos', String(r.position)));
      const d = el('div', 'c-driver');
      const portrait = driverPortraitCanvas(r.team, r.driver, 40);
      portrait.className = 'row-portrait';
      d.appendChild(portrait);
      const names = el('div');
      names.appendChild(el('div', 'row-name', driverName(r.driver)));
      const deleted = r.car.deletedLaps || 0;
      names.appendChild(el('div', 'row-sub', (r.car.isPlayer
        ? (r.car.playerIndex > 0 || options.players > 1 ? `PLAYER ${r.car.playerIndex + 1}` : 'YOU')
        : (qualifying && r.position === 1 ? 'POLE POSITION' : r.driver.code))
        + (deleted ? ` · ${deleted} lap${deleted === 1 ? '' : 's'} deleted` : '')));
      d.appendChild(names);
      row.appendChild(d);
      row.appendChild(el('div', 'c-team', teamName(r.team)));
      const lap = el('div', 'c-lap', r.bestLap != null ? formatTime(r.bestLap) : 'No time');
      if (r.position === 1 && r.bestLap != null) lap.classList.add('purple');
      row.appendChild(lap);
      row.appendChild(el('div', 'c-time', r.position === 1 || r.gap == null
        ? (r.bestLap != null ? '-' : '')
        : `+${r.gap.toFixed(3)}`));
      row.appendChild(el('div', 'c-ot', String(r.laps)));
      table.appendChild(row);
    }
    wrap.appendChild(table);

    const buttons = [
      [`Continue to ${options.nextLabel || 'the next session'}`, 'continue',
        qualifying ? 'The grid is set in this order' : 'These times are kept'],
      [`Restart ${session.short}`, 'restart', 'Run the whole session again'],
      champ ? ['Stop for now', 'quit', 'The season is saved at the last race']
        : ['Back to menu', 'quit', 'Leave without racing'],
    ];
    const actions = el('div', 'actions');
    const cards = buttons.map(([label, , desc]) => {
      const b = el('div', 'card action-card');
      b.appendChild(el('div', 'card-title', label));
      b.appendChild(el('div', 'card-desc', desc));
      actions.appendChild(b);
      return b;
    });
    wrap.appendChild(actions);
    wrap.appendChild(hint('Arrow keys to move · Enter to select'));
    ui.appendChild(wrap);

    const teardown = makeSelectable(cards, {
      columns: cards.length,
      onChoose: (i) => { teardown(); resolve(buttons[i][1]); },
    });
  });
}

/* ---------------------------- starting grid ------------------------- */

/**
 * The race preparation screen: the full grid, two by two, exactly as qualifying set
 * it, with each driver's qualifying lap.
 *
 * @param rows  the qualifying classification (sessionResults), which IS the grid
 * @returns 'start' | 'quit'
 */
export function showStartingGrid(rows, track, champ, options = {}) {
  return new Promise((resolve) => {
    const ui = clear();
    const wrap = el('div', 'screen starting-grid-screen');
    wrap.appendChild(header(`Starting grid · ${track.name}`,
      `${champ ? `Round ${champ.round} of ${champ.total} · ` : ''}${champ ? champ.laps : options.laps} laps · set by qualifying`));

    const grid = el('div', 'starting-grid');
    for (const r of rows) {
      const slot = el('div', 'grid-slot' + (r.position % 2 === 0 ? ' right' : ' left')
        + (r.car.isPlayer ? ' player' : ''));
      slot.style.setProperty('--team', r.team.primary);
      slot.appendChild(el('div', 'grid-pos', `P${r.position}`));
      const portrait = driverPortraitCanvas(r.team, r.driver, 34);
      portrait.className = 'row-badge';
      slot.appendChild(portrait);
      const names = el('div', 'grid-names');
      names.appendChild(el('div', 'grid-name', driverName(r.driver)
        + (r.car.isPlayer ? '  (you)' : '')));
      names.appendChild(el('div', 'grid-team', teamName(r.team)));
      slot.appendChild(names);
      slot.appendChild(el('div', 'grid-time', r.bestLap != null ? formatTime(r.bestLap) : 'No time'));
      grid.appendChild(slot);
    }
    wrap.appendChild(grid);

    const actions = el('div', 'actions');
    const start = el('div', 'card action-card wide-action');
    start.appendChild(el('div', 'card-title', 'Start the race'));
    start.appendChild(el('div', 'card-desc', 'Lights out from the grid above'));
    const quit = el('div', 'card action-card');
    quit.appendChild(el('div', 'card-title', champ ? 'Stop for now' : 'Back to menu'));
    quit.appendChild(el('div', 'card-desc', champ ? 'The season is saved at the last race' : 'Leave without racing'));
    actions.appendChild(start);
    actions.appendChild(quit);
    wrap.appendChild(actions);
    wrap.appendChild(hint('Arrow keys to move · Enter to select'));
    ui.appendChild(wrap);

    const teardown = makeSelectable([start, quit], {
      columns: 2,
      onChoose: (i) => { teardown(); resolve(i === 0 ? 'start' : 'quit'); },
    });
  });
}

/** For the final standings: the drivers' champion's portrait panel. */
export function driversChampionPanel(row) {
  const panel = el('div', 'champion-panel world-champion');
  panel.style.setProperty('--team', row.team.primary);
  const portrait = driverPortraitCanvas(row.team, row.driver, 110);
  portrait.className = 'champion-badge';
  panel.appendChild(portrait);
  const text = el('div', 'champion-text');
  text.appendChild(el('div', 'champion-label', "WORLD DRIVERS' CHAMPION"));
  text.appendChild(el('div', 'champion-name', driverName(row.driver)));
  text.appendChild(el('div', 'champion-points',
    `${teamName(row.team)} · ${row.points} points · ${row.wins} win${row.wins === 1 ? '' : 's'}`));
  panel.appendChild(text);
  // Portrait, then the words, then the team badge at the end of the line.
  const badge = teamBadgeCanvas(row.team, 64);
  badge.className = 'champion-team-badge';
  panel.appendChild(badge);
  return panel;
}

