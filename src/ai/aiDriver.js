import { aiCoolingEffort } from '../race/temperature.js';

/**
 * AI driver (Product Spec section 9).
 *
 * Each bot drives the same physics as the player - no rubber-banding, no cheating
 * grip. It follows the racing line with a pure-pursuit steering controller, uses
 * the track's pre-computed speed profile to know when to brake, and then layers on
 * racecraft: picking a side to overtake, edging across to defend, backing out when
 * a move will not work, and occasionally overdriving a corner and losing the car.
 *
 * Cheap by design (spec section 13): a few dozen arithmetic operations per car per
 * frame, one nearest-rival scan, and a decision refresh only every 0.2 s.
 */

const DECISION_INTERVAL = 0.2;

export class AIDriver {
  constructor(car, track) {
    this.car = car;                 // the race entry: { vehicle, driver, team, loc, ... }
    this.track = track;
    const d = car.driver;

    // Pace spread across the field, worth roughly 2-3 s a lap from best to worst -
    // about what separates a real front-runner from a backmarker.
    this.basePace = 0.925 + 0.075 * d.skill;
    this.pace = this.basePace;
    this.aggression = d.aggression;
    this.consistency = d.consistency;

    this.passOffset = 0;            // lateral metres away from the racing line
    this.targetPassOffset = 0;
    this.decisionTimer = Math.random() * DECISION_INTERVAL;
    this.mistake = null;
    this.mistakeCooldown = 4 + Math.random() * 8;
    this.blockedTimer = 0;
    this.recovering = false;
    this.input = { throttle: 0, brake: 0, steer: 0 };
  }

  /** World point -> car-local (x right, z forward). */
  toLocal(x, z) {
    const v = this.car.vehicle;
    const dx = x - v.x, dz = z - v.z;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    return { x: dx * c - dz * s, z: dx * s + dz * c };
  }

  update(dt, cars, raceControl) {
    const v = this.car.vehicle;
    const track = this.track;
    const loc = this.car.loc;
    const speed = v.speed;

    this.decisionTimer -= dt;
    if (this.decisionTimer <= 0) {
      this.decisionTimer = DECISION_INTERVAL;
      this.think(cars);
    }

    /* ---------- mistakes: overdriving a corner, occasionally ---------- */
    this.mistakeCooldown -= dt;
    if (this.mistake) {
      this.mistake.t -= dt;
      if (this.mistake.t <= 0) this.mistake = null;
    } else if (this.mistakeCooldown <= 0) {
      this.mistakeCooldown = 6 + Math.random() * 14;
      // Only in a corner, and only for drivers whose consistency lets them down.
      const upcoming = track.lineAtS(loc.s + 40);
      const inCorner = Math.abs(upcoming.k) > 0.006;
      if (inCorner && Math.random() > this.consistency * 0.985) {
        this.mistake = Math.random() < 0.6
          ? { type: 'overdrive', t: 1.4 + Math.random() }   // too much speed in
          : { type: 'twitch', t: 0.7, dir: Math.random() < 0.5 ? -1 : 1 };
      }
    }

    /* ---------- recovery: spun, facing the wrong way, or in the grass ---------- */
    const trackDir = Math.atan2(loc.sample.dx, loc.sample.dz);
    let headingError = v.yaw - trackDir;
    while (headingError > Math.PI) headingError -= Math.PI * 2;
    while (headingError < -Math.PI) headingError += Math.PI * 2;

    // Bogged down somewhere - needs the recovery routine even if pointing forwards.
    this.stuckTimer = speed < 2.5 ? (this.stuckTimer || 0) + dt : 0;

    if (Math.abs(headingError) > 1.7 || (v.spinning && speed < 14) || this.stuckTimer > 1.5) {
      this.recovering = true;
    } else if (this.recovering && Math.abs(headingError) < 0.5 && this.stuckTimer === 0) {
      // Deliberately does NOT wait until back on the asphalt: normal driving already
      // aims at the racing line and caps its speed off-track, so it can rejoin itself.
      this.recovering = false;
    }
    if (this.recovering) {
      this.recover(headingError, loc, speed);
      return this.input;
    }

    /* ---------- where do we want to be? ----------
     * Lookahead shortens in tight corners. Aiming 20 m up the road through a 30 m
     * radius hairpin puts the target 40 degrees around the arc, which made the
     * controller saturate the steering and throw the car off the road on exit.  */
    const nearK = Math.abs(this.track.lineAtS(loc.s + 8).k);
    const tightness = Math.min(0.6, nearK * 42);
    const lookahead = Math.min(46, Math.max(8, 6 + speed * 0.55)) * (1 - tightness);
    const aimS = loc.s + lookahead;
    const aimLine = track.lineAtS(aimS);
    const aimSample = track.sampleAtS(aimS);

    // Blend the pass offset in gradually so bots do not snap sideways.
    this.passOffset += (this.targetPassOffset - this.passOffset) * Math.min(1, dt * 2.5);
    const maxOffset = Math.max(0, aimSample.width * 0.5 - 1.5);
    let wantLateral = aimLine.offset + this.passOffset;
    wantLateral = Math.max(-maxOffset, Math.min(maxOffset, wantLateral));

    const aimX = aimSample.x + aimSample.nx * wantLateral;
    const aimZ = aimSample.z + aimSample.nz * wantLateral;

    /* ---------- steering: pure pursuit, with a yaw damper ---------- */
    const local = this.toLocal(aimX, aimZ);
    let steerCmd = Math.atan2(local.x, Math.max(2, local.z)) * 1.5;
    // Damp the ERROR against the yaw rate this corner actually needs, never the
    // yaw rate itself - damping the rate itself cancels the steering mid-corner
    // and washes the car straight off the outside of every fast bend.
    const desiredYaw = speed * this.track.lineAtS(loc.s).k;
    steerCmd -= (v.r - desiredYaw) * 0.20;
    if (this.mistake?.type === 'twitch') steerCmd += this.mistake.dir * 0.35;
    this.input.steer = Math.max(-1, Math.min(1, steerCmd));

    /* ---------- speed: from the track's own profile ---------- */
    let pace = this.pace;
    if (this.mistake?.type === 'overdrive') pace *= 1.11;
    // Give up a little pace when running off the ideal line - less grip available.
    if (Math.abs(this.passOffset) > 1.5) pace *= 0.985;
    // Looking after a hot engine: a running-hot car drives a little under its best
    // pace, and lifts before the end of the straights (below), until it cools.
    const cooling = aiCoolingEffort(this.car.temperature?.temp ?? 0);
    pace *= 1 - 0.05 * cooling;

    let targetSpeed = track.lineAtS(loc.s + Math.min(18, speed * 0.25)).v * pace;

    // Off the road: get back on before trying to be fast.
    if (!loc.onTrack) targetSpeed = Math.min(targetSpeed, 34);

    /* ---------- following the car in front ----------
     * Matches the car directly in front and adds speed as the gap opens. It must NOT
     * scale that car's speed down by a factor: in a queue that compounds - 0.94 of
     * 0.94 of 0.94 - and the back of the field decays to walking pace. */
    if (this.blockerGap !== undefined && this.blockerSpeed !== undefined) {
      const follow = this.blockerSpeed + (this.blockerGap - 6) * 1.6;
      targetSpeed = Math.min(targetSpeed, Math.max(4, follow));
    }

    const err = targetSpeed - speed;
    if (err > 0) {
      this.input.throttle = Math.min(1, 0.25 + err * 0.30);
      // Lift and coast: near the top of the straight, short-shift and ease off. Costs
      // little time and takes load - and heat - out of the engine.
      if (cooling > 0 && speed > targetSpeed * 0.9) this.input.throttle *= 1 - 0.55 * cooling;
      // And short-shift everywhere: never the last of the throttle while it is hot.
      if (cooling > 0) this.input.throttle = Math.min(this.input.throttle, 1 - 0.35 * cooling);
      this.input.brake = 0;
    } else {
      this.input.throttle = 0;
      this.input.brake = Math.min(1, -err * 0.16);
    }

    /* ---------- feed the throttle in, like a real driver ----------
     * A tyre only has so much grip: spend it all cornering and there is none left
     * to put the power down. Bots that went to full throttle at the apex snapped
     * into oversteer on the way out of every slow corner.                        */
    if (this.input.throttle > 0) {
      const latDemand = Math.min(1, (speed * speed * Math.abs(nearK)) / 42);
      const cornerLimit = 1 - 0.55 * latDemand * latDemand;
      // Back off if the REAR is letting go. Reacting to total tyre saturation instead
      // meant lifting for understeer too, which is not a throttle problem - it pinned
      // the throttle at its floor through every corner and lost enormous time.
      const slipLimit = v.rearSlip > 0.25 ? Math.max(0.45, 1 - (v.rearSlip - 0.25) * 1.6) : 1;
      this.input.throttle *= Math.max(0.40, Math.min(cornerLimit, slipLimit));
    }

    // Standing start, or rolling out of a spin: get going, unless there is genuinely
    // a car right in front of the nose.
    if (speed < 3 && !this.recovering && !(this.blockerGap !== undefined && this.blockerGap < 7)) {
      this.input.throttle = 1;
      this.input.brake = 0;
    }

    return this.input;
  }

  /** Straighten up and rejoin the circuit safely. */
  recover(headingError, loc, speed) {
    const facingBackwards = Math.abs(headingError) > 1.7;

    if (facingBackwards && speed < 12) {
      // Reverse out, steering so the nose swings back toward the racing direction.
      // In reverse the car pivots the other way, hence the flipped steering.
      this.input.throttle = 0;
      this.input.brake = 1;
      this.input.steer = headingError > 0 ? 1 : -1;
    } else if (speed < 2.5) {
      // Pointing more or less the right way but stopped: just drive out of it,
      // aiming back toward the middle of the road.
      this.input.throttle = 0.5;
      this.input.brake = 0;
      const wantLateral = Math.max(-1, Math.min(1, -loc.lateral * 0.12));
      this.input.steer = Math.max(-1, Math.min(1, -headingError * 1.2 + wantLateral));
    } else {
      // Sliding, or crawling through the grass: point the wheels where we want to go.
      // Enough throttle to actually drag itself back to the road, not just idle along.
      this.input.throttle = speed < 20 ? (loc.onTrack ? 0.30 : 0.60) : 0;
      this.input.brake = speed > 30 ? 0.35 : 0;
      const wantLateral = -loc.lateral * 0.06;
      this.input.steer = Math.max(-1, Math.min(1, -headingError * 1.4 + wantLateral));
    }
  }

  /** Racecraft, refreshed a few times a second. */
  think(cars) {
    const track = this.track;
    const me = this.car;
    const myS = me.loc.s;
    const mySpeed = me.vehicle.speed;

    let ahead = null, aheadGap = Infinity;
    let behind = null, behindGap = Infinity;
    // The blocker is whoever is physically in front of our nose. Kept separate from
    // `ahead`, which is about position on the track.
    let blocker = null, blockerGap = Infinity;

    for (const other of cars) {
      if (other === me || other.retired) continue;
      const gap = track.deltaS(myS, other.loc.s);
      if (gap > 0 && gap < aheadGap && gap < 60) { aheadGap = gap; ahead = other; }
      if (gap < 0 && -gap < behindGap && -gap < 30) { behindGap = -gap; behind = other; }

      // Geometric test: is this car actually in front of us, right now?
      const local = this.toLocal(other.vehicle.x, other.vehicle.z);
      if (local.z > 1.5 && local.z < 14 && Math.abs(local.x) < 2.8 && local.z < blockerGap) {
        blockerGap = local.z;
        blocker = other;
      }
    }

    this.gapAhead = ahead ? aheadGap : undefined;
    this.aheadSpeed = ahead ? ahead.vehicle.speed : undefined;
    this.aheadLateralGap = ahead ? Math.abs(ahead.loc.lateral - me.loc.lateral) : undefined;

    /* Who we actually have to slow down for.
     *
     * This has to be the car geometrically in front, not the car ahead on track
     * position. Distance-along-the-track is not a strict ordering when cars are
     * overlapping in a scrum: A can read B as ahead, B read C, and C read A. Each
     * then targets a little less than the next, the speeds spiral down around the
     * loop, and three cars crawl nose-to-tail at walking pace for the rest of the
     * race. Being in front of someone's nose cannot form a cycle.                */
    this.blockerGap = blocker ? blockerGap : undefined;
    this.blockerSpeed = blocker ? blocker.vehicle.speed : undefined;

    // Drivers are not metronomes: a little lap-to-lap variation, more from the
    // less consistent ones, keeps the field shuffling.
    this.pace = this.basePace * (1 + (Math.random() - 0.5) * 0.03 * (1.2 - this.consistency));

    const lineOffset = track.lineAtS(myS + 25).offset;
    const width = track.sampleAtS(myS + 25).width;
    const limit = Math.max(0, width * 0.5 - 1.6);

    let want = 0;

    /* --- overtake: is the car ahead slow enough to be worth a look? --- */
    if (ahead && aheadGap < 42) {
      const closing = mySpeed - ahead.vehicle.speed;
      const worthIt = closing > 1.2 || aheadGap < 14;
      if (worthIt) {
        // Go to whichever side has more room, biased away from where they are.
        const theirOffset = ahead.loc.lateral;
        const roomLeft = limit + Math.min(0, theirOffset) - lineOffset;
        const roomRight = limit - Math.max(0, theirOffset) + lineOffset;
        const side = roomLeft > roomRight ? -1 : 1;
        const commitment = 0.5 + this.aggression * 0.9;
        want = side * (2.2 * commitment) - lineOffset * 0.35;
        this.blockedTimer += DECISION_INTERVAL;
      } else {
        this.blockedTimer = 0;
      }
      // Stuck behind for a while: tuck into the slipstream and wait for the straight.
      if (this.blockedTimer > 4 && Math.abs(track.lineAtS(myS + 60).k) < 0.004) {
        want = -ahead.loc.lateral * 0.4;
      }
    } else {
      this.blockedTimer = 0;
    }

    /* --- defend: cover the inside if someone is on our gearbox --- */
    if (!ahead && behind && behindGap < 18) {
      const nextK = track.lineAtS(myS + 45).k;
      // Positive curvature is a right-hander, and positive lateral is to the right,
      // so the inside of the coming corner is the side the curvature points to.
      const inside = nextK > 0 ? 1 : -1;
      const defend = inside * 1.5 * (0.4 + this.aggression * 0.8);
      want = Math.abs(defend) > Math.abs(want) ? defend : want;
    }

    this.targetPassOffset = Math.max(-limit, Math.min(limit, want));
  }
}
