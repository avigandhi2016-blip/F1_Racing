/**
 * Headless Championship mode. Run: node tools/simulateWeekendSeason.mjs [laps] [practiceSeconds]
 *
 * A whole Championship-mode season with nothing drawn: at every round of the calendar
 * it runs the four practice sessions, qualifying and the race - the AI drives every
 * car, the player's included - and checks, round by round:
 *
 *   - every session ends on its own clock, with every driver classified
 *   - qualifying ranks the field by fastest lap, and pole is the fastest lap
 *   - the race grid is exactly the qualifying order, car by car and slot by slot
 *   - every race reaches the flag and is scored for every driver
 *   - the season is saved and read back between weekends (as the game does)
 *   - at the end there is one World Drivers' Champion, and the points add up
 *
 * Practice runs short here (default 45 s each) only to keep the run quick; the game
 * uses the length chosen on the setup screen. Qualifying uses the game's own length.
 */
import { Track } from '../src/track/trackGeometry.js';
import { findTrack, TRACKS } from '../src/data/tracks.js';
import { RaceState, PHASE, PHYSICS_DT, SESSIONS } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';
import { teamName, driverName, TEAMS } from '../src/data/teams.js';
import { Championship, roundFromRace, POINTS, FASTEST_LAP_POINT } from '../src/championship.js';
import { ProfileStore } from '../src/profiles.js';

const laps = Number(process.argv[2]) || 3;
const practiceSeconds = Number(process.argv[3]) || 45;
const FIELD = TEAMS.length * 2;
const PLAYER = 'perez';

const fmt = (t) => (t == null ? '--' : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`);

/** The same rule the game uses (main.js qualifyingSeconds). */
const qualifyingSeconds = (track) => Math.round(Math.max(150, track.estimatedLapTime() * 2.8));

function drive(race, limit) {
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, race.track);
  let t = 0;
  while (race.phase !== PHASE.FINISHED && t < limit) {
    race.step(PHYSICS_DT, race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race)));
    t += PHYSICS_DT;
  }
  return race.phase === PHASE.FINISHED;
}

// Saved the way the game saves it, and read back before every weekend.
const memory = new Map();
const storage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: (k) => memory.delete(k),
};
const store = new ProfileStore(storage);
store.saveWeekendChampionship(new Championship({ laps, weekend: true, practiceMinutes: 2 }).toJSON());

const problems = [];
const started = Date.now();
let champ = null;

for (;;) {
  champ = Championship.from(store.weekendChampionship());
  if (!champ.weekend) problems.push('the saved season lost its weekend flag');
  if (champ.complete) break;
  const trackId = champ.nextTrackId;
  const track = new Track(findTrack(trackId));
  const line = [`R${String(champ.round).padStart(2)} ${track.name.padEnd(13)}`];

  let qualifying = null;
  for (const base of SESSIONS) {
    const duration = base.kind === 'practice' ? practiceSeconds : qualifyingSeconds(track);
    const race = new RaceState(track, {
      mode: 1, laps, players: [{ driverId: PLAYER }],
      session: { ...base, duration }, onEvent() {},
    });
    if (!drive(race, duration + 400)) problems.push(`${track.name} ${base.short}: never ended`);
    const rows = race.sessionResults();
    if (rows.length !== FIELD) problems.push(`${track.name} ${base.short}: ${rows.length} classified`);
    const noTime = rows.filter((r) => r.bestLap == null).length;
    if (base.kind === 'qualifying') {
      if (noTime) problems.push(`${track.name} Q: ${noTime} without a time`);
      for (let i = 1; i < rows.length; i++) {
        if ((rows[i].bestLap ?? Infinity) < (rows[i - 1].bestLap ?? Infinity)) {
          problems.push(`${track.name} Q: not in lap-time order at P${i + 1}`);
        }
      }
      qualifying = rows;
      line.push(`pole ${rows[0].driver.code} ${fmt(rows[0].bestLap)}`);
    } else {
      line.push(`${base.short} ${rows[0].driver.code}${noTime ? ` (${noTime} no time)` : ''}`);
    }
  }

  const order = qualifying.map((r) => r.driver.id);
  const race = new RaceState(track, {
    mode: 1, laps, players: [{ driverId: PLAYER }], gridOrder: order, onEvent() {},
  });
  const slots = track.startingGrid(FIELD);
  race.grid.forEach((car, i) => {
    if (car.driver.id !== order[i] || car.gridPosition !== i + 1) {
      problems.push(`${track.name}: grid P${i + 1} is ${car.driver.code}, qualified ${order[i]}`);
    }
    if (Math.hypot(car.vehicle.x - slots[i].x, car.vehicle.z - slots[i].z) > 0.01) {
      problems.push(`${track.name}: ${car.driver.code} not standing on slot ${i + 1}`);
    }
  });
  if (!drive(race, 60 * 4 * laps)) problems.push(`${track.name}: race never finished`);
  const results = race.results();
  // The race ends when the player is home; everybody else is classified by distance,
  // exactly as in every other mode. All of them must be in the classification.
  if (results.length !== FIELD || !race.players[0].finished) {
    problems.push(`${track.name}: ${results.length} classified, player finished ${race.players[0].finished}`);
  }

  const { rows, fastestDriverId } = roundFromRace(race);
  champ.recordRound(trackId, rows, fastestDriverId);
  const scored = champ.results[champ.done - 1];
  if (Object.keys(scored.positions).length !== FIELD) problems.push(`${track.name}: not everybody was scored`);
  const pts = Object.values(scored.points).reduce((a, b) => a + b, 0);
  const expected = POINTS.reduce((a, b) => a + b, 0);
  if (pts < expected || pts > expected + FASTEST_LAP_POINT) problems.push(`${track.name}: ${pts} points given`);
  store.saveWeekendChampionship(champ.toJSON());

  const me = results.find((r) => r.driver.id === PLAYER);
  line.push(`won by ${results[0].driver.code} from P${results[0].gridPosition}`
    + ` · ${PLAYER.toUpperCase().slice(0, 3)} P${me.gridPosition}→P${me.position}`);
  console.log(line.join(' · '));
}

const standings = champ.standings();
const top = champ.championDriver();
console.log(`\nWorld Drivers' Champion: ${driverName(top.driver)} (${teamName(top.team)}) on ${top.points} points\n`);
for (const r of standings) {
  console.log(`  ${String(r.rank).padStart(2)}. ${driverName(r.driver).padEnd(22)} ${teamName(r.team).padEnd(14)} ${String(r.points).padStart(4)}`);
}
const total = standings.reduce((a, r) => a + r.points, 0);
const per = POINTS.reduce((a, b) => a + b, 0);
if (champ.done !== TRACKS.length) problems.push(`${champ.done} rounds done`);
if (total < per * TRACKS.length || total > (per + FASTEST_LAP_POINT) * TRACKS.length) {
  problems.push(`${total} points in all`);
}
if (standings.length !== FIELD) problems.push(`${standings.length} drivers in the final table`);

console.log(`\n${TRACKS.length} weekends, ${TRACKS.length * 6} sessions in ${((Date.now() - started) / 1000).toFixed(0)}s`);
if (problems.length) {
  console.log(`\nPROBLEMS (${problems.length}):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('No problems.');
