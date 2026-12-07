/**
 * Qualifying before a single race, end to end against the real game.
 * Open tools/qualifyingFlow.html?p=1 (or 2, 3), or:
 *   node tools/runBrowserTest.mjs qualifyingFlow --query p=2 --timeout 600
 *
 *   title -> N players -> names -> Single race -> drivers -> circuit screen
 *   ("Qualifying first") -> qualifying, driven -> ended early -> timing sheet
 *   -> starting grid -> the race, on exactly that grid -> results -> Race again,
 *   still on the qualifying grid.
 */
import '../src/main.js';
import { TEAMS } from '../src/data/teams.js';
import { PHASE, PHYSICS_DT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';

const FIELD = TEAMS.length * 2;
const players = Math.max(1, Math.min(4, Number(new URLSearchParams(location.search).get('p') || 1)));
const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => {
  if (!/cancelled|home/.test(String(e.reason))) errors.push(String(e.reason));
});

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}
const tick = () => new Promise((r) => setTimeout(r, 16));
async function frames(n) { for (let i = 0; i < n; i++) await tick(); }
async function until(pred, maxTicks = 600) {
  for (let i = 0; i < maxTicks; i++) { if (pred()) return true; await tick(); }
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
function tap(sel, title) {
  for (const card of document.querySelectorAll(sel)) {
    const label = card.querySelector('.card-title, .setting-option-name, .profile-name, .driver-name');
    if (label && label.textContent.includes(title)) {
      card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return card;
    }
  }
  return null;
}
function tapNth(sel, n) {
  const card = document.querySelectorAll(sel)[n];
  card?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return !!card;
}
const inQualifying = () => window.__game.race?.session?.kind === 'qualifying' && window.__game.state === 'racing';
const sheetRows = () => [...document.querySelectorAll('.session-table .results-row:not(.head)')];

async function raceToFlag(race) {
  window.__game.state = 'fastforward';
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, race.track);
  while (race.phase !== PHASE.FINISHED) {
    const t0 = performance.now();
    while (race.phase !== PHASE.FINISHED && performance.now() - t0 < 50) {
      race.step(PHYSICS_DT, race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race)));
    }
    await tick();
  }
}

(async () => {
  const game = window.__game;
  for (const p of [...game.store.list()]) game.store.remove(p.id);

  await until(() => count('.device-card') === 2, 300);
  tap('.device-card', 'Desktop');
  await until(() => count('.mode-card') > 0, 300);
  tap('.mode-card', players === 1 ? '1 Player' : `${players} Players`);
  for (let i = 0; i < players; i++) {
    await until(() => !!document.querySelector('.name-input') || count('.profile-card') > 0, 400);
    const input = document.querySelector('.add-card .name-input') || document.querySelector('.name-input');
    input.value = `Qualifier ${i + 1}`;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await frames(4);
  }
  await until(() => count('.event-card') > 0, 400);
  tap('.event-card', 'Single race');
  for (let i = 0; i < players; i++) {
    await until(() => count('.driver-card') > 0, 400);
    tapNth('.driver-card:not(.taken)', i * 3 + 2);
    await frames(4);
  }

  /* --- the circuit screen: the qualifying choice --- */
  await until(() => count('.track-card') > 0, 600);
  const qOpts = [...document.querySelectorAll('.qualifying-option')];
  log(qOpts.length === 2 && qOpts[0].classList.contains('chosen'),
    'the circuit screen offers qualifying, off by default',
    qOpts.map((o) => o.querySelector('.setting-option-name').textContent).join(' / '));
  tap('.setting-option', '5 laps');
  tap('.qualifying-option', 'Qualifying first');
  await frames(2);
  log(qOpts[1].classList.contains('chosen'), '"Qualifying first" can be chosen', 'chosen');
  tapNth('.track-card', 1);

  /* --- qualifying, driven --- */
  const out = await until(inQualifying, 3000);
  const q = game.race;
  log(out && q.mode === players && q.players.length === players,
    'qualifying is on track with every player driving',
    out ? `${q.track.def.name}: ${q.cars.length} cars, ${players} human, ${q.sessionTimeLeft.toFixed(0)}s on the clock` : 'never started');
  if (!out) { finish(); return; }
  const driveKey = players === 1 ? 'ArrowUp' : 'w';
  const me = q.players[0];
  const x0 = me.vehicle.x, z0 = me.vehicle.z;
  keyEvent('keydown', driveKey);
  await frames(120);
  keyEvent('keyup', driveKey);
  const drove = Math.hypot(me.vehicle.x - x0, me.vehicle.z - z0);
  log(drove > 5, 'the player drives their own car in qualifying', `${drove.toFixed(0)} m, same car and controls`);

  const bar = document.getElementById('session-bar');
  const endBtn = bar?.children[0];
  if (players >= 3) {
    press('f');                                       // player 3 steering: must not end it
    await frames(10);
    log(game.race === q && inQualifying() && endBtn.textContent === 'End session',
      'with 3+ players F steers and the button ends the session', `button: "${endBtn.textContent}"`);
    endBtn.click();
  } else {
    log(endBtn?.textContent === 'End session (F)', 'End session (F) is on screen', endBtn?.textContent);
    press('f');
  }
  const sheetUp = await until(() => sheetRows().length > 0, 6000);
  const rows = q.sessionResults();
  const sheet = sheetRows();
  const header = text('.screen-header p');
  log(sheetUp && sheet.length === FIELD && count('.results-row.pole') === 1 && !/Round/.test(header),
    'the qualifying timing sheet: every driver by fastest lap, pole marked, no championship round',
    `${sheet.length} rows, pole ${rows[0].driver.code} ${rows[0].bestLap?.toFixed(3)}; "${header}"`);
  const sorted = rows.every((r, i) => i === 0 || (r.bestLap ?? Infinity) >= (rows[i - 1].bestLap ?? Infinity));
  log(sorted, 'ranked fastest valid lap first', `${rows.filter((r) => r.bestLap != null).length} of ${FIELD} set a time`);
  tap('.card.action-card', 'Continue');

  /* --- the grid --- */
  await until(() => count('.grid-slot') > 0, 600);
  const gridNames = [...document.querySelectorAll('.grid-name')].map((e) => e.textContent.replace(/\s+\(you\)$/, '').trim());
  const sheetNames = sheet.map((r) => r.querySelector('.row-name').textContent.trim());
  log(gridNames.length === FIELD && gridNames.every((n, i) => n === sheetNames[i]),
    'the starting grid screen follows qualifying', `${text('.screen-header p')}`);
  tap('.card.action-card', 'Start the race');

  const racing = await until(() => game.race && !game.race.session && game.state === 'racing', 3000);
  const race = game.race;
  const exact = racing && race.grid.every((c, i) => c.driver.id === rows[i].driver.id);
  const playerSlots = racing ? race.players.map((p) => p.gridPosition) : [];
  const qualified = rows.map((r, i) => (r.car.isPlayer ? i + 1 : null)).filter(Boolean);
  log(exact && race.laps === 5 && race.mode === players
      && playerSlots.slice().sort((a, b) => a - b).join() === qualified.join(),
    'the race starts on exactly the qualifying grid',
    racing ? `pole ${race.grid[0].driver.code}; players start P${playerSlots.join(', P')} (qualified P${qualified.join(', P')}), ${race.laps} laps` : 'no race');
  log(racing && race.players.every((p) => p.bestLap == null && p.lapTimes.length === 0),
    'qualifying and the race are separate', 'no lap times carried into the race');

  await raceToFlag(race);
  const results = await until(() => count('.results-table .results-row:not(.head)') > 0, 2000);
  log(results, 'the race runs to the flag and the results follow', text('.results-table .results-row:not(.head) .row-name'));
  tap('.card.action-card', 'Race again');
  const again = await until(() => game.race && game.race !== race && game.state === 'racing', 3000);
  log(again && game.race.grid.every((c, i) => c.driver.id === rows[i].driver.id),
    'Race again keeps the qualifying grid', again ? `pole ${game.race.grid[0].driver.code}` : 'no second race');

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
