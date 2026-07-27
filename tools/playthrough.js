/**
 * Playthrough test for the real game. Open tools/playthrough.html, or headless:
 *   chrome --headless=new --enable-unsafe-swiftshader --window-size=640,360 \
 *          --virtual-time-budget=600000 --dump-dom \
 *          http://127.0.0.1:5173/tools/playthrough.html
 *
 * This drives src/main.js itself - the actual game, not a rebuilt copy - by firing
 * real keyboard events through the menus, then drives the car and checks that the
 * race is genuinely running and being drawn.
 *
 * Everything waits on GAME STATE, never on the wall clock. Under a headless virtual
 * clock a sleep(5000) returns instantly while the game's own timeline has barely
 * moved, so time-based waits either fail or hang.
 */
import '../src/main.js';

const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}

const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

/** Waits until a condition holds, counting rendered frames rather than seconds. */
async function until(pred, maxFrames = 4000) {
  for (let i = 0; i < maxFrames; i++) {
    if (pred()) return true;
    await frame();
  }
  return false;
}

/** Advances the game by a number of rendered frames. */
async function frames(n) {
  for (let i = 0; i < n; i++) await frame();
}

function keyEvent(type, key) {
  window.dispatchEvent(new KeyboardEvent(type, {
    key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, bubbles: true,
  }));
}
function press(key) { keyEvent('keydown', key); keyEvent('keyup', key); }

/** Holds a key down across a number of frames, as a player would. */
async function hold(key, n) {
  keyEvent('keydown', key);
  await frames(n);
  keyEvent('keyup', key);
}

const cards = (cls) => document.querySelectorAll(`.${cls}`).length;

(async () => {
  const game = window.__game;
  await until(() => cards('mode-card') === 2, 300);

  log(!!game, 'game boots', game ? `state "${game.state}"` : 'window.__game missing');
  log(cards('mode-card') === 2, 'title screen shows both modes', `${cards('mode-card')} mode cards`);

  press('Enter');
  await until(() => cards('driver-card') > 0, 300);
  log(cards('driver-card') === 14, 'driver select lists all 14 drivers',
    `${cards('driver-card')} driver cards`);

  press('Enter');
  await until(() => cards('track-card') > 0, 300);
  log(cards('track-card') >= 1, 'circuit select appears', `${cards('track-card')} circuit card(s)`);

  press('Enter');
  const started = await until(() => game.race && game.state === 'racing', 2000);
  const race = game.race;
  log(started, 'race starts', race
    ? `${race.cars.length} cars, you are ${race.players[0].driver.code} `
      + `starting P${race.players[0].gridPosition}`
    : 'race never started');
  if (!race) { finish(); return; }

  log(race.phase === 'countdown', 'race opens with the countdown',
    `phase "${race.phase}", ${race.countdown.toFixed(1)} s on the lights`);

  // Cars must be held still on the grid, not roll away before the lights.
  const gridProgress = race.players[0].progress;
  await frames(40);
  const crept = Math.abs(race.players[0].progress - gridProgress);
  log(crept < 2 && race.phase === 'countdown', 'field is held on the grid',
    `moved ${crept.toFixed(2)} m during the countdown`);

  const wentGreen = await until(() => race.phase === 'racing', 3000);
  log(wentGreen, 'lights go out', `phase "${race.phase}" after ${race.time.toFixed(1)} s`);

  const startProgress = race.players[0].progress;
  await hold('ArrowUp', 400);
  const player = race.players[0];
  const moved = player.progress - startProgress;
  log(moved > 40, 'holding accelerate drives the car',
    `travelled ${moved.toFixed(0)} m, now ${player.vehicle.speedKmh.toFixed(0)} km/h `
    + `in gear ${player.vehicle.gear}`);

  const yawBefore = player.vehicle.yaw;
  await hold('ArrowRight', 60);
  const turned = Math.abs(player.vehicle.yaw - yawBefore);
  log(turned > 0.02, 'steering turns the car',
    `heading changed ${(turned * 57.3).toFixed(1)} degrees`);

  // Braking must actually slow it down.
  const speedBefore = player.vehicle.speedKmh;
  await hold('ArrowDown', 90);
  log(player.vehicle.speedKmh < speedBefore - 10, 'braking slows the car',
    `${speedBefore.toFixed(0)} -> ${player.vehicle.speedKmh.toFixed(0)} km/h`);

  // Camera switching is edge-triggered (spec section 6).
  const viewBefore = game.rigs[0].view;
  press('Shift');
  await frames(3);
  const viewAfter = game.rigs[0].view;
  log(viewBefore !== viewAfter, 'Shift changes the camera view', `${viewBefore} -> ${viewAfter}`);

  keyEvent('keydown', 'Shift');
  await frames(30);
  const held = game.rigs[0].view;
  keyEvent('keyup', 'Shift');
  log(viewAfter === held, 'holding the camera key does not keep cycling', `stayed on ${held}`);

  // All four views must render without blowing up.
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    seen.add(game.rigs[0].view);
    press('Shift');
    await frames(8);
    const p = game.rigs[0].camera.position;
    if (![p.x, p.y, p.z].every(Number.isFinite)) {
      errors.push(`camera went non-finite in ${game.rigs[0].view}`);
    }
  }
  log(seen.size === 4, 'all four camera views render', [...seen].join(', '));

  const movingAI = race.cars.filter((c) => !c.isPlayer && c.vehicle.speedKmh > 40).length;
  log(movingAI >= 9, 'AI cars are racing', `${movingAI} of 13 AI cars above 40 km/h`);

  const hud = document.getElementById('hud');
  const data = hud.getContext('2d').getImageData(0, 0, hud.width, hud.height).data;
  let lit = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 8) lit++;
  log(lit > 1000, 'HUD is being drawn', `${lit} non-transparent pixels`);

  const info = game.renderer.info.render;
  log(info.triangles > 1000, '3D scene is being rendered',
    `${info.calls} draw calls, ${(info.triangles / 1000).toFixed(0)}k triangles`);

  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  finish();
})();

function finish() {
  const failed = lines.filter((l) => l.includes('FAIL')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__playthroughDone = true;
}
