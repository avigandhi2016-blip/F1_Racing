/**
 * Physics sanity check. Run: node tools/checkPhysics.mjs
 *
 * Compares the model against published real-world F1 figures so the "realistic"
 * pillar in the spec is something we can actually verify:
 *   0-100 km/h    ~2.6 s        top speed   ~330 km/h
 *   0-200 km/h    ~4.5 s        200-0 km/h  ~2.4 s / ~65 m
 *   peak lateral  ~5 g
 */
import { Vehicle, ASSIST_PRESETS, SURFACE_GRIP, SURFACE_DRAG } from '../src/physics/vehicle.js';

const DT = 1 / 120;

function accelRun(assist) {
  const car = new Vehicle({ assist });
  let t = 0;
  const marks = {};
  let topSpeed = 0;
  while (t < 30) {
    car.step(DT, { throttle: 1, brake: 0, steer: 0 }, 1, 0);
    t += DT;
    const kmh = car.speedKmh;
    topSpeed = Math.max(topSpeed, kmh);
    for (const target of [100, 200, 300]) {
      if (!marks[target] && kmh >= target) marks[target] = t;
    }
  }
  return { marks, topSpeed, gear: car.gear, rpm: car.rpm };
}

function brakeRun() {
  const car = new Vehicle({ assist: ASSIST_PRESETS.forgiving });
  // Wind up to 200 km/h first.
  while (car.speedKmh < 200) car.step(DT, { throttle: 1, brake: 0, steer: 0 }, 1, 0);
  const startX = car.x, startZ = car.z;
  let t = 0, peakG = 0;
  while (car.speedKmh > 1 && t < 15) {
    const before = car.speed;
    car.step(DT, { throttle: 0, brake: 1, steer: 0 }, 1, 0);
    peakG = Math.max(peakG, (before - car.speed) / DT / 9.81);
    t += DT;
  }
  return { time: t, distance: Math.hypot(car.x - startX, car.z - startZ), peakG };
}

/**
 * Skidpad: hold a target speed and wind the steering on until the car is at the
 * limit, then report the sustained lateral g and the radius it can hold.
 */
function corneringRun(targetKmh) {
  const car = new Vehicle({ assist: ASSIST_PRESETS.forgiving });
  while (car.speedKmh < targetKmh) car.step(DT, { throttle: 1, brake: 0, steer: 0 }, 1, 0);

  let steer = 0, bestG = 0, radius = 0;
  for (let i = 0; i < 3000; i++) {
    // Simple speed hold so the test measures cornering, not acceleration.
    const err = targetKmh - car.speedKmh;
    const throttle = Math.max(0, Math.min(1, 0.35 + err * 0.05));
    const brake = err < -8 ? 0.25 : 0;
    steer = Math.min(1, steer + DT * 0.35);
    car.step(DT, { throttle, brake, steer }, 1, 0);
    if (car.spinning) break;
    // Only trust readings once the car has settled into the corner.
    if (i > 400 && car.lateralG > bestG) {
      bestG = car.lateralG;
      radius = Math.abs(car.r) > 1e-3 ? car.speed / Math.abs(car.r) : 0;
    }
  }
  return { bestG, radius, speedKmh: car.speedKmh, spun: car.spinning };
}

function grassRun() {
  const car = new Vehicle({ assist: ASSIST_PRESETS.forgiving });
  while (car.speedKmh < 250) car.step(DT, { throttle: 1, brake: 0, steer: 0 }, 1, 0);
  const before = car.speedKmh;
  const g = SURFACE_GRIP.grass, d = SURFACE_DRAG.grass;
  for (let i = 0; i < 240; i++) car.step(DT, { throttle: 1, brake: 0, steer: 0.6 }, g, 0, d);
  const after2s = car.speedKmh;
  for (let i = 0; i < 480; i++) car.step(DT, { throttle: 1, brake: 0, steer: 0.6 }, g, 0, d);
  return { before, after2s, after6s: car.speedKmh, spun: car.spinning };
}

const f = (v, d = 2) => v.toFixed(d);
const line = (label, value, expected) =>
  console.log(`  ${label.padEnd(22)} ${String(value).padStart(9)}    (real F1: ${expected})`);

for (const [name, assist] of Object.entries(ASSIST_PRESETS)) {
  const a = accelRun(assist);
  console.log(`\n=== acceleration, assists: ${name} ===`);
  line('0-100 km/h', a.marks[100] ? f(a.marks[100]) + ' s' : 'never', '~2.6 s');
  line('0-200 km/h', a.marks[200] ? f(a.marks[200]) + ' s' : 'never', '~4.5 s');
  line('0-300 km/h', a.marks[300] ? f(a.marks[300]) + ' s' : 'never', '~10.5 s');
  line('top speed', f(a.topSpeed, 0) + ' km/h', '~330 km/h');
  line('top gear / rpm', `${a.gear} / ${f(a.rpm, 0)}`, '8 / ~14000');
}

const b = brakeRun();
console.log('\n=== braking from 200 km/h ===');
line('time to stop', f(b.time) + ' s', '~2.6 s');
line('distance', f(b.distance, 0) + ' m', '~65 m');
line('peak deceleration', f(b.peakG) + ' g', '~5 g');

console.log('\n=== cornering at the limit (skidpad) ===');
for (const kmh of [100, 200, 280]) {
  const c = corneringRun(kmh);
  line(`${kmh} km/h`, `${f(c.bestG)} g, r=${f(c.radius, 0)} m`, kmh > 150 ? '4-5 g' : '~2.5 g');
}

/**
 * A car stopped on the grass must be able to drive itself out. If the surface drag
 * exceeds what the tyres can transmit there, any car that spins off is stranded for
 * the rest of the race.
 */
function grassEscape() {
  const car = new Vehicle({ assist: ASSIST_PRESETS.forgiving });
  car.place(0, 0, 0, 0);
  const g = SURFACE_GRIP.grass, d = SURFACE_DRAG.grass;
  let t = 0;
  while (t < 8) {
    car.step(DT, { throttle: 1, brake: 0, steer: 0 }, g, 0, d);
    t += DT;
  }
  return { kmh: car.speedKmh, distance: car.z };
}

const esc = grassEscape();
console.log('\n=== stopped on the grass, full throttle for 8 s ===');
line('speed reached', f(esc.kmh, 0) + ' km/h', 'must be > 0');
line('distance', f(esc.distance, 0) + ' m', 'must escape');
if (esc.kmh < 20) {
  console.log('  *** FAIL: a car that spins onto the grass cannot drive out again ***');
}

const g = grassRun();
console.log('\n=== onto the grass at 250 km/h, still turning ===');
line('speed before', f(g.before, 0) + ' km/h', '-');
line('after 2 s', f(g.after2s, 0) + ' km/h', 'much lower');
line('after 6 s', f(g.after6s, 0) + ' km/h', 'much lower');
line('spun out?', String(g.spun), '-');
console.log('');
