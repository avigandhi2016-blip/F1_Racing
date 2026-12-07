/**
 * Championship mode, end to end against the real game. Open tools/weekendFlow.html,
 * or: node tools/runBrowserTest.mjs weekendFlow --timeout 900
 *
 * Drives src/main.js through a whole race weekend and on into the next:
 *   title -> Championship -> name -> driver -> setup -> schedule
 *   -> P1 (driven, restarted from the results, restarted with X, ended with F)
 *   -> P2 -> P3 -> P4 -> qualifying -> starting grid -> the race
 *   -> results -> standings -> round 2's schedule, by itself.
 *
 * Sessions are ended early with the real F key / button, so the field's times come
 * from the game's own fast-forward. The race is run to the flag by the AI (the player
 * car included) without drawing, because nobody is at the keyboard - the point is the
 * flow, the grid and the scoring, which are all the game's own.
 */
import '../src/main.js';
import { Championship } from '../src/championship.js';
import { TRACKS } from '../src/data/tracks.js';
import { TEAMS } from '../src/data/teams.js';
import { PHASE, PHYSICS_DT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';

const FIELD = TEAMS.length * 2;
const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => {
  // Leaving a screen by the home/back gate rejects it on purpose.
  if (!/cancelled|home/.test(String(e.reason))) errors.push(String(e.reason));
});

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}

const tick = () => new Promise((r) => setTimeout(r, 16));
async function frames(n) { for (let i = 0; i < n; i++) await tick(); }
async function until(pred, maxTicks = 600) {
  for (let i = 0; i < maxTicks; i++) {
    if (pred()) return true;
    await tick();
  }
  return false;
}
function keyEvent(type, key) {
  window.dispatchEvent(new KeyboardEvent(type, {
    key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, bubbles: true,
  }));
}
function press(key) { keyEvent('keydown', key); keyEvent('keyup', key); }
const count = (sel) => document.querySelectorAll(sel).length;
const text = (sel) => document.querySelector(sel)?.textContent ?? '';

async function choose(cardSel, title) {
  for (let i = 0; i < 40; i++) {
    const focused = document.querySelector(`${cardSel}.focused`);
    const label = focused?.querySelector('.card-title, .setting-option-name');
    if (label && label.textContent.includes(title)) { press('Enter'); await frames(2); return true; }
    press('ArrowRight');
    await frames(1);
  }
  return false;
}

const inSession = (id) => window.__game.race?.session?.id === id && window.__game.state === 'racing';
const resultsUp = () => count('.session-table .results-row:not(.head)') > 0;

/** Ends the session running now with the F key and waits for its timing sheet. */
async function endSessionWithF() {
  press('f');
  return until(resultsUp, 6000);
}

(async () => {
  const game = window.__game;
  game.weekendAutoAdvance = 2;                       // seconds, rather than twelve
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  game.store.clearChampionship();
  game.store.clearWeekendChampionship();
  // An ordinary season saved alongside, which Championship mode must not touch.
  game.store.saveChampionship(new Championship({ laps: 5 }).toJSON());

  await until(() => count('.device-card') === 2, 300);
  await choose('.device-card', 'Desktop');
  await until(() => count('.mode-card') > 0, 300);
  const tookMode = await choose('.mode-card', 'Championship');
  log(tookMode, 'Championship is a mode on the main menu', 'chose the Championship card');

  await until(() => !!document.querySelector('.name-input'), 300);
  const input = document.querySelector('.name-input');
  input.value = 'Weekend Tester';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  // Team and driver first.
  const driverScreen = await until(() => count('.driver-card') > 0, 300);
  log(driverScreen && count('.event-card') === 0, 'the team and driver are picked first',
    `${count('.driver-card')} driver cards, no single-race/season question`);
  for (let i = 0; i < 60 && !document.querySelector('.driver-card.focused'); i++) press('ArrowRight');
  press('Enter');

  await until(() => !!document.querySelector('.weekend-setup'), 300);
  log(true, 'then the Championship setup', text('.screen-header p'));
  await choose('.setting-option', '3 laps');
  await choose('.setting-option', '1 minute');
  await choose('.card.action-card', 'Start the championship');

  await until(() => count('.weekend-step') === 6, 600);
  log(count('.weekend-step') === 6, 'the weekend schedule: P1, P2, P3, P4, qualifying, race',
    [...document.querySelectorAll('.weekend-step-name')].map((e) => e.textContent).join(' · '));
  const champ = game.championship;
  log(!!champ?.weekend && champ.round === 1 && champ.total === TRACKS.length,
    'a Championship-mode season with every circuit',
    `round ${champ?.round} of ${champ?.total}, first up ${champ?.nextTrackId}`);
  press('Enter');                                    // Go out for P1

  /* --- Practice 1: driven, with a clock --- */
  await until(() => inSession('p1'), 3000);
  const race1 = game.race;
  log(!!race1?.session, 'practice 1 is on track and driveable',
    race1 ? `${race1.cars.length} cars out, ${race1.sessionTimeLeft.toFixed(0)}s on the clock` : 'no session');
  keyEvent('keydown', 'ArrowUp');
  let topSpeed = 0;
  const startX = race1.players[0].vehicle.x, startZ = race1.players[0].vehicle.z;
  for (let i = 0; i < 120; i++) {
    await tick();
    topSpeed = Math.max(topSpeed, race1.players[0].vehicle.speed);
  }
  keyEvent('keyup', 'ArrowUp');
  const drove = Math.hypot(race1.players[0].vehicle.x - startX, race1.players[0].vehicle.z - startZ);
  const bar = document.getElementById('session-bar');
  log(!!bar && !bar.classList.contains('hidden'), 'End session and Restart are on screen',
    bar ? [...bar.children].map((b) => b.textContent).join(' / ') : 'no bar');
  log(race1.sessionTimeLeft < 60 && drove > 5, 'the clock runs and the car drives',
    `${race1.sessionTimeLeft.toFixed(1)}s left; drove ${drove.toFixed(0)} m, up to ${(topSpeed * 3.6).toFixed(0)} km/h`);

  // X restarts the session straight away.
  press('x');
  await until(() => game.race && game.race !== race1 && inSession('p1'), 3000);
  log(game.race !== race1 && game.race.sessionTimeLeft > 59, 'X restarts the session',
    `a fresh session with ${game.race?.sessionTimeLeft.toFixed(1)}s on the clock`);

  // F ends it early; the field runs on to the flag.
  let shown = await endSessionWithF();
  log(shown && count('.session-table .results-row:not(.head)') === FIELD,
    'F ends practice early and the timing sheet follows',
    `${count('.session-table .results-row:not(.head)')} drivers classified`);

  // Restart from the results screen.
  await choose('.card.action-card', 'Restart P1');
  const restarted = await until(() => inSession('p1'), 3000);
  log(restarted, 'practice can be restarted from its results', 'back out for P1');
  shown = await endSessionWithF();
  await choose('.card.action-card', 'Continue');

  /* --- P2, P3, P4 --- */
  for (const id of ['p2', 'p3', 'p4']) {
    const out = await until(() => inSession(id), 3000);
    const done = out && await endSessionWithF();
    log(out && done, `${id.toUpperCase()} runs and shows its results`, `${count('.session-table .results-row:not(.head)')} classified`);
    await choose('.card.action-card', 'Continue');
  }

  /* --- qualifying --- */
  const qOut = await until(() => inSession('q'), 3000);
  log(qOut, 'qualifying follows practice 4',
    `${game.race?.sessionTimeLeft.toFixed(0)}s of qualifying`);
  const qRace = game.race;
  await endSessionWithF();
  const qRows = qRace.sessionResults();
  const sheet = [...document.querySelectorAll('.session-table .results-row:not(.head)')];
  const sheetCodes = sheet.map((r) => r.querySelector('.row-name').textContent);
  const ordered = qRows.every((r, i) => i === 0 || (r.bestLap ?? Infinity) >= (qRows[i - 1].bestLap ?? Infinity));
  log(ordered && sheet.length === FIELD && count('.results-row.pole') === 1,
    'qualifying ranks all drivers by fastest lap, with pole marked',
    `pole ${sheetCodes[0]}; ${qRows.filter((r) => r.bestLap != null).length} of ${FIELD} set a time`);
  await choose('.card.action-card', 'Continue');

  /* --- the grid --- */
  await until(() => count('.grid-slot') > 0, 600);
  const gridNames = [...document.querySelectorAll('.grid-name')].map((e) => e.textContent.replace('  (you)', ''));
  log(gridNames.length === FIELD && gridNames.every((n, i) => n === sheetCodes[i]),
    'the starting grid screen shows the qualifying order', `P1 ${gridNames[0]} … P${FIELD} ${gridNames[FIELD - 1]}`);
  await choose('.card.action-card', 'Start the race');

  const racing = await until(() => game.race && !game.race.session && game.state === 'racing', 3000);
  const race = game.race;
  const matches = racing && race.grid.every((c, i) => c.driver.id === qRows[i].driver.id);
  log(matches, 'the race grid is exactly the qualifying order',
    racing ? `pole ${race.grid[0].driver.code}, you start P${race.players[0].gridPosition}` : 'no race');

  /* --- run the race to the flag, nobody at the keyboard --- */
  game.state = 'fastforward';
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, race.track);
  while (race.phase !== PHASE.FINISHED) {
    const t0 = performance.now();
    while (race.phase !== PHASE.FINISHED && performance.now() - t0 < 50) {
      race.step(PHYSICS_DT, race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race)));
    }
    await tick();
  }
  const resultsShown = await until(() => count('.results-table .results-row:not(.head)') > 0, 2000);
  log(resultsShown, 'the race finishes and the results follow',
    `winner ${text('.results-table .results-row:not(.head) .row-name')}`);
  const scored = Championship.from(game.store.weekendChampionship());
  log(scored?.done === 1, 'the round is scored and saved', `${scored?.done} round done in storage`);
  await choose('.card.action-card', 'Championship points');

  await until(() => !!document.querySelector('.standings-screen'), 1200);
  const driverRows = count('.standings-table.drivers .standings-row:not(.head)');
  log(driverRows === FIELD, 'the standings list every driver with points', `${driverRows} drivers`);

  // No key pressed: it moves on to the next weekend by itself.
  const next = await until(() => count('.weekend-step') === 6, 600);
  log(next && game.championship?.round === 2, 'it moves on to the next weekend automatically',
    `round ${game.championship?.round}: ${text('.screen-header h1')}`);

  const ordinary = Championship.from(game.store.championship());
  log(!!ordinary && !ordinary.weekend && ordinary.laps === 5 && ordinary.done === 0,
    'the ordinary championship is left alone', 'still saved, untouched');

  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  finish();
})().catch((e) => { log(false, 'flow crashed', e.stack || String(e)); finish(); });

function finish() {
  const failed = lines.filter((l) => l.includes('FAIL')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__flowDone = true;
}
