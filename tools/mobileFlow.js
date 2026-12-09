/**
 * Mobile controls check, against the real game.
 *
 *   node tools/runBrowserTest.mjs mobileFlow
 *
 * Drives src/main.js through the device screen and the mobile controls screen into a
 * mobile race, then works the on-screen controls with real pointer events and checks
 * the car responds - LEFT and RIGHT steering the same way as the arrow keys, FORWARD
 * accelerating, BACKWARD and BRAKE braking, a finger sliding off letting go, the
 * camera button changing view, and none of it sitting on top of the HUD. Then
 * switches to the keyboard layout and checks its keys drive the same inputs.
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

  /* --- the controls screen comes next on mobile --- */
  const gotControls = await until(() => count('.controls-card') === 2, 400);
  const controlTitles = [...document.querySelectorAll('.controls-card .card-title')]
    .map((e) => e.textContent);
  log(gotControls && controlTitles.includes('Keyboard') && controlTitles.includes('Joystick'),
    'mobile asks for keyboard or joystick controls',
    `offered: ${controlTitles.join(', ')}`);
  tapCard('.controls-card', 'Joystick');

  await until(() => count('.mode-card') > 0, 400);
  log(game.touch.layout === 'joystick', 'the joystick layout is chosen',
    `layout "${game.touch.layout}"`);
  /* What matters is that no SHARED race is offered on a phone - one screen and one
   * pair of thumbs - not how many cards there happen to be, which grows every time
   * something else is added to the menu. */
  const modeCards = count('.mode-card');
  const titles = [...document.querySelectorAll('.mode-card .card-title')]
    .map((e) => e.textContent);
  const shared = titles.filter((t) => /ds*Players/.test(t));
  log(!shared.length && game.device === 'mobile', 'mobile mode is one player',
    `${modeCards} cards (${titles.join(', ')}), device "${game.device}"`);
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
  const pad = () => document.querySelector(`.touch-pad[data-pad="${game.touch.layout}"]`);
  const btn = (which) => pad().querySelector(`[data-button="${which}"]`);
  const visible = (e) => !!e && e.getBoundingClientRect().width > 0;
  log(onScreen && !document.querySelector('.stick') && !document.querySelector('.touch-btn.go'),
    'the joystick and GO button are gone', 'no stick and no GO button in the overlay');
  log(['left', 'right', 'forward', 'backward', 'brake', 'camera'].every((w) => visible(btn(w))),
    'LEFT, RIGHT, FORWARD, BACKWARD, BRAKE and CAM are on screen',
    `${pad().querySelectorAll('.touch-btn').length} buttons in the joystick layout`);

  const mid = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
  log(mid(btn('left')) < window.innerWidth / 2 && mid(btn('right')) < window.innerWidth / 2
      && mid(btn('forward')) > window.innerWidth / 2 && mid(btn('backward')) > window.innerWidth / 2,
    'steering on the left, forward and back on the right',
    `left ${mid(btn('left')).toFixed(0)}, right ${mid(btn('right')).toFixed(0)}, `
    + `forward ${mid(btn('forward')).toFixed(0)}, back ${mid(btn('backward')).toFixed(0)} `
    + `of ${window.innerWidth} px`);

  // Big enough to hit: the smallest button must be a comfortable thumb target.
  const sizes = [...pad().querySelectorAll('.touch-btn')]
    .map((b) => Math.round(b.getBoundingClientRect().width));
  log(Math.min(...sizes) >= 56, 'the buttons are big enough to tap',
    `button widths ${sizes.join(', ')} px`);

  // They must not sit on top of the HUD: the HUD is given a shorter box on mobile.
  const full = game.computeViewports(1)[0];
  const hudBox = game.hudRect(full);
  const topOfButtons = Math.min(...[...pad().querySelectorAll('.touch-group')]
    .map((g) => g.getBoundingClientRect().top));
  log(hudBox.h < full.h && hudBox.h <= topOfButtons + 4, 'the HUD is kept clear of the controls',
    `HUD gets the top ${hudBox.h.toFixed(0)} px of ${full.h.toFixed(0)}, `
    + `buttons start at ${topOfButtons.toFixed(0)} px`);

  report.classList.add('away');   // out of the way while the controls are used

  /** Holds a button down, reads the input, lets go. */
  async function hold(which, id) {
    pointer(btn(which), 'pointerdown', 0, 0, id);
    await ticks(2);
    const input = game.input.driveInput(0, 1);
    pointer(btn(which), 'pointerup', 0, 0, id);
    await ticks(1);
    return input;
  }

  async function checkLayout(name) {
    const right = await hold('right', 11);
    const left = await hold('left', 12);
    // Compare against the keyboard, which is the direction that was signed off.
    game.input.keyDown('ArrowRight');
    const keyRight = game.input.driveInput(0, 1);
    game.input.keyUp('ArrowRight');
    log(right.steer !== 0 && Math.sign(right.steer) === Math.sign(keyRight.steer)
        && Math.sign(left.steer) === -Math.sign(right.steer),
      `${name}: LEFT and RIGHT steer the same way as the arrow keys`,
      `right ${right.steer}, left ${left.steer}, right arrow ${keyRight.steer}`);

    const fwd = await hold('forward', 13);
    const back = await hold('backward', 14);
    const brk = await hold('brake', 15);
    log(fwd.throttle === 1 && fwd.brake === 0, `${name}: FORWARD accelerates`, `throttle ${fwd.throttle}`);
    log(back.brake === 1 && back.throttle === 0, `${name}: BACKWARD brakes, then reverses`,
      `brake ${back.brake} - the same input as the down arrow`);
    log(brk.brake === 1, `${name}: BRAKE brakes`, `brake ${brk.brake}`);

    // Two thumbs at once: steer and accelerate together.
    pointer(btn('left'), 'pointerdown', 0, 0, 16);
    pointer(btn('forward'), 'pointerdown', 0, 0, 17);
    await ticks(2);
    const both = game.input.driveInput(0, 1);
    pointer(btn('left'), 'pointerup', 0, 0, 16);
    pointer(btn('forward'), 'pointerup', 0, 0, 17);
    log(both.throttle === 1 && both.steer > 0, `${name}: steering and accelerating together`,
      `throttle ${both.throttle}, steer ${both.steer}`);

    // A finger sliding off the button lets go of it.
    pointer(btn('forward'), 'pointerdown', 0, 0, 18);
    await ticks(1);
    const pressed = game.input.driveInput(0, 1).throttle;
    pointer(controls, 'pointermove', window.innerWidth / 2, 10, 18);
    await ticks(1);
    const slidOff = game.input.driveInput(0, 1).throttle;
    pointer(controls, 'pointerup', window.innerWidth / 2, 10, 18);
    log(pressed === 1 && slidOff === 0, `${name}: sliding off a button lets go`,
      `throttle ${pressed} while on it, ${slidOff} after sliding off`);

    const released = game.input.driveInput(0, 1);
    log(released.throttle === 0 && released.brake === 0 && released.steer === 0,
      `${name}: lifting every finger lets go of everything`, 'throttle, brake and steering all nothing');
  }

  await checkLayout('joystick');

  const cam = btn('camera');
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

  /* --- the keyboard layout, same race --- */
  game.setTouchLayout('keyboard');
  await ticks(2);
  log(visible(btn('forward')) && !visible(document.querySelector('[data-pad="joystick"] [data-button="forward"]')),
    'the keyboard layout replaces the joystick buttons',
    `${pad().querySelectorAll('.touch-btn.key').length} keycaps on screen`);
  await checkLayout('keyboard');
  game.setTouchLayout('joystick');
  await ticks(2);

  const go = btn('forward');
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
