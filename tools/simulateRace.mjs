/**
 * Headless race simulation. Run: node tools/simulateRace.mjs [trackId] [laps]
 *
 * Runs a full 14-car race with no rendering at all, which is the fastest way to
 * check the things that are hard to see by eye: that every AI completes the
 * distance, that lap counting is sound, that nobody gets stuck or drives
 * backwards, and that the field spreads out into a plausible finishing order.
 *
 * Player cars are driven by the AI here so the whole grid is exercised.
 */
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { RaceState, PHASE, PHYSICS_DT, EVENT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';
import { driverName } from '../src/data/teams.js';

const trackId = process.argv[2] || TRACKS[0].id;
const laps = Number(process.argv[3]) || undefined;   // undefined = the default length
const track = new Track(findTrack(trackId));

const race = new RaceState(track, {
  mode: 1,
  laps,
  players: [{ driverId: 'verstappen' }],
  onEvent: () => {},
});

// Let the AI drive the player car too, so all 14 are under test.
for (const car of race.cars) {
  if (!car.ai) car.ai = new AIDriver(car, track);
}

const fmt = (t) => (t === null || t === undefined ? '   --   '
  : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`);

const started = Date.now();
let simTime = 0;
const MAX_SIM = 60 * 12; // give up after 12 simulated minutes

let stuckReport = [];
const lastProgress = new Map();
let progressCheck = 0;

while (race.phase !== PHASE.FINISHED && simTime < MAX_SIM) {
  const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
  race.step(PHYSICS_DT, inputs);
  simTime += PHYSICS_DT;

  // Every 10 s, flag anyone who has barely moved.
  if (simTime - progressCheck > 10) {
    progressCheck = simTime;
    for (const car of race.cars) {
      const prev = lastProgress.get(car.index);
      // Only a genuine problem: crawling, not merely stuck in first-lap traffic.
      if (prev !== undefined && !car.finished
          && car.progress - prev < 40 && car.vehicle.speedKmh < 25) {
        stuckReport.push(`${car.driver.code} barely moved at t=${simTime.toFixed(0)}s `
          + `(+${(car.progress - prev).toFixed(0)} m, speed ${car.vehicle.speedKmh.toFixed(0)} km/h, `
          + `${car.loc.surface})`);
      }
      lastProgress.set(car.index, car.progress);
    }
  }
}

const wall = ((Date.now() - started) / 1000).toFixed(1);

console.log(`\n=== ${track.name} (${track.country}) - ${race.laps} laps ===`);
console.log(`simulated ${simTime.toFixed(1)} s of racing in ${wall} s of wall clock`);
console.log(`phase: ${race.phase}   events recorded: ${race.events.length}   `
  + `snapshots: ${race.snapshots.length}`);

console.log('\n Pos  Grid  Drv  Team            Laps   Race time    Best lap   Avg km/h  Top   OT  Spin');
console.log(' ' + '-'.repeat(96));
for (const r of race.results()) {
  const c = r.car;
  console.log(
    ` ${String(r.position).padStart(3)}  ${String(r.gridPosition).padStart(4)}  `
    + `${r.driver.code}  ${r.team.name.padEnd(14)}  ${String(c.lapsCompleted).padStart(3)}   `
    + `${fmt(r.totalTime)}   ${fmt(r.bestLap)}  ${r.averageSpeed.toFixed(0).padStart(7)}  `
    + `${r.topSpeed.toFixed(0).padStart(4)}  ${String(r.overtakes).padStart(3)} ${String(r.spins).padStart(4)}`
  );
}

const fl = race.fastestLap();
console.log(`\nfastest lap: ${fl ? driverName(fl.driver) + ' ' + fmt(fl.bestLap) : 'none'}`);

const counts = {};
for (const e of race.events) counts[e.type] = (counts[e.type] || 0) + 1;
console.log('player highlight events:', Object.keys(counts).length ? counts : 'none');

// The race ends when the players finish, so cars still on their last lap are
// classified where they are - that is normal and not what this looks for. Being a
// full lap adrift by DISTANCE is a genuine problem.
const unfinished = race.results().filter((r) => r.lapsDown >= 1);
if (unfinished.length) {
  console.log(`\nWARNING: ${unfinished.length} car(s) finished a full lap or more down: `
    + unfinished.map((r) => `${r.driver.code}(-${r.lapsDown})`).join(' '));
}
if (stuckReport.length) {
  console.log('\nWARNING: cars losing time badly:');
  for (const s of stuckReport.slice(0, 12)) console.log('  ' + s);
  if (stuckReport.length > 12) console.log(`  ...and ${stuckReport.length - 12} more`);
}
if (!unfinished.length && !stuckReport.length) console.log('\nAll 14 cars completed the race cleanly.');
console.log('');
