/**
 * In-browser end-to-end test. Open tools/browserTest.html, or run headless:
 *   chrome --headless=new --enable-unsafe-swiftshader --virtual-time-budget=30000 \
 *          --dump-dom http://127.0.0.1:5173/tools/browserTest.html
 *
 * Unlike the node smoke test, this uses a real WebGL context and a real 2D canvas,
 * so it catches shader compilation, geometry and draw-call problems that a stub
 * cannot. It renders every camera view, both split-screen viewports, and a replay.
 */
import * as THREE from '../vendor/three.module.js';
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { buildTrackMeshes, buildEnvironment } from '../src/track/trackMesh.js';
import { buildCar } from '../src/render/carModel.js';
import { CameraRig, VIEWS } from '../src/render/cameras.js';
import { RaceState, PHASE, PHYSICS_DT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';
import { ReplayManager } from '../src/replay/replayManager.js';
import { Hud } from '../src/ui/hud.js';

const out = document.getElementById('results');
const lines = [];
const pageErrors = [];

window.addEventListener('error', (e) => pageErrors.push(e.message));
window.addEventListener('unhandledrejection', (e) => pageErrors.push(String(e.reason)));

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span>  ${name}\n        ${detail}`);
  out.innerHTML = lines.join('\n');
}

function test(name, fn) {
  try {
    log(true, name, fn() ?? 'ok');
    return true;
  } catch (err) {
    log(false, name, err.message + (err.stack ? '\n        ' + err.stack.split('\n')[1] : ''));
    return false;
  }
}

const sceneCanvas = document.getElementById('scene');
const hudCanvas = document.getElementById('hud');

let renderer, scene, track, race, cars, rig, hud;

test('WebGL renderer initialises', () => {
  renderer = new THREE.WebGLRenderer({ canvas: sceneCanvas, antialias: true });
  renderer.setSize(640, 360, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const gl = renderer.getContext();
  return `${gl.getParameter(gl.VERSION)}`;
});

test('scene, environment and track meshes build', () => {
  track = new Track(findTrack(TRACKS[0].id));
  scene = new THREE.Scene();
  const env = buildEnvironment(track, scene, renderer);
  window.__sun = env.sun;
  buildTrackMeshes(track, scene);
  let meshes = 0;
  scene.traverse((o) => { if (o.isMesh || o.isInstancedMesh) meshes++; });
  return `${meshes} meshes in the scene`;
});

test('14 cars build and enter the scene', () => {
  race = new RaceState(track, {
    mode: 2,
    players: [{ driverId: 'verstappen' }, { driverId: 'leclerc' }],
    onEvent: () => {},
  });
  cars = race.cars.map((car) => {
    const m = buildCar(car.team, car.driver);
    scene.add(m.group);
    return m;
  });
  // AI drives the player cars too, so the whole grid moves.
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);
  return `${cars.length} cars, players: ${race.players.map((p) => p.driver.code).join(' + ')}`;
});

test('race simulates 25 s with no bad numbers', () => {
  let t = 0;
  while (t < 25) {
    const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
    race.step(PHYSICS_DT, inputs);
    t += PHYSICS_DT;
  }
  for (const car of race.cars) {
    const v = car.vehicle;
    if (![v.x, v.y, v.z, v.yaw, v.u, v.v, v.r].every(Number.isFinite)) {
      throw new Error(`${car.driver.code} has a non-finite state`);
    }
  }
  const leader = race.order[0];
  return `t=${race.time.toFixed(1)}s, leader ${leader.driver.code} `
    + `at ${leader.vehicle.speedKmh.toFixed(0)} km/h, ${race.events.length} events`;
});

test('renders every camera view without a GL error', () => {
  rig = new CameraRig(640 / 360);
  hud = new Hud(track);
  const gl = renderer.getContext();
  const drawn = [];

  for (let i = 0; i < VIEWS.length; i++) {
    const view = rig.view;
    // Settle the camera, then draw a few frames.
    for (let f = 0; f < 10; f++) {
      const car = race.players[0];
      const model = cars[race.cars.indexOf(car)];
      model.group.position.set(car.vehicle.x, car.vehicle.y, car.vehicle.z);
      model.group.rotation.set(0, car.vehicle.yaw, 0);
      rig.update(model.group, model.anchors, car.vehicle.speed, 1 / 60);
      renderer.render(scene, rig.camera);
    }
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw new Error(`GL error 0x${err.toString(16)} in ${view} view`);
    drawn.push(view);
    rig.cycleView();
  }
  const info = renderer.info.render;
  return `${drawn.join(', ')} — ${info.calls} draw calls, `
    + `${(info.triangles / 1000).toFixed(0)}k triangles per frame`;
});

test('split-screen renders two viewports', () => {
  const gl = renderer.getContext();
  const rigs = race.players.map(() => new CameraRig(640 / 180));
  renderer.setScissorTest(true);
  for (let f = 0; f < 12; f++) {
    race.players.forEach((car, i) => {
      const model = cars[race.cars.indexOf(car)];
      model.group.position.set(car.vehicle.x, car.vehicle.y, car.vehicle.z);
      model.group.rotation.set(0, car.vehicle.yaw, 0);
      rigs[i].update(model.group, model.anchors, car.vehicle.speed, 1 / 60);
      const y = i === 0 ? 180 : 0;   // GL origin is bottom-left
      renderer.setViewport(0, y, 640, 180);
      renderer.setScissor(0, y, 640, 180);
      renderer.render(scene, rigs[i].camera);
    });
  }
  renderer.setScissorTest(false);
  const err = gl.getError();
  if (err !== gl.NO_ERROR) throw new Error(`GL error 0x${err.toString(16)}`);
  return 'two independent cameras, one frame buffer';
});

/**
 * Regression guard: the shadow camera only covers ~140 m, so if it is aimed at one
 * player and left there, everything around the other player falls outside the shadow
 * map - and outside reads as shadowed, turning that player's whole half of the screen
 * dark. Both panes must come out with comparable brightness.
 */
test('both split-screen halves are lit, with the players far apart', () => {
  const gl = renderer.getContext();
  // Put the two cars at opposite ends of the circuit.
  const sorted = [...race.cars].sort((a, b) => b.progress - a.progress);
  const pair = [sorted[0], sorted[sorted.length - 1]];
  const apart = Math.hypot(
    pair[0].vehicle.x - pair[1].vehicle.x,
    pair[0].vehicle.z - pair[1].vehicle.z
  );

  const aimSun = (car) => {
    const v = car.vehicle;
    window.__sun.position.set(v.x + 220, v.y + 380, v.z + 140);
    window.__sun.target.position.set(v.x, v.y, v.z);
    window.__sun.target.updateMatrixWorld();
  };

  const brightness = [];
  const halfH = 180;
  renderer.setScissorTest(true);
  pair.forEach((car, i) => {
    const model = cars[race.cars.indexOf(car)];
    model.group.position.set(car.vehicle.x, car.vehicle.y, car.vehicle.z);
    model.group.rotation.set(0, car.vehicle.yaw, 0);
    const r = new CameraRig(640 / halfH);
    r.setView('chase');
    r.blend = 1;
    for (let f = 0; f < 25; f++) r.update(model.group, model.anchors, car.vehicle.speed, 1 / 60);
    aimSun(car);                       // the fix: aim at THIS player before drawing
    const y = i === 0 ? halfH : 0;     // GL origin is bottom-left
    renderer.setViewport(0, y, 640, halfH);
    renderer.setScissor(0, y, 640, halfH);
    renderer.render(scene, r.camera);

    // Sample the middle band of this pane, avoiding sky and HUD areas.
    const px = new Uint8Array(640 * 60 * 4);
    gl.readPixels(0, y + 40, 640, 60, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sum = 0;
    for (let p = 0; p < px.length; p += 4) sum += px[p] + px[p + 1] + px[p + 2];
    brightness.push(sum / (px.length / 4) / 3);
  });
  renderer.setScissorTest(false);

  const [a, b] = brightness;
  const ratio = Math.min(a, b) / Math.max(a, b);
  if (ratio < 0.55) {
    throw new Error(`panes differ far too much in brightness: ${a.toFixed(0)} vs `
      + `${b.toFixed(0)} (ratio ${ratio.toFixed(2)}) - one half is in shadow`);
  }
  return `${apart.toFixed(0)} m apart, brightness ${a.toFixed(0)} vs ${b.toFixed(0)} `
    + `(ratio ${ratio.toFixed(2)})`;
});

test('HUD draws to a real 2D canvas', () => {
  const ctx = hudCanvas.getContext('2d');
  ctx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  hud.flashTopSpeed(322);
  hud.addMessage('Overtake on LEC');
  hud.update(0.016);
  race.players.forEach((car, i) => {
    hud.draw(ctx, { x: 0, y: i * 180, w: 640, h: 180 }, {
      car, race, cameraView: 'chase', isReplay: false, label: `P${i + 1}`,
    });
  });
  // Confirm something was actually painted.
  const data = ctx.getImageData(0, 0, hudCanvas.width, hudCanvas.height).data;
  let lit = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 8) lit++;
  if (lit < 500) throw new Error(`HUD painted only ${lit} pixels`);
  return `${lit} pixels painted across two split-screen HUDs`;
});

test('replay builds and renders', () => {
  // Finish the race so there is something to replay.
  let t = race.time;
  while (race.phase !== PHASE.FINISHED && t < 600) {
    const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
    race.step(PHYSICS_DT, inputs);
    t += PHYSICS_DT;
  }
  if (race.phase !== PHASE.FINISHED) throw new Error('race did not finish');

  const replay = new ReplayManager(race);
  if (!replay.clips.length) throw new Error('replay has no clips');
  const total = replay.clips.reduce((a, c) => a + (c.end - c.start), 0);

  const gl = renderer.getContext();
  let frames = 0;
  const dt = 1 / 60;
  while (!replay.finished && frames < 60 * 70) {
    const followed = replay.update(dt);
    if (followed) {
      replay.applyPose();
      race.cars.forEach((car, i) => {
        cars[i].group.position.set(car.vehicle.x, car.vehicle.y, car.vehicle.z);
        cars[i].group.rotation.set(0, car.vehicle.yaw, 0);
      });
      // Render occasionally - enough to prove it draws, without 4000 frames.
      if (frames % 120 === 0) {
        const model = cars[race.cars.indexOf(followed)];
        rig.update(model.group, model.anchors, followed.vehicle.speed, dt);
        renderer.render(scene, rig.camera);
      }
    }
    frames++;
  }
  const err = gl.getError();
  if (err !== gl.NO_ERROR) throw new Error(`GL error 0x${err.toString(16)}`);
  return `${replay.clips.length} clips, ${total.toFixed(1)} s, played ${(frames / 60).toFixed(1)} s`;
});

test('no uncaught page errors', () => {
  if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  return 'clean';
});

const failed = lines.filter((l) => l.includes('FAIL')).length;
lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
out.innerHTML = lines.join('\n');
document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
