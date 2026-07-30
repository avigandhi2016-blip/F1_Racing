/**
 * Mobile controls check, against the real game.
 *
 *   node tools/runBrowserTest.mjs mobileFlow
 *
 * Drives src/main.js through the new device screen into a mobile race, then works the
 * on-screen controls with real pointer events and checks the car responds - the stick
 * steering the right way, the buttons accelerating and braking, the camera button
 * changing view, and none of it sitting on top of the HUD.
 *
 * Waits on timers rather than animation frames, so it finishes in seconds even with
 * software WebGL.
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

const tick = () => new Promise((r) => setTimeout(r, 16));
async function ticks(n) { for (let i = 0; i < n; i++) await tick(); }
async function until(pred, max = 600) {
  for (let i = 0; i < max; i++) {
    if (pred()) return true;
    await tick();
  }
  return false;
}

const count = (sel) => document.querySelectorAll(sel).length;

/** Taps a card by its title, the way a thumb would. */
function tapCard(sel, title) {
  for (const card of document.querySelectorAll(sel)) {
    const label = card.querySelector('.card-title');
    if (label && label.textContent.includes(title)) {
      card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return true;
    }
  }
  return false;
}

/** A pointer event with the fields the controls actually read. */
function pointer(target, type, x, y, id = 1) {
  target.dispatchEvent(new PointerEvent(type, {
    pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true,
    pointerType: 'touch', isPrimary: true,
  }));
}

(async () => {
  const game = window.__game;

  // Start clean, so the run is the same every time.
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  game.store.clearChampionship();

  /* --- the new first screen --- */
  const gotDevice = await until(() => count('.device-card') === 2, 400);
  log(gotDevice, 'the device screen comes first',
    `${count('.device-card')} devices offered before anything else`);

  const tookMobile = tapCard('.device-card', 'Mobile');
  log(tookMobile, 'Mobile can be tapped', 'tapped the Mobile card');

  await until(() => count('.mode-card') > 0, 400);
  const modeCards = count('.mode-card');
  log(modeCards === 2 && game.device === 'mobile', 'mobile mode is one player',
    `${modeCards} cards (start racing, change device), device "${game.device}"`);
  log(document.body.classList.contains('mobile-mode'), 'the page switches to mobile mode',
    'body carries the mobile-mode class, so scrolling and zooming are off');

  tapCard('.mode-card', 'Start racing');

  /* --- straight through the menus by tapping --- */
  await until(() => !!document.querySelector('.name-input'), 400);
  const input = document.querySelector('.name-input');
  input.value = 'Thumbs';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  await until(() => count('.event-card') > 0, 400);
  tapCard('.event-card', 'Single race');

  await until(() => count('.driver-card') > 0, 400);
  document.querySelectorAll('.driver-card')[0]
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));

  await until(() => count('.track-card') > 0, 400);
  document.querySelectorAll('.track-card')[0]
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));

  const racing = await until(() => game.race && game.state === 'racing', 3000);
  const race = game.race;
  log(racing && race?.mode === 1, 'a mobile race starts, one player only',
    race ? `${race.cars.length} cars, mode ${race.mode}` : 'the race never started');
  if (!race) { finish(); return; }

  /* --- the controls are on screen --- */
  const controls = document.querySelector('.touch-controls');
  const onScreen = controls?.classList.contains('on');
  log(onScreen, 'the on-screen controls appear for the race',
    `joystick zone and ${count('.touch-btn')} buttons`);

  // Big enough to hit. Measured in STAGE units with offsetWidth - a bounding rect
  // comes back multiplied by however much the stage is scaled, which is a different
  // number on every screen and tells you nothing about the layout.
  const stageSizes = [...document.querySelectorAll('.touch-btn')]
    .map((b) => b.offsetWidth);
  const realSizes = [...document.querySelectorAll('.touch-btn')]
    .map((b) => Math.round(b.getBoundingClientRect().width));
  log(Math.min(...stageSizes) >= 36, 'the buttons are big enough to tap',
    `${stageSizes.join(', ')} stage px - ${realSizes.join(', ')} real px at this size`);

  // They must not sit on top of the HUD: the HUD is given a shorter box on mobile.
  // Both figures are in stage units, so they are actually comparable.
  const full = game.computeViewports(1)[0];
  const hudBox = game.hudRect(full);
  const buttonsTop = document.querySelector('.touch-buttons').offsetTop;
  log(hudBox.h < full.h && hudBox.h <= buttonsTop + 4, 'the HUD is kept clear of the controls',
    `HUD gets the top ${hudBox.h.toFixed(0)} of ${full.h.toFixed(0)} stage px, `
    + `buttons start at ${buttonsTop} px`);

  report.classList.add('away');   // out of the way while the controls are used

  /* --- the stick --- */
  const zone = document.querySelector('.touch-zone');
  const box = zone.getBoundingClientRect();
  const cx = box.left + box.width * 0.4;
  const cy = box.top + box.height * 0.5;

  // Drag right: the car must steer right, which is a NEGATIVE steer command.
  pointer(zone, 'pointerdown', cx, cy);
  pointer(zone, 'pointermove', cx + 70, cy);
  await ticks(4);
  const right = game.input.driveInput(0, 1);
  pointer(zone, 'pointermove', cx - 70, cy);
  await ticks(4);
  const left = game.input.driveInput(0, 1);

  // Let go of the stick BEFORE checking the keyboard. Held, the two combine - which is
  // the point of them combining - and a full-lock stick one way exactly cancels a key
  // the other, leaving zero and telling us nothing about direction.
  pointer(zone, 'pointerup', cx - 70, cy);
  await ticks(3);

  // Compare against the keyboard, which is the direction that was signed off.
  game.input.keyDown('ArrowRight');
  const keyRight = game.input.driveInput(0, 1);
  game.input.keyUp('ArrowRight');

  log(Math.sign(right.steer) === Math.sign(keyRight.steer) && right.steer !== 0
      && Math.sign(left.steer) === -Math.sign(right.steer),
    'dragging the stick sideways steers the same way as the arrow keys',
    `drag right ${right.steer.toFixed(2)}, drag left ${left.steer.toFixed(2)}, `
    + `right arrow ${keyRight.steer.toFixed(2)}`);

  // Drag up to accelerate, down to brake. A fresh thumb down, since the last one was
  // lifted for the keyboard comparison above.
  pointer(zone, 'pointerdown', cx, cy);
  await ticks(2);
  pointer(zone, 'pointermove', cx, cy - 70);
  await ticks(4);
  const up = game.input.driveInput(0, 1);
  pointer(zone, 'pointermove', cx, cy + 70);
  await ticks(4);
  const down = game.input.driveInput(0, 1);
  pointer(zone, 'pointerup', cx, cy + 70);
  await ticks(2);
  const released = game.input.driveInput(0, 1);

  log(up.throttle > 0.6 && up.brake === 0, 'dragging up accelerates',
    `throttle ${up.throttle.toFixed(2)}`);
  log(down.brake > 0.6 && down.throttle === 0, 'dragging down brakes',
    `brake ${down.brake.toFixed(2)}`);
  log(released.throttle === 0 && released.brake === 0 && released.steer === 0,
    'lifting your thumb lets go of everything',
    'throttle, brake and steering all back to nothing');

  /* --- the buttons --- */
  const go = document.querySelector('.touch-btn.go');
  const brake = document.querySelector('.touch-btn.brake');
  const cam = document.querySelector('.touch-btn.cam');

  pointer(go, 'pointerdown', 0, 0, 2);
  await ticks(2);
  const holdingGo = game.input.driveInput(0, 1);
  pointer(go, 'pointerup', 0, 0, 2);

  pointer(brake, 'pointerdown', 0, 0, 3);
  await ticks(2);
  const holdingBrake = game.input.driveInput(0, 1);
  pointer(brake, 'pointerup', 0, 0, 3);

  log(holdingGo.throttle === 1, 'the accelerator button works',
    `throttle ${holdingGo.throttle}`);
  log(holdingBrake.brake === 1, 'the brake button works', `brake ${holdingBrake.brake}`);

  const viewBefore = game.rigs[0].view;
  pointer(cam, 'pointerdown', 0, 0, 4);
  await until(() => game.rigs[0].view !== viewBefore, 200);
  const viewAfter = game.rigs[0].view;
  const heldView = game.rigs[0].view;
  await ticks(20);
  pointer(cam, 'pointerup', 0, 0, 4);
  log(viewBefore !== viewAfter && heldView === game.rigs[0].view,
    'the camera button changes view once per press',
    `${viewBefore} -> ${viewAfter}, and held down it stayed there`);

  // And the car really does respond, not just the input object.
  const player = race.players[0];
  await until(() => race.phase === 'racing', 2000);
  const before = player.progress;
  const from = race.time;                      // measured from now, not from the start
  pointer(go, 'pointerdown', 0, 0, 5);
  await until(() => race.time - from > 5, 3000);
  pointer(go, 'pointerup', 0, 0, 5);
  log(player.progress - before > 20, 'holding the accelerator actually drives the car',
    `travelled ${(player.progress - before).toFixed(0)} m, `
    + `now ${player.vehicle.speedKmh.toFixed(0)} km/h`);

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
