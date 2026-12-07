/**
 * Pit strategy: how long each team's stop takes, how many stops a race has, and which
 * laps they fall on.
 *
 * Two separate things, worth keeping apart:
 *
 *   - HOW LONG A STOP TAKES is a team matter. Every team has its own average time
 *     over the wheel gun (`pitStopSeconds` in data/teams.js): Racing Bull are the
 *     quickest at 2.50 seconds, McLaren the slowest at 3.55. Over a second between the
 *     best crew and the worst is most of a place on the road, which is what makes a
 *     pit crew worth having.
 *
 *   - HOW MANY STOPS is a race matter, and it is the same for everybody. Whatever the
 *     race asks for it asks of all fourteen cars equally, so nobody wins or loses a
 *     place because the strategy handed them a spare stop. The count comes from the
 *     race length (RACE_LENGTHS in raceState.js), never from the team.
 *
 * So two cars pitting the same number of times still come out at different moments,
 * because one crew is faster than the other. That is the whole point of the figures.
 *
 * WHEN each car stops is the same for everybody too. The whole field comes in on
 * the same laps, so a race is decided by driving and by how quick each crew is,
 * never by being handed a different set of laps to somebody else.
 *
 * That does mean fourteen cars arrive in the pit lane together. The lane copes: a car
 * is held in its box until there is a gap in the fast lane to be released into (see
 * PIT_MERGE_* in raceState.js), so the queue costs time rather than wedging anybody.
 * Waiting for traffic is part of pitting with everybody else.
 *
 * Deliberately free of any DOM or three.js: given a team and a lap count it answers
 * with numbers, so the whole thing can be checked from node without running a race.
 */
import { TEAMS } from '../data/teams.js';

/** What a team with no figure of its own is assumed to take, in seconds. */
export const DEFAULT_STOP_SECONDS = 3.0;

/**
 * How long this team's crew take over a stop, in seconds.
 *
 * The car is stationary for exactly this long. It does not include the run down the
 * pit lane at the limiter, which is the same for everybody and costs rather more than
 * the stop itself.
 */
export function stopSecondsFor(team) {
  const quoted = team?.pitStopSeconds;
  return typeof quoted === 'number' && quoted > 0 ? quoted : DEFAULT_STOP_SECONDS;
}

/** The quickest and slowest crews on the grid, for anything that wants to say so. */
export function stopSecondsRange() {
  const times = TEAMS.map(stopSecondsFor);
  return { fastest: Math.min(...times), slowest: Math.max(...times) };
}

/**
 * The earliest lap a car may come in on.
 *
 * Never the first. The pit entry sits just after the start line, so a stop booked for
 * lap one has the car peeling into the pit lane a few metres after the lights go out,
 * before it has raced anybody - and because the pit code takes the throttle on the
 * run down to the entry, the driver spends the opening seconds of the race with no
 * control over their own speed. Everybody completes a racing lap first.
 */
export const FIRST_STOP_LAP = 2;

/**
 * The most stops that will physically fit in a race of this length.
 *
 * A car comes in DURING a lap, so the slots run from the second lap to the one before
 * last - it has to race a lap before the first stop and complete one after the last.
 */
export function maxStops(laps) {
  return Math.max(0, laps - FIRST_STOP_LAP);
}

/**
 * How many stops a race of this length can actually run.
 *
 * The wanted count comes from the race length itself (RACE_LENGTHS), and is passed in
 * rather than looked up here - that keeps this file from having to know about
 * raceState, which already knows about this one.
 */
export function stopsForRace(laps, wanted) {
  return Math.max(0, Math.min(maxStops(laps), Math.floor(wanted || 0)));
}

/**
 * Which laps those stops fall on, spread evenly through the race.
 *
 * Evenly is what a real strategy does with equal stints, and it is what stops the
 * whole field arriving at one end of the race.
 *
 * The laps returned are the ones a car comes in DURING, so they run from
 * FIRST_STOP_LAP to laps-1: never the opening lap, and never the final one.
 *
 * Every car in the race gets this same answer: one set of laps for the whole field.
 *
 * @returns an ascending array of lap numbers, possibly empty
 */
export function planStopLaps(stops, laps) {
  const wanted = Math.max(0, Math.min(maxStops(laps), Math.floor(stops)));
  if (wanted === 0) return [];

  const first = FIRST_STOP_LAP;
  const last = laps - 1;
  if (last < first) return [];
  const out = [];
  for (let i = 1; i <= wanted; i++) {
    // Cut the race into `wanted + 1` equal stints and stop on the joins.
    let lap = Math.round((laps * i) / (wanted + 1));
    lap = Math.min(last, Math.max(first, lap));

    /* Rounding and clamping can land two stops on the same lap in a short race.
     * Nudging the duplicate along keeps the COUNT right, which is the one thing that
     * has to hold - quietly dropping it would give this car a different race to
     * everybody else's. */
    while (out.includes(lap) && lap < last) lap++;
    while (out.includes(lap) && lap > first) lap--;
    if (!out.includes(lap)) out.push(lap);
  }
  return out.sort((a, b) => a - b);
}

/**
 * The plan for one car - which is the plan for every car.
 *
 * The team is still taken, and still ignored for the laps: which team you drive for
 * decides how quick your stop is, never when you take it. Kept in the signature
 * because the caller has it and because a plan is asked for per car.
 *
 * @returns an ascending array of lap numbers
 */
export function planPitStops(team, laps, wanted) {
  return planStopLaps(stopsForRace(laps, wanted), laps);
}
