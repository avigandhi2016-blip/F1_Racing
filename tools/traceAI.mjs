/**
 * Frame-by-frame trace of one AI car. Run: node tools/traceAI.mjs [seconds]
 * Prints a line every 0.4 s, and flags the moment it first leaves the track.
 */
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { RaceState, PHASE, PHYSICS_DT } from '../src/race/raceState.js';

const seconds = Number(process.argv[2] || 40);
const track = new Track(findTrack(TRACKS[0].id));
const race = new RaceState(track, { mode: 1, players: [{ driverId: 'norris' }], onEvent: () => {} });
const solo = race.cars.find((c) => !c.isPlayer);
race.cars = [solo];
race.players = [];
race.order = [solo];
race.prevOrder = [solo.index];
race.grid = [solo];
race.placeOnGrid();
race.laps = 99;

let t = 0, next = 0, firstOff = null;
const pad = (v, w, d = 1) => String(typeof v === 'number' ? v.toFixed(d) : v).padStart(w);

console.log('    t     s    lap    kmh  target  lat   steer  thr  brk  surface  state');
while (t < seconds) {
  race.step(PHYSICS_DT, []);
  t += PHYSICS_DT;
  const v = solo.vehicle, loc = solo.loc, ai = solo.ai;
  if (!loc.onTrack && firstOff === null && race.phase === PHASE.RACING) {
    firstOff = { t, s: loc.s, kmh: v.speedKmh, lat: loc.lateral };
  }
  if (t >= next) {
    next += 0.4;
    const target = track.lineAtS(loc.s).v * 3.6;
    const state = ai.recovering ? 'RECOVER' : (v.spinning ? 'SPIN' : (ai.mistake ? 'mistake:' + ai.mistake.type : ''));
    console.log(
      `${pad(t, 5)} ${pad(loc.s, 6, 0)} ${pad(solo.lapsCompleted, 5, 0)} ${pad(v.speedKmh, 6, 0)}`
      + ` ${pad(target, 7, 0)} ${pad(loc.lateral, 6, 1)} ${pad(ai.input.steer, 7, 2)}`
      + ` ${pad(ai.input.throttle, 4, 2)} ${pad(ai.input.brake, 4, 2)}  ${loc.surface.padEnd(8)} ${state}`
    );
  }
}
if (firstOff) {
  console.log(`\nfirst left the track at t=${firstOff.t.toFixed(1)}s, `
    + `s=${firstOff.s.toFixed(0)}m (${((firstOff.s / track.length) * 100).toFixed(0)}% of lap), `
    + `${firstOff.kmh.toFixed(0)} km/h, lateral ${firstOff.lat.toFixed(1)}m`);
} else {
  console.log('\nnever left the track.');
}
console.log(`laps completed: ${solo.lapsCompleted}, lap times: `
  + solo.lapTimes.map((l) => l.toFixed(2)).join(', '));
