/**
 * Race penalties: the three the player can switch on or off before a race, and the
 * stewards who hand them out.
 *
 *   - TRACK LIMITS: a car with all four wheels past the white line counts a strike.
 *     The first two strikes are warnings; the third is a five-second penalty, and
 *     the count starts again.
 *   - COLLISION: running into the back of a car ahead, or steering into a car that
 *     is alongside, hard enough to be a real hit, is five seconds.
 *   - OTHER RACING VIOLATIONS: driving the wrong way round the circuit at speed is
 *     ten seconds; cutting across the outside of the track and coming back further
 *     up the road than you could have driven is five.
 *
 * Penalties are TIME penalties, exactly as in a real race: they are added to the
 * car's race time at the flag, and the finishing order is worked out again with
 * them included. They are handed only to player-driven cars, because they are the
 * player's choice - each player picks their own set on the driver screen.
 *
 * Deliberately free of any DOM or three.js, so it can be checked from node.
 */

/** The three switches, in the order the menu shows them. */
export const PENALTY_TYPES = [
  {
    id: 'trackLimits',
    name: 'Track Limits',
    blurb: 'Receive a penalty for repeatedly going outside the track boundaries.',
  },
  {
    id: 'collision',
    name: 'Collision Penalty',
    blurb: 'Receive a penalty for causing an avoidable collision with another car.',
  },
  {
    id: 'violations',
    name: 'Other Racing Violations',
    blurb: 'Receive a penalty for other serious racing-rule violations.',
  },
];

/** Every penalty is on unless the player turns it off. */
export const DEFAULT_PENALTIES = Object.freeze({
  trackLimits: true,
  collision: true,
  violations: true,
});

/** A complete, valid set of switches from whatever was saved (or nothing). */
export function normalisePenalties(saved) {
  const out = { ...DEFAULT_PENALTIES };
  if (saved && typeof saved === 'object') {
    for (const { id } of PENALTY_TYPES) {
      if (typeof saved[id] === 'boolean') out[id] = saved[id];
    }
  }
  return out;
}

/** Penalties switched off for nobody: what a car with no player settings gets. */
export const NO_PENALTIES = Object.freeze({
  trackLimits: false,
  collision: false,
  violations: false,
});

/* ------------------------------ the rules ------------------------------ */

/** Strikes before a track-limits penalty, and what it costs. */
export const TRACK_LIMIT_STRIKES = 3;
export const TRACK_LIMIT_SECONDS = 5;
/**
 * How far past the white line the middle of the car has to be before all four
 * wheels are over it. The car is about two metres wide.
 */
export const TRACK_LIMIT_MARGIN = 1.2;
/** A car crawling back after a spin is not gaining anything; this is km/h-free. */
const TRACK_LIMIT_MIN_SPEED = 8;          // m/s

export const COLLISION_SECONDS = 5;
/** Closing speed, m/s, below which contact is racing rather than a hit. */
const COLLISION_MIN_FORCE = 5;
/** One incident is one penalty, however many times the cars touch during it. */
const COLLISION_COOLDOWN = 5;             // s

export const WRONG_WAY_SECONDS = 10;
const WRONG_WAY_ANGLE = 2.2;              // rad, about 125 degrees off the track direction
const WRONG_WAY_MIN_SPEED = 8;            // m/s
const WRONG_WAY_TIME = 2.5;               // s of it before the stewards act

export const SHORTCUT_SECONDS = 5;
/**
 * A trip off the track is a shortcut when the car came back further round the lap
 * than the ground it actually covered can explain - by both of these.
 */
const SHORTCUT_MIN_GAIN = 30;             // m of lap gained beyond distance driven
const SHORTCUT_MIN_RATIO = 1.3;
/** Any one step moving the lap position further than this is a lookup glitch. */
const SHORTCUT_STEP_CAP = 3;              // m

/** Fresh per-car bookkeeping, put on each car by the race. */
export function penaltyState(settings) {
  return {
    settings: settings ? normalisePenalties(settings) : { ...NO_PENALTIES },
    seconds: 0,          // total time added so far
    list: [],            // [{ kind, reason, seconds, time }]
    strikes: 0,          // track-limit strikes since the last penalty
    totalStrikes: 0,
    outside: false,      // currently past the line?
    excursionGain: 0,    // lap gained during this trip off the track
    excursionDistance: 0,
    lastS: null,
    wrongWayTime: 0,
    wrongWayServed: false,
    lastCollision: -Infinity,
  };
}

/**
 * The stewards. One per race; asked about every player car every physics step.
 *
 * @param emit  (event) => void, used to tell the race (and the HUD) what happened
 */
export class Stewards {
  constructor(track, emit) {
    this.track = track;
    this.emit = emit;
  }

  award(car, kind, reason, seconds, time) {
    const p = car.penalty;
    p.seconds += seconds;
    p.list.push({ kind, reason, seconds, time });
    this.emit({ type: 'penalty', car, kind, reason, seconds, total: p.seconds });
  }

  /**
   * Called every physics step for each car, once its position is known.
   * @param inPit true while the car is anywhere in the pit lane or approaching it
   */
  watch(car, dt, time, inPit) {
    const p = car.penalty;
    if (!p || car.finished || car.retired) return;
    const s = p.settings;
    if (!s.trackLimits && !s.violations) return;

    const loc = car.loc;
    const v = car.vehicle;
    const L = this.track.length;

    /* --- track limits, and the shortcut check that rides along with it --- */
    const over = Math.abs(loc.lateral) - loc.width * 0.5;
    if (inPit) {
      // The pit lane is outside the white line on purpose.
      p.outside = false;
      p.lastS = loc.s;
    } else if (!p.outside) {
      if (over > TRACK_LIMIT_MARGIN && v.speed > TRACK_LIMIT_MIN_SPEED && car.started) {
        p.outside = true;
        p.excursionGain = 0;
        p.excursionDistance = 0;
        p.lastS = loc.s;
        if (s.trackLimits) {
          p.strikes++;
          p.totalStrikes++;
          if (p.strikes >= TRACK_LIMIT_STRIKES) {
            p.strikes = 0;
            this.award(car, 'trackLimits', 'Track limits', TRACK_LIMIT_SECONDS, time);
          } else {
            this.emit({
              type: 'penaltyWarning', car, kind: 'trackLimits',
              strikes: p.strikes, of: TRACK_LIMIT_STRIKES,
            });
          }
        }
      }
    } else {
      // Off the track: measure what this trip is gaining.
      let ds = loc.s - (p.lastS ?? loc.s);
      if (ds > L * 0.5) ds -= L;
      if (ds < -L * 0.5) ds += L;
      if (Math.abs(ds) <= SHORTCUT_STEP_CAP) p.excursionGain += ds;
      p.excursionDistance += v.speed * dt;
      p.lastS = loc.s;

      if (over < 0) {
        // Back on the asphalt: was that a shortcut?
        p.outside = false;
        const gained = p.excursionGain - p.excursionDistance;
        if (s.violations && gained > SHORTCUT_MIN_GAIN
            && p.excursionGain > p.excursionDistance * SHORTCUT_MIN_RATIO) {
          this.award(car, 'violations', 'Leaving the track and gaining an advantage',
            SHORTCUT_SECONDS, time);
        }
      }
    }

    /* --- driving the wrong way --- */
    if (s.violations && !inPit) {
      const trackDir = Math.atan2(loc.sample.dx, loc.sample.dz);
      let err = v.yaw - trackDir;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      // A spin points the car backwards for a moment; that is a mistake, not an offence.
      const backwards = Math.abs(err) > WRONG_WAY_ANGLE && v.speed > WRONG_WAY_MIN_SPEED
        && !v.spinning;
      if (backwards) {
        p.wrongWayTime += dt;
        if (p.wrongWayTime >= WRONG_WAY_TIME && !p.wrongWayServed) {
          p.wrongWayServed = true;
          this.award(car, 'violations', 'Driving the wrong way', WRONG_WAY_SECONDS, time);
        }
      } else if (Math.abs(err) < 1.2) {
        // Pointing the right way again: a fresh offence would be a fresh penalty.
        p.wrongWayTime = 0;
        p.wrongWayServed = false;
      }
    }
  }

  /**
   * Called for every hard contact between two cars. Decides whether either of them
   * caused it, and penalises a player who did (and has the penalty switched on).
   *
   * @param force closing speed of the contact, m/s
   */
  contact(a, b, force, time) {
    if (force < COLLISION_MIN_FORCE) return;
    for (const [car, other] of [[a, b], [b, a]]) {
      const p = car.penalty;
      if (!p || !p.settings.collision || car.finished) continue;
      if (time - p.lastCollision < COLLISION_COOLDOWN) continue;
      if (this.atFault(car, other)) {
        p.lastCollision = time;
        this.award(car, 'collision', `Causing a collision with ${other.driver.code}`,
          COLLISION_SECONDS, time);
      }
    }
  }

  /**
   * Who caused it? The car behind, if one ran into the back of the other; the car
   * that moved across, if they were side by side.
   */
  atFault(car, other) {
    const gap = this.track.deltaS(car.loc.s, other.loc.s);   // + means other is ahead
    const cv = car.vehicle, ov = other.vehicle;
    const smp = car.loc.sample;
    // Velocities along the track and across it, in the track's own frame.
    const vel = (veh) => {
      const s = Math.sin(veh.yaw), c = Math.cos(veh.yaw);
      const wx = veh.u * s + veh.v * c, wz = veh.u * c - veh.v * s;
      return { along: wx * smp.dx + wz * smp.dz, across: wx * smp.nx + wz * smp.nz };
    };
    const mine = vel(cv), theirs = vel(ov);

    if (gap > 1.5) {
      // They were ahead: did we run into them?
      return mine.along - theirs.along > 2;
    }
    if (gap >= -1.5) {
      // Alongside: did we move across into them?
      const towards = Math.sign(other.loc.lateral - car.loc.lateral) || 1;
      const mineAcross = mine.across * towards;
      const theirsAcross = -theirs.across * towards;
      return mineAcross > 1.5 && mineAcross > theirsAcross + 0.5;
    }
    return false;   // they ran into us
  }
}
