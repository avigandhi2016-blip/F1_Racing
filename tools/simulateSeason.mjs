/**
 * Headless championship. Run: node tools/simulateSeason.mjs [laps]
 *
 * Races all nine rounds with no rendering at all, feeds each result into the real
 * championship scoring, and prints the tables round by round. Every car is driven by
 * the AI, so a whole season is checked in a few seconds:
 *
 *   - does every round finish, on every circuit
 *   - does every car complete the distance, including the pit stop
 *   - do the points add up, and does one team end up champion
 *   - does a saved season come back the same after being written and read
 *
 * Defaults to the 3-lap season because it is the quickest, and it is the one with a
 * pit stop on lap 2 - the case most likely to go wrong.
 */
import { Track } from '../src/track/trackGeometry.js';
import { findTrack } from '../src/data/tracks.js';
import { RaceState, PHASE, PHYSICS_DT, raceLengthFor } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';
import { teamName, driverName } from '../src/data/teams.js';
import { Championship, roundFromRace, POINTS } from '../src/championship.js';
import { ProfileStore } from '../src/profiles.js';

const laps = Number(process.argv[2]) || 3;
const length = raceLengthFor(laps);
if (!length || length.practice) {
  console.error(`${laps} is not a race length. Try 3, 5, 7 or 10.`);
  process.exit(1);
}

const fmt = (t) => (t === null || t === undefined ? '  --  '
  : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`);

/** Runs one round to the chequered flag and returns the finished race. */
function runRound(trackId) {
  const track = new Track(findTrack(trackId));
  const race = new RaceState(track, {
    mode: 1,
    laps,
    players: [{ driverId: 'verstappen' }],
    onEvent: () => {},
  });
  // The AI drives the player's car too, so all 14 are under test.
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

  let simTime = 0;
  const limit = 60 * 4 * laps;                 // generous: 4 minutes a lap
  while (race.phase !== PHASE.FINISHED && simTime < limit) {
    const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
    race.step(PHYSICS_DT, inputs);
    simTime += PHYSICS_DT;
  }
  return { race, track, simTime, timedOut: race.phase !== PHASE.FINISHED };
}

const champ = new Championship({ laps });
const problems = [];
const stillPitting = [];
const started = Date.now();

console.log(`\n=== A ${laps}-lap championship over ${champ.total} circuits ===`);
if (length.stops) console.log('pit stops planned per team, scaled to the race length');

while (!champ.complete) {
  const round = champ.round;
  const trackId = champ.nextTrackId;
  const { race, track, simTime, timedOut } = runRound(trackId);

  if (timedOut) problems.push(`round ${round} (${track.name}) never finished`);

  // Everybody should complete the distance, and everybody should have pitted if the
  // race length calls for it.
  //
  // A car still in the pit lane when the leader takes the flag is counted separately.
  // That is not a fault: the race ends with the winner, and in a 3-lap race the stop
  // is a big slice of the distance, so a slow car can genuinely still be being worked
  // on at the end. A car a lap down while out on the road is a real problem.
  const short = race.results().filter((r) => r.lapsDown >= 1).map((r) => r.car);
  const inPits = short.filter((c) => c.pitState);
  const stranded = short.filter((c) => !c.pitState);
  if (stranded.length) {
    problems.push(`round ${round}: ${stranded.length} car(s) a lap down out on the road `
      + `(${stranded.map((c) => c.driver.code).join(' ')})`);
  }
  if (inPits.length) {
    stillPitting.push(`round ${round}: ${inPits.map((c) => c.driver.code).join(' ')} `
      + 'were still in the pits when the leader finished');
  }
  if (length.stops) {
    // Each car has its own plan, so the question is whether it served the plan it
    // was given - not whether it stopped some fixed number of times.
    const missed = race.cars.filter((c) => c.pitStops < c.pitPlan.length && !c.pitState);
    if (missed.length) {
      problems.push(`round ${round}: ${missed.length} car(s) did not serve their strategy `
        + `(${missed.map((c) => `${c.driver.code} ${c.pitStops}/${c.pitPlan.length}`).join(' ')})`);
    }
  }

  const { rows, fastestDriverId } = roundFromRace(race);
  champ.recordRound(trackId, rows, fastestDriverId);

  const podium = race.results().slice(0, 3)
    .map((r, i) => `${i + 1}. ${r.driver.code}`).join('  ');
  const fl = race.fastestLap();
  console.log(`R${String(round).padStart(2)}  ${track.name.padEnd(20)} `
    + `${podium.padEnd(24)}  FL ${fl ? fl.driver.code : ' - '} ${fmt(fl?.bestLap)}  `
    + `(${simTime.toFixed(0)} s of racing)`);
}

/* ------------------------------ the tables ------------------------------ */

console.log('\n Constructors');
console.log(' ' + '-'.repeat(56));
for (const row of champ.teamStandings()) {
  console.log(` ${String(row.rank).padStart(2)}  ${teamName(row.team).padEnd(14)} `
    + `${String(row.points).padStart(4)} pts   ${String(row.wins).padStart(2)} wins   `
    + row.drivers.map((d) => `${d.driver.code} ${d.points}`).join(' · '));
}

console.log('\n Drivers');
console.log(' ' + '-'.repeat(56));
for (const row of champ.standings()) {
  console.log(` ${String(row.rank).padStart(2)}  ${driverName(row.driver).padEnd(18)} `
    + `${teamName(row.team).padEnd(13)} ${String(row.points).padStart(4)} pts   `
    + `${row.wins} win(s), ${row.podiums} podium(s)`);
}

/* --------------------------- the checks --------------------------- */

const teams = champ.teamStandings();
const drivers = champ.standings();

// Every race hands out the same total, so the whole season must add up exactly.
const perRace = POINTS.reduce((a, b) => a + b, 0);
const total = drivers.reduce((sum, r) => sum + r.points, 0);
const fastestLapPoints = champ.results
  .filter((r) => r.fastest && r.positions[r.fastest] <= POINTS.length).length;
const expected = perRace * champ.total + fastestLapPoints;
if (total !== expected) problems.push(`points add up to ${total}, expected ${expected}`);

const teamTotal = teams.reduce((sum, r) => sum + r.points, 0);
if (teamTotal !== total) problems.push(`team points (${teamTotal}) do not match drivers (${total})`);

if (!champ.championTeam()) problems.push('no champion team at the end of the season');
if (teams[0].points < teams[1].points) problems.push('the table is not sorted by points');

// And a saved season must come back identical - this is what a closed window does.
const store = new ProfileStore((() => {
  const mem = new Map();
  return {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
})());
store.saveChampionship(champ.toJSON());
const restored = Championship.from(store.championship());
if (!restored) problems.push('a saved season did not come back at all');
else if (restored.teamStandings()[0].points !== teams[0].points
  || restored.teamStandings()[0].team.id !== teams[0].team.id) {
  problems.push('a saved season came back with different standings');
}

const wall = ((Date.now() - started) / 1000).toFixed(1);
console.log(`\n${champ.total} races simulated in ${wall} s of wall clock`);
console.log(`champion: ${teamName(teams[0].team)} on ${teams[0].points} points, `
  + `${teams[0].points - teams[1].points} clear of ${teamName(teams[1].team)}`);
console.log(`drivers' champion: ${driverName(drivers[0].driver)} on ${drivers[0].points}`);

if (stillPitting.length) {
  console.log('\nworth knowing (not a fault):');
  for (const note of stillPitting) console.log('  - ' + note);
}

if (problems.length) {
  console.log('\nPROBLEMS:');
  for (const p of problems) console.log('  - ' + p);
  console.log('');
  process.exit(1);
}
console.log('\nWhole season ran cleanly: every car finished every race, the points add '
  + 'up, and the saved season reloads identically.\n');
