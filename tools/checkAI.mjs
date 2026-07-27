/**
 * Single-car AI check. Run: node tools/checkAI.mjs [trackId] [driverId]
 *
 * One AI car alone on the circuit, so its driving can be judged without traffic:
 * lap times against the theoretical profile, how far off the road it strays, how
 * often it spins, and where on the lap it is losing the most time.
 */
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { RaceState, PHASE, PHYSICS_DT } from '../src/race/raceState.js';

const trackId = process.argv[2] || TRACKS[0].id;
const driverId = process.argv[3] || 'verstappen';
const track = new Track(findTrack(trackId));

const race = new RaceState(track, { mode: 1, players: [{ driverId }], onEvent: () => {} });
// Remove everyone except one AI car so there is no traffic at all.
const solo = race.cars.find((c) => !c.isPlayer);
race.cars = [solo];
race.players = [];
race.order = [solo];
race.prevOrder = [solo.index];
race.grid = [solo];
race.placeOnGrid();
race.laps = 6;

const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`;

let t = 0;
let offTrack = 0, spinTime = 0, maxLateral = 0;
let worstSector = { s: 0, deficit: 0 };
const zones = new Array(20).fill(0);
const zoneIdeal = new Array(20).fill(0);

while (race.phase !== PHASE.FINISHED && t < 600) {
  race.step(PHYSICS_DT, []);
  t += PHYSICS_DT;
  if (race.phase !== PHASE.RACING) continue;

  const v = solo.vehicle;
  const loc = solo.loc;
  if (!loc.onTrack) offTrack += PHYSICS_DT;
  if (v.spinning) spinTime += PHYSICS_DT;
  const over = Math.abs(loc.lateral) - loc.width * 0.5;
  if (over > maxLateral) maxLateral = over;

  // Time spent in each twentieth of the lap, against what the profile says.
  const zone = Math.min(19, Math.floor((loc.s / track.length) * 20));
  zones[zone] += PHYSICS_DT;
  zoneIdeal[zone] += PHYSICS_DT * (v.speed / Math.max(1, track.lineAtS(loc.s).v));
}

const ideal = track.estimatedLapTime();
console.log(`\n=== AI check: ${solo.driver.name} at ${track.name} ===`);
console.log(`theoretical lap from the speed profile: ${fmt(ideal)}`);
console.log(`lap times: ${solo.lapTimes.map((l) => fmt(l)).join('  ') || '(none completed)'}`);
if (solo.bestLap) {
  console.log(`best lap  ${fmt(solo.bestLap)}   (+${(solo.bestLap - ideal).toFixed(2)} s vs profile)`);
}
console.log(`top speed ${solo.topSpeed.toFixed(0)} km/h`);
console.log(`off track ${offTrack.toFixed(1)} s     spinning ${spinTime.toFixed(1)} s     `
  + `spins ${solo.spins}`);
console.log(`furthest beyond the white line: ${maxLateral.toFixed(2)} m`);

console.log('\nslowest parts of the lap (fraction of lap -> seconds spent):');
const worst = zones.map((s, i) => ({ i, s })).sort((a, b) => b.s - a.s).slice(0, 5);
for (const w of worst) {
  const from = ((w.i / 20) * 100).toFixed(0);
  const to = (((w.i + 1) / 20) * 100).toFixed(0);
  const k = track.lineAtS((w.i / 20) * track.length + track.length / 40).k;
  console.log(`  ${from}%-${to}%  ${w.s.toFixed(1)} s   curvature ${k.toFixed(4)}`);
}
console.log('');
