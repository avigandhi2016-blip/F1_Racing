/**
 * The championship - a season of all nine circuits.
 *
 * You race the calendar in order. After every race the finishers score points, and
 * each team's points are its two drivers' points added together. When the last race
 * is done, the team with the most points wins the championship.
 *
 * Points are awarded to every one of the 22 drivers, human or AI, so a season is
 * really a record of the 22 cars rather than of whoever happens to be playing. That
 * means a half-finished season can be picked up again later even if somebody chooses
 * a different driver for the next round.
 *
 * Standings are worked out by replaying the stored round results every time, rather
 * than by keeping a running total. It is a handful of rounds, so the cost is nothing,
 * and it means a saved season can never drift out of step with itself.
 *
 * No DOM and no three.js in here, so the whole thing runs under node.
 */
import { TEAMS, fieldWithCustoms } from './data/teams.js';
import { TRACKS } from './data/tracks.js';

/** Points for the top ten finishers, in order. */
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

/** One extra point for the fastest lap, but only inside the points. */
export const FASTEST_LAP_POINT = 1;

/** The calendar: every circuit, easiest first - the same order as the menu. */
export const CALENDAR = TRACKS.map((t) => t.id);

const FORMAT_VERSION = 1;

export class Championship {
  /**
   * @param opts.laps    laps per race, the same for every round
   * @param opts.rounds  circuit ids in order (defaults to the full calendar)
   */
  constructor({
    laps = 5, rounds = CALENDAR, results = [], customs = [], id = null, eventTime = 'day',
    weekend = false, practiceMinutes = 2,
  } = {}) {
    /* A Championship-mode season: every round is a full weekend - four practice
     * sessions, qualifying, then the race from the grid qualifying set. Saved apart
     * from an ordinary season, so the two never overwrite each other. */
    this.weekend = !!weekend;
    this.practiceMinutes = practiceMinutes;
    this.laps = laps;
    // Day, evening or night: the same for every round, like the race length.
    this.eventTime = eventTime || 'day';
    this.rounds = [...rounds];
    this.results = results.map((r) => ({ ...r }));
    /**
     * Custom drivers taking part this season. Stored with the season, so a table
     * loaded back after the window was closed still knows who "MAX 2" was and which
     * team's points they count towards.
     */
    this.customs = customs.map((c) => ({ ...c }));
    // Identifies this particular season, so a prize driver can be tied to it.
    this.id = id || `s${Date.now().toString(36)}`;
  }

  static from(json) {
    if (!json || json.version !== FORMAT_VERSION) return null;
    if (!Array.isArray(json.rounds) || !json.rounds.length) return null;
    // Drop any round whose circuit no longer exists rather than crashing later.
    const rounds = json.rounds.filter((id) => CALENDAR.includes(id));
    if (!rounds.length) return null;
    const results = (Array.isArray(json.results) ? json.results : [])
      .filter((r) => r && r.points && r.positions)
      .slice(0, rounds.length);
    return new Championship({
      laps: json.laps || 5,
      rounds,
      results,
      customs: Array.isArray(json.customs) ? json.customs : [],
      id: json.id,
      eventTime: json.eventTime || 'day',
      weekend: !!json.weekend,
      practiceMinutes: json.practiceMinutes || 2,
    });
  }

  toJSON() {
    return {
      version: FORMAT_VERSION,
      id: this.id,
      laps: this.laps,
      eventTime: this.eventTime,
      weekend: this.weekend,
      practiceMinutes: this.practiceMinutes,
      rounds: this.rounds,
      results: this.results,
      customs: this.customs,
    };
  }

  /** Registers a custom driver as part of this season, if it is not already. */
  addCustom(custom) {
    if (!custom || this.customs.some((c) => c.id === custom.id)) return;
    this.customs.push({ id: custom.id, name: custom.name, teamId: custom.teamId });
  }

  /**
   * The 22 cars this season is contested by - the regular field with any custom
   * drivers put into their team's seats.
   */
  entries() { return fieldWithCustoms(this.customs, this.customs.map((c) => c.id)); }

  /* --------------------------- where we are --------------------------- */

  /** How many races have been run. */
  get done() { return this.results.length; }

  /** 1-based number of the race about to be run. */
  get round() { return Math.min(this.results.length + 1, this.rounds.length); }

  get total() { return this.rounds.length; }

  get complete() { return this.results.length >= this.rounds.length; }

  /** Circuit id of the next race, or null once the season is over. */
  get nextTrackId() {
    return this.complete ? null : this.rounds[this.results.length];
  }

  /** True while the season is still winnable by more than one team. */
  get lastRound() { return !this.complete && this.results.length === this.rounds.length - 1; }

  /* ---------------------------- scoring ------------------------------- */

  /**
   * Files one race.
   *
   * @param rows            [{ driverId, position }] for every finisher
   * @param fastestDriverId who set the fastest lap, or null
   */
  recordRound(trackId, rows, fastestDriverId = null) {
    const points = {};
    const positions = {};

    for (const row of rows) {
      if (!row || !row.driverId) continue;
      positions[row.driverId] = row.position;
      const scored = POINTS[row.position - 1] || 0;
      if (scored) points[row.driverId] = scored;
    }

    // The fastest-lap point only counts if they also finished in the points, which
    // is how the real rule works - it stops a car three laps down from scoring.
    const fastestPos = positions[fastestDriverId];
    if (fastestDriverId && fastestPos && fastestPos <= POINTS.length) {
      points[fastestDriverId] = (points[fastestDriverId] || 0) + FASTEST_LAP_POINT;
    }

    this.results.push({ trackId, points, positions, fastest: fastestDriverId || null });
    return { points, positions };
  }

  /* --------------------------- standings ------------------------------ */

  /**
   * Driver standings, best first.
   * Each row carries `gained`, the points from the most recent race, so the screen
   * can show what just changed.
   */
  standings() {
    const rows = this.entries().map(({ team, driver }) => ({
      driver, team, points: 0, wins: 0, podiums: 0, gained: 0, finishes: [],
    }));
    const byId = new Map(rows.map((r) => [r.driver.id, r]));
    const last = this.results.length - 1;

    this.results.forEach((round, index) => {
      for (const [driverId, scored] of Object.entries(round.points)) {
        const row = byId.get(driverId);
        if (!row) continue;
        row.points += scored;
        if (index === last) row.gained = scored;
      }
      for (const [driverId, position] of Object.entries(round.positions)) {
        const row = byId.get(driverId);
        if (!row) continue;
        row.finishes.push(position);
        if (position === 1) row.wins++;
        if (position <= 3) row.podiums++;
      }
    });

    rows.sort(compareEntries);
    rows.forEach((row, i) => { row.rank = i + 1; });
    return rows;
  }

  /** Team standings, best first: each team's two drivers added together. */
  teamStandings() {
    const drivers = this.standings();
    const rows = TEAMS.map((team) => ({
      team,
      points: 0,
      wins: 0,
      gained: 0,
      finishes: [],
      drivers: drivers.filter((d) => d.team.id === team.id)
        .sort((a, b) => a.rank - b.rank),
    }));

    for (const row of rows) {
      for (const d of row.drivers) {
        row.points += d.points;
        row.wins += d.wins;
        row.gained += d.gained;
        row.finishes.push(...d.finishes);
      }
    }

    rows.sort(compareEntries);
    rows.forEach((row, i) => { row.rank = i + 1; });
    return rows;
  }

  /** The winning team, once the season is over. */
  championTeam() { return this.complete ? this.teamStandings()[0] : null; }

  /** The winning driver, once the season is over. */
  championDriver() { return this.complete ? this.standings()[0] : null; }

  /**
   * Whether the leader cannot now be caught - true only when it is settled.
   * Used to say "champions!" on the standings screen at the right moment.
   */
  decided() {
    const rows = this.teamStandings();
    if (rows.length < 2) return true;
    const racesLeft = this.rounds.length - this.results.length;
    // The most a team can add is both cars scoring a win and a fastest lap.
    const most = racesLeft * (POINTS[0] + POINTS[1] + FASTEST_LAP_POINT);
    return rows[0].points - rows[1].points > most;
  }
}

/**
 * Points first; level on points, whoever has the better run of results.
 * "Better" means more wins, and if those are level too, more second places, then
 * more thirds, and so on - the same countback the real championship uses.
 */
function compareEntries(a, b) {
  if (b.points !== a.points) return b.points - a.points;
  for (let position = 1; position <= 20; position++) {
    const countA = a.finishes.filter((p) => p === position).length;
    const countB = b.finishes.filter((p) => p === position).length;
    if (countA !== countB) return countB - countA;
  }
  return 0;
}

/**
 * Turns a finished race into the rows recordRound wants.
 * Kept here so the game and the tests agree on how a race is read.
 */
export function roundFromRace(race) {
  const rows = race.results().map((r) => ({
    driverId: r.driver.id,
    position: r.position,
  }));
  const fastest = race.fastestLap();
  return { rows, fastestDriverId: fastest ? fastest.driver.id : null };
}
