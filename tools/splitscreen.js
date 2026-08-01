/**
 * Split-screen check. Reproduces main.js's two-player rendering exactly - same
 * viewport maths, same HUD overlay sizing - so a framing or clipping problem can be
 * seen (or screenshotted) without playing a whole two-player race.
 *
 *   chrome --headless=new --enable-unsafe-swiftshader --window-size=1280,720 \
 *          --virtual-time-budget=60000 --screenshot=split.png \
 *          http://127.0.0.1:5173/tools/splitscreen.html
 */
import * as THREE from '../vendor/three.module.js';
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { buildTrackMeshes, buildEnvironment } from '../src/track/trackMesh.js';
import { buildCar } from '../src/render/carModel.js';
import { CameraRig } from '../src/render/cameras.js';
import { RaceState, PHYSICS_DT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';
import { Hud } from '../src/ui/hud.js';
import { computeViewports, dividers, fitStage, STAGE_W, STAGE_H } from '../src/ui/layout.js';

const params = new URLSearchParams(location.search);
const warm = Number(params.get('warm') ?? 30);
const players = Math.max(1, Math.min(4, Number(params.get('p') || 2)));

const canvas = document.getElementById('scene');
const overlay = document.getElementById('hud');
const ctx = overlay.getContext('2d');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// The fixed 640x360 stage, scaled to the window - exactly as the game does it.
const stage = document.getElementById('stage');
fitStage(stage);
window.addEventListener('resize', () => fitStage(stage));
const W = STAGE_W, H = STAGE_H;
renderer.setSize(W, H, false);
overlay.width = W;
overlay.height = H;

const track = new Track(findTrack(params.get('t') || TRACKS[0].id));
const scene = new THREE.Scene();
const env = buildEnvironment(track, scene, renderer);
buildTrackMeshes(track, scene);

const DRIVERS = ['verstappen', 'leclerc', 'norris', 'russell'];
const race = new RaceState(track, {
  mode: players,
  players: DRIVERS.slice(0, players).map((driverId) => ({ driverId })),
  onEvent: () => {},
});
const models = race.cars.map((car) => {
  const m = buildCar(car.team, car.driver);
  scene.add(m.group);
  return m;
});
for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

let t = 0;
while (t < warm) {
  const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
  race.step(PHYSICS_DT, inputs);
  t += PHYSICS_DT;
}

race.cars.forEach((car, i) => {
  const v = car.vehicle;
  models[i].group.position.set(v.x, v.y, v.z);
  models[i].group.rotation.set(0, v.yaw, 0);
  models[i].setSteer(v.steer);
});

// The same viewport rectangles the game computes for two players.
const viewports = computeViewports(players, W, H);

const hud = new Hud(track);
const rigs = race.players.map((_, i) => {
  const rig = new CameraRig(viewports[i].w / viewports[i].h);
  rig.setView(['chase', 'cockpit', 'roof', 'bird'][i % 4]);
  rig.blend = 1;
  return rig;
});

/* With ?far=1 the two "players" are placed far apart on the circuit, which is the
 * normal state of affairs a minute into a race. It is also the case that exposes a
 * shadow map centred on one player only: everything around the other player falls
 * outside the shadow camera and renders dark. */
if (params.get('far') && players === 2) {
  const sorted = [...race.cars].sort((a, b) => b.progress - a.progress);
  race.players = [sorted[0], sorted[sorted.length - 1]];
  race.players.forEach((c, i) => { c.isPlayer = true; c.playerIndex = i; });
}

const gap = race.players.length > 1
  ? Math.abs(race.players[0].vehicle.x - race.players[1].vehicle.x)
    + Math.abs(race.players[0].vehicle.z - race.players[1].vehicle.z)
  : 0;

// Whether the sun follows only player 1 (the bug) or each player in turn (the fix).
const perPlayerSun = params.get('sun') !== 'p1only';
const aimSun = (v) => {
  env.sun.position.set(v.x + 220, v.y + 380, v.z + 140);
  env.sun.target.position.set(v.x, v.y, v.z);
  env.sun.target.updateMatrixWorld();
};
aimSun(race.players[0].vehicle);

renderer.setScissorTest(true);
race.players.forEach((car, i) => {
  const model = models[race.cars.indexOf(car)];
  const rig = rigs[i];
  const vp = viewports[i];
  rig.setAspect(vp.w / vp.h);
  for (let f = 0; f < 30; f++) rig.update(model.group, model.anchors, car.vehicle.speed, 1 / 60);
  if (perPlayerSun) aimSun(car.vehicle);
  // WebGL's viewport origin is bottom-left; the rectangles above are top-left.
  const y = H - (vp.y + vp.h);
  renderer.setViewport(vp.x, y, vp.w, vp.h);
  renderer.setScissor(vp.x, y, vp.w, vp.h);
  renderer.render(scene, rig.camera);
});
renderer.setScissorTest(false);

ctx.setTransform(1, 0, 0, 1, 0, 0);
ctx.clearRect(0, 0, overlay.width, overlay.height);
ctx.scale(overlay.width / W, overlay.width / W);
race.players.forEach((car, i) => {
  hud.draw(ctx, viewports[i], {
    car, race, cameraView: rigs[i].view, isReplay: false, label: `P${i + 1}`,
  });
});
ctx.fillStyle = 'rgba(0,0,0,0.85)';
for (const line of dividers(viewports, W, H, 2)) ctx.fillRect(line.x, line.y, line.w, line.h);

document.title = `${players}P split ${W}x${H}, panes ${viewports.map((v) => `${v.w}x${v.h}@${v.y}`).join(' ')}`
  + `, players ${gap.toFixed(0)}m apart, sun ${perPlayerSun ? 'per-player' : 'player1-only'}`;
