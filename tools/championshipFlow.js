/**
 * Championship flow check, against the real game. Open tools/championshipFlow.html,
 * or headless:
 *   chrome --headless=new --enable-unsafe-swiftshader --window-size=640,360 \
 *          --virtual-time-budget=400000 --dump-dom \
 *          http://127.0.0.1:5173/tools/championshipFlow.html
 *
 * Drives src/main.js itself through title -> who's playing -> championship -> season
 * setup, and stops the moment round 1 is on the grid. It deliberately does NOT race:
 * the scoring is covered headlessly by tools/simulateSeason.mjs, which runs all nine
 * rounds in seconds. What only a browser can prove is that the new screens are wired
 * into the game in the right order and that a season actually starts, so that is all
 * this does - which also means it finishes quickly under software WebGL.
 */
import '../src/main.js';
import { Championship } from '../src/championship.js';
import { TRACKS } from '../src/data/tracks.js';
import { TEAMS } from '../src/data/teams.js';

const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}

/*
 * Waits on a timer rather than on an animation frame. Nothing here needs a rendered
 * frame: the menus are promises over the DOM, and the race is set up synchronously
 * once the last screen resolves. Waiting on a timer keeps the whole run to a couple
 * of seconds even with software WebGL grinding away in the background.
 */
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

/** Walks the highlight along until it lands on a card whose title matches, then Enter. */
async function choose(cardSel, title) {
  for (let i = 0; i < 30; i++) {
    const focused = document.querySelector(`${cardSel}.focused`);
    const label = focused?.querySelector('.card-title, .setting-option-name');
    if (label && label.textContent.includes(title)) { press('Enter'); await frames(2); return true; }
    press('ArrowRight');
    await frames(2);
  }
  return false;
}

(async () => {
  const game = window.__game;

  // Start from nothing saved, so the run is the same every time.
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  game.store.clearChampionship();

  // The device screen comes first. This run is the keyboard one; the touch controls
  // have their own check in tools/mobileFlow.js.
  await until(() => count('.device-card') === 2, 300);
  log(!!game, 'game boots', game ? `state "${game.state}"` : 'window.__game missing');
  const tookDesktop = await choose('.device-card', 'Desktop');
  log(tookDesktop, 'the device screen comes first', 'chose Desktop');

  await until(() => count('.mode-card') > 0, 300);
  press('Enter');                                     // 1 Player

  // Nobody saved: the name box is focused, so type a name.
  await until(() => !!document.querySelector('.name-input'), 300);
  const input = document.querySelector('.name-input');
  input.value = 'Season Tester';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  await until(() => count('.event-card') > 0, 300);
  const offered = count('.event-card');
  log(offered === 2, 'single race or championship is offered',
    `${offered} choices with no season saved`);

  const tookSeason = await choose('.event-card', 'Championship');
  log(tookSeason, 'the championship can be chosen', 'took the championship');

  // Driver select comes next.
  await until(() => count('.driver-card') > 0, 300);
  log(count('.driver-card') === TEAMS.length * 2, 'driver select lists every driver',
    `${count('.driver-card')} driver cards`);
  // Walk past the steering row and the penalty checklist to the first driver.
  for (let i = 0; i < 40 && !document.querySelector('.driver-card.focused'); i++) press('ArrowRight');
  press('Enter');                                     // take a driver

  // Season setup: race length, the calendar, and the start button.
  await until(() => count('.calendar-item') > 0, 300);
  log(count('.calendar-item') === TRACKS.length, 'the season setup shows every round',
    `${count('.calendar-item')} circuits listed`);
  const lengths = count('.setting-option:not(.event-time)');
  log(lengths === 4, 'a season offers 3, 5, 7 and 10 laps but not practice',
    `${lengths} race lengths`);

  const tookThree = await choose('.setting-option', '3 laps');
  const started3 = await choose('.card.action-card', 'Start the season');
  log(tookThree && started3, 'a 3-lap season can be started', 'picked 3 laps, then started');

  // Round 1 on the grid.
  const racing = await until(() => game.race && game.state === 'racing', 3000);
  const race = game.race;
  const champ = game.championship;
  log(racing && !!race, 'round 1 goes racing', race
    ? `${race.cars.length} cars at ${game.track.name}, you are ${race.players[0].driver.code}`
    : 'the race never started');
  if (!race) { finish(); return; }

  log(!!champ && champ.round === 1 && champ.total === TRACKS.length, 'the season knows where it is',
    champ ? `round ${champ.round} of ${champ.total}, ${champ.laps} laps a race` : 'no season on the game');

  // Stops are a team matter now: each car carries its own plan rather than the whole
  // field coming in together on one lap.
  const planned = race.cars.map((car) => car.pitPlan.length);
  log(race.laps === 3 && race.hasPitStops && Math.max(...planned) >= 1,
    'the 3-lap race has pit stops, planned per team',
    `${race.laps} laps, ${Math.min(...planned)}-${Math.max(...planned)} stops across the field`);

  log(champ.nextTrackId === game.track.def.id, 'round 1 is the first circuit on the calendar',
    `${game.track.name} (${champ.nextTrackId})`);

  // The season must already be on disk, so closing the window now loses nothing.
  const saved = Championship.from(game.store.championship());
  log(!!saved && saved.laps === 3 && saved.total === TRACKS.length,
    'the season is saved before a wheel is turned',
    saved ? `${saved.total} rounds of ${saved.laps} laps waiting in storage` : 'nothing saved');

  // And the round indicator should be up on the HUD.
  const hasMessage = game.hud?.messages?.some((m) => m.text?.includes('Round 1'));
  log(!!hasMessage, 'the HUD announces the round',
    hasMessage ? '"Round 1 of 9" shown on screen' : 'no round message');

  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  finish();
})();

function finish() {
  const failed = lines.filter((l) => l.includes('FAIL')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__flowDone = true;
}
