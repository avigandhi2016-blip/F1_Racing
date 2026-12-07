/**
 * Replay system (Product Spec section 10).
 *
 * Rebuilds the race from the recorded event snapshots - never from video (spec
 * section 13). Snapshots are stored 20 times a second and interpolated back into
 * smooth motion, so a five-minute race costs a couple of megabytes.
 *
 * The reel is exactly one minute long, shows key moments only, runs at normal speed
 * with no slow-motion, keeps the full HUD up, and lets the player switch cameras.
 * Player 1's moments come first, then Player 2's; AI moments are never shown.
 */
import { EVENT, SNAPSHOT_STRIDE } from '../race/raceState.js';

export const REPLAY_DURATION = 60;

/* ------------------------- posing from snapshots -------------------- */

/**
 * Puts every car where it was at a given moment of the race, interpolating between
 * the two snapshots either side of it.
 *
 * Shared by the highlights reel and by Movie mode, which want exactly the same thing
 * from different moments - the reel from inside its current clip, the movie from
 * wherever the player has scrubbed to. One copy, so the two can never drift apart.
 *
 * @param dt how much time the picture advanced by, used only to roll the wheels at a
 *           rate that matches what is on screen. Negative while rewinding.
 */
export function poseCarsAt(race, snapshots, t, dt = 1 / 60) {
  const snaps = snapshots;
  if (!snaps.length) return;

  // Snapshots are evenly spaced, so jump straight to roughly the right one.
  const rate = snaps.length > 1
    ? (snaps[snaps.length - 1].t - snaps[0].t) / (snaps.length - 1) : 1;
  let i = Math.max(0, Math.min(snaps.length - 1, Math.round((t - snaps[0].t) / rate)));
  while (i > 0 && snaps[i].t > t) i--;
  while (i < snaps.length - 2 && snaps[i + 1].t < t) i++;

  const a = snaps[i];
  const b = snaps[Math.min(snaps.length - 1, i + 1)];
  const span = b.t - a.t;
  const f = span > 1e-6 ? Math.max(0, Math.min(1, (t - a.t) / span)) : 0;

  race.cars.forEach((car, ci) => {
    const o = ci * SNAPSHOT_STRIDE;
    const v = car.vehicle;
    v.x = a.frame[o] + (b.frame[o] - a.frame[o]) * f;
    v.y = a.frame[o + 1] + (b.frame[o + 1] - a.frame[o + 1]) * f;
    v.z = a.frame[o + 2] + (b.frame[o + 2] - a.frame[o + 2]) * f;

    // Yaw needs shortest-arc interpolation or cars snap round at +/-pi.
    const y0 = a.frame[o + 3], y1 = b.frame[o + 3];
    let d = y1 - y0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    v.yaw = y0 + d * f;

    const speed = a.frame[o + 4] + (b.frame[o + 4] - a.frame[o + 4]) * f;
    v.u = speed; v.v = 0; v.r = 0;
    v.steer = a.frame[o + 5] + (b.frame[o + 5] - a.frame[o + 5]) * f;
    v.rpm = a.frame[o + 6] + (b.frame[o + 6] - a.frame[o + 6]) * f;
    // Wheels turn with the picture: faster when it is running fast, backwards when
    // it is being rewound, and not at all while it is paused.
    v.wheelSpin += (speed / 0.36) * dt;
    car.position = Math.round(a.frame[o + 7]);
    car.lapsCompleted = Math.round(a.frame[o + 8]);
  });
}

/** How much of the run-up and aftermath each kind of moment needs, in seconds. */
const CLIP_WINDOW = {
  [EVENT.SPIN_OFF]:      { pre: 2.6, post: 3.6 },
  [EVENT.TOP_SPEED]:     { pre: 2.6, post: 1.8 },
  [EVENT.OVERTAKE]:      { pre: 3.2, post: 3.0 },
  [EVENT.CLOSE_BATTLE]:  { pre: 2.4, post: 4.2 },
  [EVENT.FINISH_LINE]:   { pre: 4.4, post: 2.6 },
};

const CLIP_TITLE = {
  [EVENT.SPIN_OFF]: 'SPIN',
  [EVENT.TOP_SPEED]: 'TOP SPEED',
  [EVENT.OVERTAKE]: 'OVERTAKE',
  [EVENT.CLOSE_BATTLE]: 'WHEEL TO WHEEL',
  [EVENT.FINISH_LINE]: 'FINISH',
};

export class ReplayManager {
  /**
   * @param race  the finished RaceState
   */
  constructor(race) {
    this.race = race;
    this.snapshots = race.snapshots;
    // Playback rewinds each car's position and lap count to mid-race values, so the
    // final ones are kept here and put back afterwards - otherwise the results screen
    // shows mid-race standings after you watch a replay.
    this.finalState = race.cars.map((car) => ({
      car, position: car.position, lapsCompleted: car.lapsCompleted,
    }));
    this.clips = this.buildReel();
    this.clipIndex = 0;
    this.clipTime = 0;
    this.finished = !this.clips.length;
    this.endCard = 0;         // seconds spent on the closing positions card
    this.totalDuration = this.clips.reduce((a, c) => a + (c.end - c.start), 0);
  }

  /* ---------------------------- the reel ---------------------------- */

  buildReel() {
    const race = this.race;
    // AI moments are never shown (spec section 10).
    const playerEvents = race.events.filter((e) => e.playerIndex >= 0);
    if (!playerEvents.length) return [];

    const byPlayer = new Map();
    for (const e of playerEvents) {
      if (!byPlayer.has(e.playerIndex)) byPlayer.set(e.playerIndex, []);
      byPlayer.get(e.playerIndex).push(e);
    }

    const groups = [...byPlayer.keys()].sort((a, b) => a - b); // Player 1 first
    const selected = [];
    let budget = REPLAY_DURATION;

    for (const playerIndex of groups) {
      const events = byPlayer.get(playerIndex);
      // The finish always makes the cut; otherwise the most significant moments do.
      const ranked = [...events].sort((a, b) => {
        if (a.type === EVENT.FINISH_LINE) return -1;
        if (b.type === EVENT.FINISH_LINE) return 1;
        return b.importance - a.importance;
      });

      const share = budget * (playerIndex === groups[groups.length - 1] ? 1
        : 1 / (groups.length - groups.indexOf(playerIndex)));
      let used = 0;
      const chosen = [];

      for (const e of ranked) {
        const win = CLIP_WINDOW[e.type] || { pre: 2.5, post: 2.5 };
        const length = win.pre + win.post;
        if (used + length > share && chosen.length) continue;
        chosen.push({
          event: e,
          carIndex: e.carIndex,
          playerIndex,
          start: Math.max(0, e.time - win.pre),
          end: e.time + win.post,
          title: CLIP_TITLE[e.type] || e.type,
        });
        used += length;
      }

      // Within a player's block, moments run in the order they happened.
      chosen.sort((a, b) => a.start - b.start);
      selected.push(...this.mergeOverlaps(chosen));
      budget -= used;
      if (budget <= 1) break;
    }

    // Trim to exactly a minute if the last clip spills over.
    let total = 0;
    const out = [];
    for (const clip of selected) {
      const length = clip.end - clip.start;
      if (total + length > REPLAY_DURATION) {
        const room = REPLAY_DURATION - total;
        if (room > 1.2) {
          out.push({ ...clip, end: clip.start + room });
          total = REPLAY_DURATION;
        }
        break;
      }
      out.push(clip);
      total += length;
    }

    return this.padToDuration(out);
  }

  /**
   * The replay is always a minute (spec section 10). A clean race may not produce a
   * minute's worth of moments, so the clips we do have are lengthened around their
   * event - showing more of the approach and the aftermath - rather than padding
   * with filler or replaying the same footage twice.
   */
  padToDuration(clips) {
    if (!clips.length) return clips;
    const lastT = this.snapshots.length ? this.snapshots[this.snapshots.length - 1].t : 0;

    for (let round = 0; round < 14; round++) {
      const total = clips.reduce((a, c) => a + (c.end - c.start), 0);
      const missing = REPLAY_DURATION - total;
      if (missing < 0.3) break;

      // Share the shortfall only among clips that still have room to grow, so a clip
      // already butted against the start or end of the race does not absorb time that
      // then goes nowhere and leaves the reel short.
      const growable = clips.filter((c) => c.start > 0.001 || c.end < lastT - 0.001);
      if (!growable.length) break;
      const extra = missing / growable.length;

      for (const c of growable) {
        // Weighted toward the aftermath, which is usually the interesting half.
        const room = { back: c.start, front: lastT - c.end };
        let back = Math.min(room.back, extra * 0.4);
        let front = Math.min(room.front, extra * 0.6);
        // Whatever one end cannot take, give to the other.
        back = Math.min(room.back, back + Math.max(0, extra * 0.6 - front));
        front = Math.min(room.front, front + Math.max(0, extra * 0.4 - back));
        c.start -= back;
        c.end += front;
      }

      // Lengthening can make neighbouring clips overlap; fold those together so no
      // stretch of the race is ever shown twice.
      const byPlayer = new Map();
      for (const c of clips) {
        if (!byPlayer.has(c.playerIndex)) byPlayer.set(c.playerIndex, []);
        byPlayer.get(c.playerIndex).push(c);
      }
      const merged = [];
      for (const key of [...byPlayer.keys()].sort((a, b) => a - b)) {
        const group = byPlayer.get(key).sort((a, b) => a.start - b.start);
        merged.push(...this.mergeOverlaps(group));
      }
      const before = clips.length;
      clips = merged;
      // Nothing merged and nothing left to grow into: this is as long as it gets.
      if (clips.length === before
          && clips.every((c) => c.start <= 0.001 || c.end >= lastT - 0.001)) break;
    }

    // Never run over a minute.
    let total = 0;
    const capped = [];
    for (const c of clips) {
      const room = REPLAY_DURATION - total;
      if (room <= 0.2) break;
      const length = Math.min(c.end - c.start, room);
      capped.push({ ...c, end: c.start + length });
      total += length;
    }
    return capped;
  }

  /** Two moments a second apart should be one continuous shot, not a hard cut. */
  mergeOverlaps(clips) {
    const out = [];
    for (const clip of clips) {
      const last = out[out.length - 1];
      if (last && last.carIndex === clip.carIndex && clip.start <= last.end + 0.6) {
        last.end = Math.max(last.end, clip.end);
        if (clip.event.importance > last.event.importance) {
          last.title = clip.title;
          last.event = clip.event;
        }
      } else {
        out.push({ ...clip });
      }
    }
    return out;
  }

  /* --------------------------- playback ----------------------------- */

  get currentClip() { return this.clips[this.clipIndex] || null; }

  /** Seconds of reel played so far, for a progress bar. */
  get elapsed() {
    let t = 0;
    for (let i = 0; i < this.clipIndex; i++) t += this.clips[i].end - this.clips[i].start;
    return t + this.clipTime;
  }

  /**
   * Advance the reel. Always real time - no slow-motion anywhere (spec section 10).
   * @returns the car being followed, or null once the reel is over
   */
  update(dt) {
    const clip = this.currentClip;
    if (!clip) {
      this.endCard += dt;
      this.finished = this.endCard > 6;
      return null;
    }
    this.clipTime += dt;
    if (clip.start + this.clipTime >= clip.end) {
      this.clipIndex++;
      this.clipTime = 0;
      if (!this.currentClip) return null;
    }
    return this.race.cars[this.currentClip.carIndex];
  }

  /** True while the closing positions card should be on screen. */
  get showingEndCard() { return !this.currentClip; }

  /** Puts the final standings back after playback has finished. */
  restoreFinalState() {
    for (const s of this.finalState) {
      s.car.position = s.position;
      s.car.lapsCompleted = s.lapsCompleted;
    }
  }

  /**
   * Pose every car for the current moment of the reel, interpolating between the
   * two snapshots that bracket it.
   */
  applyPose() {
    const clip = this.currentClip;
    if (!clip) return;
    poseCarsAt(this.race, this.snapshots, clip.start + this.clipTime);
  }

  /** Text for the caption strip: what this moment is and who it belongs to. */
  captionFor() {
    const clip = this.currentClip;
    if (!clip) return null;
    const car = this.race.cars[clip.carIndex];
    const e = clip.event;
    let detail = '';
    if (e.type === EVENT.OVERTAKE) detail = e.data.gained ? `past ${e.data.rival}` : `by ${e.data.rival}`;
    if (e.type === EVENT.CLOSE_BATTLE) detail = `with ${e.data.rival}`;
    if (e.type === EVENT.TOP_SPEED) detail = `${Math.round(e.data.speed)} km/h`;
    if (e.type === EVENT.FINISH_LINE) detail = `P${e.data.position}`;
    return {
      title: clip.title,
      detail,
      driver: car.driver,
      team: car.team,
      raceTime: e.time,
      playerLabel: this.race.mode === 2 ? `PLAYER ${clip.playerIndex + 1}` : '',
    };
  }
}
