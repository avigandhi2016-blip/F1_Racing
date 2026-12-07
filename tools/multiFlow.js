/**
 * Three and four player races, against the real game.
 *
 *   node tools/runBrowserTest.mjs multiFlow            (four quarters)
 *   node tools/runBrowserTest.mjs multiFlow --query p=3 (three columns)
 *
 * Takes the game through the menus with the right number of people, then checks the
 * two things that can only really be checked once a race is running: that each player
 * is looking at the part of the screen they were promised, and that each set of keys
 * drives that player's car and nobody else's.
 *
 * The keys are pressed as real keyboard events on the window, so this goes through the
 * same path a person's fingers do.
 */
import '../src/main.js';
import { viewportSize } from '../src/ui/layout.js';
import { PLAYER_KEYS } from '../src/input.js';
import { TEAMS } from '../src/data/teams.js';

const players = Math.max(3, Math.min(4, Number(new URLSearchParams(location.search).get('p') || 4)));

const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}

const tick = () => new Promise((r) => setTimeout(r, 16));
async function ticks(n) { for (let i = 0; i < n; i++) await tick(); }
async function until(pred, max = 900) {
  for (let i = 0; i < max; i++) {
    if (pred()) return true;
    await tick();
  }
  return false;
}

const count = (sel) => document.querySelectorAll(sel).length;

function tapCard(sel, title) {
  for (const card of document.querySelectorAll(sel)) {
    const label = card.querySelector('.card-title, .profile-name, .driver-name');
    if (label && label.textContent.includes(title)) {
      card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return true;
    }
  }
  return false;
}
const tapNth = (sel, n) => {
  const el = document.querySelectorAll(sel)[n];
  if (el) el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return !!el;
};

/** A real keyboard event on the window, the way a finger produces one. */
function key(type, k) {
  window.dispatchEvent(new KeyboardEvent(type, {
    key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, bubbles: true,
  }));
}

(async () => {
  const game = window.__game;
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  game.store.clearChampionship();

  await until(() => count('.device-card') === 2, 400);
  tapCard('.device-card', 'Desktop');

  await until(() => count('.mode-card') > 0, 400);
  const picked = tapCard('.mode-card', `${players} Players`);
  log(picked, `${players} players can be chosen`, `took the ${players}-player card`);

  /* --- one profile and one driver each --- */
  for (let i = 0; i < players; i++) {
    await until(() => !!document.querySelector('.name-input') || count('.profile-card') > 0, 400);
    const input = document.querySelector('.add-card .name-input');
    if (input) {
      input.value = `Driver ${i + 1}`;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    } else {
      tapNth('.profile-card', i);
    }
    await ticks(4);
  }
  log(game.store.list().length === players, 'a profile each', `${game.store.list().length} players saved`);

  await until(() => count('.event-card') > 0, 400);
  tapCard('.event-card', 'Single race');

  for (let i = 0; i < players; i++) {
    await until(() => count('.driver-card') > 0, 400);
    // A different driver each, so nobody is fighting over a car.
    tapNth('.driver-card:not(.taken)', i * 2);
    await ticks(4);
  }

  await until(() => count('.track-card') > 0, 600);
  tapNth('.track-card', 0);

  const racing = await until(() => game.race && game.state === 'racing', 3000);
  const race = game.race;
  log(racing && race?.mode === players, `a ${players}-player race starts`,
    race ? `mode ${race.mode}, ${race.players.length} human cars, ${race.cars.length} on the grid`
      : 'the race never started');
  if (!race) { finish(); return; }

  log(race.players.length === players && race.cars.length === TEAMS.length * 2,
    'the grid is still full', `${players} human, ${TEAMS.length * 2 - players} AI`);

  /* --- everybody is looking where they were told they would be --- */
  const vps = game.computeViewports(players);
  const view = viewportSize();
  const where = players === 4
    ? ['top right', 'bottom right', 'bottom left', 'top left']
    : ['left', 'right', 'middle'];
  // Judged on the middle of each pane, which is right whatever odd number of pixels
  // the window happens to be.
  const corner = (vp) => (players === 4
    ? `${vp.y + vp.h / 2 < view.h / 2 ? 'top' : 'bottom'} `
      + `${vp.x + vp.w / 2 < view.w / 2 ? 'left' : 'right'}`
    : (vp.x === 0 ? 'left' : (vp.x + vp.w >= view.w ? 'right' : 'middle')));
  const seats = vps.map((vp, i) => `P${i + 1} ${corner(vp)}`);
  const seatedRight = vps.every((vp, i) => corner(vp) === where[i]);
  log(seatedRight, 'each player has their own part of the screen', seats.join(', '));

  const area = vps.reduce((sum, v) => sum + v.w * v.h, 0);
  log(area === view.w * view.h && vps.every((v) => v.w > 0 && v.h > 0),
    'the panes cover the window exactly',
    `${vps.map((v) => `${v.w}x${v.h}`).join(', ')} = ${area} of ${view.w * view.h}`);

  /* --- each set of keys drives its own car and nobody else's --- */
  report.classList.add('away');
  await until(() => race.phase === 'racing', 3000);

  const problems = [];
  for (let i = 0; i < players; i++) {
    const map = PLAYER_KEYS[i];
    key('keydown', map.up);
    await ticks(3);
    const reading = race.players.map((_, j) => game.input.driveInput(j, players).throttle);
    key('keyup', map.up);
    await ticks(2);

    if (reading[i] !== 1) problems.push(`${map.up.toUpperCase()} did not drive player ${i + 1}`);
    reading.forEach((t, j) => {
      if (j !== i && t !== 0) {
        problems.push(`${map.up.toUpperCase()} also drove player ${j + 1}`);
      }
    });
  }
  log(problems.length === 0, 'each set of keys drives only its own car',
    problems.length ? problems.join('; ')
      : PLAYER_KEYS.slice(0, players)
        .map((m, i) => `P${i + 1} ${m.up.toUpperCase()}`).join(', ') + ' - all independent');

  // Camera keys, one per player, each changing only their own view.
  const views = game.rigs.map((r) => r.view);
  const camProblems = [];
  for (let i = 0; i < players; i++) {
    key('keydown', PLAYER_KEYS[i].camera);
    await ticks(6);
    key('keyup', PLAYER_KEYS[i].camera);
    await ticks(2);
    game.rigs.forEach((rig, j) => {
      const changed = rig.view !== views[j];
      if (i === j && !changed) camProblems.push(`player ${i + 1}'s camera key did nothing`);
      if (i !== j && changed) camProblems.push(`player ${i + 1}'s camera key moved player ${j + 1}'s`);
    });
    views[i] = game.rigs[i].view;
  }
  log(camProblems.length === 0, 'each camera key moves only its own view',
    camProblems.length ? camProblems.join('; ')
      : game.rigs.map((r, i) => `P${i + 1} ${r.view}`).join(', '));

  // In a four-player race M belongs to player 4, so it must not mute the game.
  if (players === 4) {
    const before = !!game.muted;
    key('keydown', 'm');
    await ticks(3);
    key('keyup', 'm');
    log(!!game.muted === before, 'M does not mute during a four-player race',
      'it is player 4’s camera key there');
  }

  report.classList.remove('away');
  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  finish();
})();

function finish() {
  report.classList.remove('away');
  const failed = lines.filter((l) => l.includes('FAIL')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__flowDone = true;
}
