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

/**
 * Holds a key for a number of seconds of RACE time.
 *
 * Frame counts are useless here: under software WebGL a frame can take a third of a
 * second, so "hold for 90 frames" is either a blink or half a minute depending on the
 * machine. The race clock is the same on every machine.
 */
async function holdFor(key, seconds, race) {
  const from = race.time;
  keyEvent('keydown', key);
  await until(() => race.time - from >= seconds, 4000);
  keyEvent('keyup', key);
}


const cards = (cls) => document.querySelectorAll(`.${cls}`).length;

/**
 * Walks the highlight along with the arrow keys until it lands on the card whose
 * title matches, then presses Enter. Screens where the highlight starts on a
 * remembered setting cannot be driven by a fixed number of key presses.
 */
async function chooseCardTitled(cls, title, key = 'ArrowRight') {
  for (let i = 0; i < 30; i++) {
    const focused = document.querySelector(`.${cls}.focused .card-title`);
    if (focused && focused.textContent.includes(title)) { press('Enter'); return true; }
    press(key);
    await frames(2);
  }
  return false;
}

(async () => {
  const game = window.__game;

  // The device screen comes first: keyboard or touch. This run takes the keyboard;
  // tools/mobileFlow.js drives the touch controls.
  await until(() => cards('device-card') === 2, 300);
  log(!!game, 'game boots', game ? `state "${game.state}"` : 'window.__game missing');
  const tookDesktop = await chooseCardTitled('device-card', 'Desktop');
  log(tookDesktop, 'device screen offers desktop and mobile',
    `${cards('device-card')} devices, took Desktop`);

  await until(() => cards('mode-card') > 0, 300);
  /* Every player count is offered. Checked by name rather than by counting cards,
   * because the row grows whenever anything else is added to the menu and a bare
   * count then fails for a reason that has nothing to do with player counts. */
  const modeTitles = [...document.querySelectorAll('.mode-card .card-title')]
    .map((e) => e.textContent);
  const missing = ['1 Player', '2 Players', '3 Players', '4 Players', 'Change device']
    .filter((t) => !modeTitles.includes(t));
  log(!missing.length, 'title screen shows every player count',
    missing.length ? `missing: ${missing.join(', ')}` : modeTitles.join(', '));

  // Who's playing. Saved players from previous sessions should be listed here.
  press('Enter');
  await until(() => cards('profile-card') > 0, 300);
  const saved = cards('profile-card') - 1;         // minus the "Add player" card
  log(cards('profile-card') > 0, 'who-is-playing screen appears',
    saved > 0 ? `${saved} saved player(s) offered, plus Add player`
      : 'no saved players yet, offering Add player');

  if (saved > 0) {
    press('Enter');                                 // pick the first saved player
  } else {
    // Nobody saved yet: the name box is already focused, so type one.
    const input = document.querySelector('.name-input');
    input.value = 'Tester';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }

  // Single race or a championship. This run takes the single race; the championship
  // scoring is covered by tools/simulateSeason.mjs, which races all nine rounds.
  await until(() => cards('event-card') > 0, 300);
  const eventCards = cards('event-card');
  const pickedSingle = await chooseCardTitled('event-card', 'Single race');
  log(eventCards >= 2 && pickedSingle, 'single race or championship is offered',
    `${eventCards} choices, took "Single race"`);

  await until(() => cards('driver-card') > 0, 300);
  log(cards('driver-card') === 22, 'driver select lists all 22 drivers',
    `${cards('driver-card')} driver cards`);

  // Past the steering row and the penalty checklist, to the first driver.
  for (let i = 0; i < 40 && !document.querySelector('.driver-card.focused'); i++) press('ArrowRight');
  press('Enter');
  await until(() => cards('track-card') > 0, 300);
  log(cards('track-card') >= 1, 'circuit select appears', `${cards('track-card')} circuit card(s)`);

  // The circuit screen opens on the race-length row; walk past it and the event-time
  // row into the circuits.
  for (let i = 0; i < 40 && !document.querySelector('.track-card.focused'); i++) press('ArrowRight');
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
  //
  // Measured against the RACE CLOCK, not a frame count. With software WebGL a frame
  // can take a third of a second, so "wait 40 frames" was letting the whole countdown
  // run out and then blaming the game for the car having driven away.
  // The odometer, not lap progress: progress jumps by a whole lap the moment a car
  // crosses the start line, which reads as three kilometres of creep.
  const gridProgress = race.players[0].distance;
  const countdownAt = race.countdown;
  await until(() => race.countdown < countdownAt - 1.5 || race.phase !== 'countdown', 4000);
  const heldOnGrid = race.phase === 'countdown';
  const crept = Math.abs(race.players[0].distance - gridProgress);
  log(heldOnGrid && crept < 2, 'field is held on the grid',
    heldOnGrid ? `moved ${crept.toFixed(2)} m over 1.5 s of the countdown`
      : 'the countdown ran out before the check could finish');

  const wentGreen = await until(() => race.phase === 'racing', 3000);
  log(wentGreen, 'lights go out', `phase "${race.phase}" after ${race.time.toFixed(1)} s`);

  const player = race.players[0];
  const startProgress = player.progress;
  await holdFor('ArrowUp', 6, race);
  const moved = player.progress - startProgress;
  log(moved > 40, 'holding accelerate drives the car',
    `travelled ${moved.toFixed(0)} m, now ${player.vehicle.speedKmh.toFixed(0)} km/h `
    + `in gear ${player.vehicle.gear}`);

  const yawBefore = player.vehicle.yaw;
  await holdFor('ArrowRight', 1.0, race);
  const turned = Math.abs(player.vehicle.yaw - yawBefore);
  log(turned > 0.02, 'steering turns the car',
    `heading changed ${(turned * 57.3).toFixed(1)} degrees`);

  // Braking must actually slow it down. Judged as a proportion, because how fast the
  // car is going when this runs depends on where the traffic left it.
  const speedBefore = player.vehicle.speedKmh;
  await holdFor('ArrowDown', 2.5, race);
  const speedAfter = player.vehicle.speedKmh;
  log(speedAfter < speedBefore * 0.6, 'braking slows the car',
    `${speedBefore.toFixed(0)} -> ${speedAfter.toFixed(0)} km/h`);

  // Camera switching is edge-triggered (spec section 6).
  const viewBefore = game.rigs[0].view;
  press('Shift');
  await frames(3);
  const viewAfter = game.rigs[0].view;
  log(viewBefore !== viewAfter, 'Shift changes the camera view', `${viewBefore} -> ${viewAfter}`);

  // A fresh press is allowed to change the view once more - that is what a press is
  // for. What must NOT happen is it carrying on cycling while the key stays down, so
  // the reading is taken AFTER that press has been acted on.
  keyEvent('keydown', 'Shift');
  await frames(3);
  const afterPress = game.rigs[0].view;
  await frames(30);
  const held = game.rigs[0].view;
  keyEvent('keyup', 'Shift');
  log(afterPress === held, 'holding the camera key does not keep cycling',
    `stayed on ${held} for 30 frames with the key down`);

  /* Are the AI actually racing? Taken BEFORE the camera views are stepped through,
   * deliberately. Cycling the views takes a fixed number of frames per view, so
   * measuring after it meant this reading drifted later into the race every time a
   * camera was added - and it is read a few seconds in, while the field is still
   * sorting out the first corner, which is exactly where a small shift in timing
   * changes the answer. What the AI are doing has nothing to do with how many
   * cameras exist, so it should not be timed by them. */
  const movingAI = race.cars.filter((c) => !c.isPlayer && c.vehicle.speedKmh > 40).length;
  log(movingAI >= 9, 'AI cars are racing', `${movingAI} of ${race.cars.length - 1} AI cars above 40 km/h`);

  // Every view must render without blowing up. The count comes from the camera
  // module, so a newly added view is checked here the moment it exists.
  const { VIEWS } = await import('../src/render/cameras.js');
  const seen = new Set();
  for (let i = 0; i < VIEWS.length; i++) {
    seen.add(game.rigs[0].view);
    press('Shift');
    await frames(8);
    const p = game.rigs[0].camera.position;
    if (![p.x, p.y, p.z].every(Number.isFinite)) {
      errors.push(`camera went non-finite in ${game.rigs[0].view}`);
    }
  }
  log(seen.size === VIEWS.length, `all ${VIEWS.length} camera views render`,
    [...seen].join(', '));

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
