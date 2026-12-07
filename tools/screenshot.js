/**
 * Renders the four camera views side by side, with the HUD on top, so the visuals
 * can be eyeballed (or screenshotted headlessly) without playing the game.
 *
 *   chrome --headless=new --enable-unsafe-swiftshader --window-size=1440,880 \
 *          --virtual-time-budget=40000 --screenshot=shot.png \
 *          http://127.0.0.1:5173/tools/screenshot.html
 *
 * Add ?t=<trackId> to pick a circuit and ?warm=<seconds> to let the race run on a
 * while first, so the field is spread out rather than sitting on the grid.
 */
import * as THREE from '../vendor/three.module.js';
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { buildTrackMeshes, buildEnvironment } from '../src/track/trackMesh.js';
import { buildCar } from '../src/render/carModel.js';
import { CameraRig, VIEWS, VIEW_LABELS } from '../src/render/cameras.js';
import { RaceState, PHYSICS_DT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';
import { Hud } from '../src/ui/hud.js';

const params = new URLSearchParams(location.search);
const trackId = params.get('t') || TRACKS[0].id;
const warm = Number(params.get('warm') ?? 30);
// ?time=day|evening|night, and ?driver=<id> for whose car the cameras follow.
const timeOfDay = params.get('time') || 'day';
const driverId = params.get('driver') || 'verstappen';
const CELL_W = 720, CELL_H = 430;

const track = new Track(findTrack(trackId));
const scene = new THREE.Scene();
const env = buildEnvironment(track, scene, null, timeOfDay);
buildTrackMeshes(track, scene, { timeOfDay });

// ?pit=1 runs the race on until the player car is stopped in its pit box, so the
// tyre change can be looked at.
const wantPit = params.get('pit') === '1';
const race = new RaceState(track, {
  mode: 1, laps: wantPit ? 10 : 5,
  players: [{ driverId }], onEvent: () => {},
});
const models = race.cars.map((car) => {
  const m = buildCar(car.team, car.driver, { timeOfDay });
  scene.add(m.group);
  return m;
});
for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

// Run the race on so the cars are racing rather than parked on the grid.
let t = 0;
const stopWhen = () => (wantPit
  ? race.players[0].pitState === 'stopped' && race.players[0].wheelChange > 0.85
  : t >= warm);
while (t < (wantPit ? 900 : warm) && !stopWhen()) {
  const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
  race.step(PHYSICS_DT, inputs);
  t += PHYSICS_DT;
}

race.cars.forEach((car, i) => {
  const v = car.vehicle;
  models[i].group.position.set(v.x, v.y, v.z);
  models[i].group.rotation.set(0, v.yaw, 0);
  models[i].setSteer(v.steer);
  models[i].setWheelChange(car.wheelChange || 0);
  models[i].roll(v.wheelSpin);
});

const player = race.players[0];
const playerModel = models[race.cars.indexOf(player)];
const hud = new Hud(track);
hud.flashTopSpeed(player.topSpeed || 318);
// A few messages, so the feed down the left-hand side can be eyeballed. These are
// exactly the lines a real race produces mid-battle.
hud.addMessage('Overtake on LEC', 3, { tone: 'good' });
hud.addMessage('HAM got past', 3, { tone: 'bad' });
hud.addMessage('Pit lane - new tyres', 3, { tone: 'warn' });
// Advance past the fade-in so the messages show at full strength in the picture.
for (let i = 0; i < 20; i++) hud.update(0.016);

// Point the sun at the player so shadows land where we are looking.
const [ox, oy, oz] = env.sun.userData.offset || [220, 380, 140];
env.sun.position.set(player.vehicle.x + ox, player.vehicle.y + oy, player.vehicle.z + oz);
env.sun.target.position.set(player.vehicle.x, player.vehicle.y, player.vehicle.z);
env.sun.target.updateMatrixWorld();

const grid = document.getElementById('grid');

for (const view of VIEWS) {
  const cell = document.createElement('div');
  cell.className = 'cell';

  const canvas = document.createElement('canvas');
  canvas.width = CELL_W; canvas.height = CELL_H;
  cell.appendChild(canvas);

  const overlay = document.createElement('canvas');
  overlay.width = CELL_W; overlay.height = CELL_H;
  overlay.style.position = 'absolute';
  overlay.style.inset = '0';
  cell.appendChild(overlay);

  const label = document.createElement('div');
  label.className = 'label';
  // Surface and lateral offset are shown so a car that looks like it is on the grass
  // can be checked against what the physics actually thinks.
  label.textContent = `${VIEW_LABELS[view]}  —  ${player.loc.surface}, `
    + `lateral ${player.loc.lateral.toFixed(1)}m of ${(player.loc.width / 2).toFixed(1)}m, `
    + `s=${player.loc.s.toFixed(0)}m`;
  cell.appendChild(label);
  grid.appendChild(cell);

  // A fresh renderer per cell keeps each canvas independent and simple.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(CELL_W, CELL_H, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const rig = new CameraRig(CELL_W / CELL_H);
  rig.setView(view);
  rig.blend = 1;
  for (let f = 0; f < 30; f++) {
    rig.update(playerModel.group, playerModel.anchors, player.vehicle.speed, 1 / 60);
  }
  renderer.render(scene, rig.camera);

  hud.draw(overlay.getContext('2d'), { x: 0, y: 0, w: CELL_W, h: CELL_H }, {
    car: player, race, cameraView: view, isReplay: false, label: '',
  });
}

document.title = `Apex GP — ${track.name} — ${player.vehicle.speedKmh.toFixed(0)} km/h`;
