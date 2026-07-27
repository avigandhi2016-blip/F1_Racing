/**
 * Car physics (Product Spec section 9).
 *
 * A single-track ("bicycle") model with real slip angles, load transfer, an engine
 * torque curve through an 8-speed gearbox, aerodynamic drag and downforce, and a
 * friction circle limiting how much grip can be spent cornering vs accelerating.
 * No boosts, no scripted drift, no slow-motion.
 *
 * Deliberately forgiving where a keyboard would otherwise make the car undrivable:
 * steering is rate-limited and speed-sensitive, and traction control caps drive
 * force at the grip actually available. Both are real racing-car systems, and both
 * can be dialled back per driver via `assist`.
 *
 * Pure maths - no three.js - so it can be exercised from node.
 */

const GRAVITY = 9.81;

export const CAR = {
  mass: 798,               // kg, minimum F1 weight with driver
  wheelbase: 3.6,          // m
  cgToFront: 1.98,         // m  (45/55 front/rear weight split)
  cgToRear: 1.62,          // m
  cgHeight: 0.30,          // m, low - matters for load transfer
  yawInertia: 1050,        // kg m^2
  wheelRadius: 0.36,       // m
  trackWidth: 2.0,         // m, for collisions
  length: 5.5,             // m, for collisions

  // Engine: torque (Nm) against rpm. Peak power ~735 kW at 12500 rpm.
  torqueCurve: [
    [0, 200], [3000, 300], [5000, 420], [7000, 520],
    [9000, 585], [10500, 600], [12500, 561], [14000, 500], [15200, 380],
  ],
  idleRpm: 3800,
  revLimit: 15000,
  shiftUpRpm: 14300,
  shiftDownRpm: 9200,
  // Gear ratio x final drive, first through eighth.
  totalRatios: [15.70, 13.53, 11.66, 10.05, 8.66, 7.46, 6.43, 5.54],
  drivetrainEfficiency: 0.92,

  // Aerodynamics: force = coef * v^2
  dragCoef: 0.85,          // 0.5 * rho * Cd * A
  downforceCoef: 3.10,     // 0.5 * rho * Cl * A
  downforceFrontShare: 0.44,

  // Tyres
  gripPeak: 1.75,          // mu on clean asphalt
  corneringStiffnessFront: 105000, // N per rad of slip
  corneringStiffnessRear: 135000,
  rollingResistance: 260,  // N

  brakeForceMax: 35000,    // N total
  brakeFrontShare: 0.60,

  /* Steering. These are the car's own limits; how gently a given DRIVER winds the
   * wheel on is a per-driver setting - see PLAYER_ASSIST below. */
  maxSteerAngle: 0.30,     // rad of lock available at parking speed
  steerRate: 3.4,          // rad/s the wheel winds on while a key is held
  steerReturnRate: 5.0,    // rad/s it straightens when the key is released
  speedSensitivity: 0.00050, // how quickly available lock falls away with speed
  minSteerFraction: 0.30,  // lock still available flat out, as a fraction of the max
};

export const SURFACE_GRIP = {
  asphalt: 1.0,
  kerb: 0.86,
  grass: 0.44,
};

/**
 * Extra rolling drag by surface (N) - why running wide costs you real time.
 *
 * Must stay comfortably below the drive force a car can actually put down on that
 * surface. On grass the rear tyres can only transmit around 2700 N, so a drag figure
 * above that leaves a car that spins onto the grass unable to move under its own
 * power ever again - it crawls to a halt and is stranded for the rest of the race.
 */
export const SURFACE_DRAG = {
  asphalt: 0,
  kerb: 350,
  grass: 1800,
};

/** Driver-facing assists. Lower = more of a handful. */
export const ASSIST_PRESETS = {
  // tractionControl is the fraction of the grip REMAINING after cornering that the
  // engine may use, so it can be high without causing corner-exit oversteer.
  forgiving: { tractionControl: 0.95, steerAssist: 0.55, stabilityControl: 0.45 },
  raw:       { tractionControl: 0.0,  steerAssist: 0.0,  stabilityControl: 0.0 },
};

/**
 * How a HUMAN steers, as opposed to how the car can steer.
 *
 * A keyboard key is all or nothing: without a rate limit the wheel slams to full
 * lock in under a tenth of a second and the car darts about. These slow the wheel
 * down and trim the total lock, which is what makes it calm to drive.
 *
 * This is deliberately separate from the car's own limits in CAR above, so that
 * calming the controls for the player does not also blunt the AI - which turns a
 * wheel, not a keyboard, and needs the full rate to place the car in a corner.
 *
 * TO MAKE STEERING CALMER STILL: lower steerRate (how fast the wheel winds on) and
 * steerScale (how much total lock you get). Raise them to make it sharper.
 */
export const PLAYER_ASSIST = {
  ...ASSIST_PRESETS.forgiving,
  steerRate: 1.5,          // rad/s - the car itself can do 3.4
  steerReturnRate: 3.2,
  steerScale: 0.82,        // fraction of the car's full lock a player gets
};

/**
 * The steering sensitivity settings offered on the driver-select screen.
 *
 * Each step raises both how fast the wheel winds on and how much total lock is
 * available. "Very sharp" hands over the car's full steering response - the same
 * the AI uses - which is quick but darts about on a keyboard.
 */
export const STEERING_LEVELS = [
  { id: 'very-calm', name: 'Very calm', blurb: 'Easiest to keep straight', steerRate: 0.85, steerReturnRate: 2.4, steerScale: 0.62 },
  { id: 'calm', name: 'Calm', blurb: 'Gentle and forgiving', steerRate: 1.15, steerReturnRate: 2.8, steerScale: 0.72 },
  { id: 'normal', name: 'Normal', blurb: 'Balanced - a good place to start', steerRate: 1.50, steerReturnRate: 3.2, steerScale: 0.82 },
  { id: 'sharp', name: 'Sharp', blurb: 'Reacts quickly, needs care', steerRate: 2.20, steerReturnRate: 4.0, steerScale: 0.91 },
  { id: 'very-sharp', name: 'Very sharp', blurb: 'Full response, twitchy', steerRate: 3.40, steerReturnRate: 5.0, steerScale: 1.0 },
];

export const DEFAULT_STEERING_LEVEL = 'normal';

/** Builds the assist settings for a player at a given steering sensitivity. */
export function playerAssist(levelId = DEFAULT_STEERING_LEVEL) {
  const level = STEERING_LEVELS.find((l) => l.id === levelId)
    || STEERING_LEVELS.find((l) => l.id === DEFAULT_STEERING_LEVEL);
  return {
    ...ASSIST_PRESETS.forgiving,
    steerRate: level.steerRate,
    steerReturnRate: level.steerReturnRate,
    steerScale: level.steerScale,
  };
}

function torqueAt(rpm) {
  const c = CAR.torqueCurve;
  if (rpm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (rpm <= c[i][0]) {
      const [r0, t0] = c[i - 1], [r1, t1] = c[i];
      return t0 + ((rpm - r0) / (r1 - r0)) * (t1 - t0);
    }
  }
  return 0;
}

export class Vehicle {
  constructor(opts = {}) {
    // World placement
    this.x = 0; this.y = 0; this.z = 0;
    this.yaw = 0;

    // Body-frame velocity: u forward, v to the right. r = yaw rate.
    this.u = 0; this.v = 0; this.r = 0;

    this.steer = 0;          // current steering angle, rad
    this.gear = 1;
    this.rpm = CAR.idleRpm;
    this.shiftTimer = 0;

    this.throttle = 0;
    this.brake = 0;

    this.surface = 'asphalt';
    this.gripScale = 1;
    this.spinning = false;
    this.spinTimer = 0;
    this.offTrackTimer = 0;
    this.slipRatio = 0;      // how much the tyres are sliding, 0..1, for tyre noise
    this.wheelspin = 0;      // how far the rears are past their grip limit, 0..1
    this.lateralG = 0;
    this.wheelSpin = 0;      // wheel rotation for visuals

    this.lastAx0 = 0;        // longitudinal accel last step, for load transfer
    this.reverseArm = 0;     // how long the car has been stopped, gates reverse
    this.reversing = false;  // latched: reverse stays in until the brake is released
    this.assist = opts.assist || ASSIST_PRESETS.forgiving;
    this.skill = opts.skill ?? 1;   // scales usable grip a touch, for AI variety
    this.trackHint = -1;
  }

  get speed() { return Math.hypot(this.u, this.v); }
  get speedKmh() { return this.speed * 3.6; }

  place(x, y, z, yaw) {
    this.x = x; this.y = y; this.z = z; this.yaw = yaw;
    this.u = 0; this.v = 0; this.r = 0;
    this.steer = 0; this.gear = 1; this.rpm = CAR.idleRpm;
    this.spinning = false; this.spinTimer = 0;
  }

  /**
   * One fixed physics step.
   * @param dt      seconds (fixed, e.g. 1/120)
   * @param input   { throttle 0..1, brake 0..1, steer -1..1 }
   * @param grip    surface grip multiplier at the car's position
   * @param grade   road slope (rise/run) along the direction of travel
   * @param extraRoll extra rolling drag from the surface (N)
   * @param dragScale slipstream factor: 1 in clean air, less in another car's wake
   */
  step(dt, input, grip = 1, grade = 0, extraRoll = 0, dragScale = 1) {
    const C = CAR;
    this.gripScale = grip;

    /* ---- held on the line: brakes clamped, car cannot creep or roll back ---- */
    if (input.handbrake) {
      this.u *= 0.6; this.v *= 0.6; this.r *= 0.6;
      if (Math.abs(this.u) < 0.05) this.u = 0;
      this.steer += (0 - this.steer) * Math.min(1, dt * 6);
      // Blip the engine so it sounds alive on the grid.
      this.rpm = C.idleRpm + (input.throttle || 0) * 6500;
      this.gear = 1;
      this.throttle = input.throttle || 0;
      this.brake = 1;
      this.slipRatio = 0;
      this.reverseArm = 0;
      return;
    }

    /* ---- steering: rate limited, and less lock the faster you go ---- */
    const speed = Math.max(0, this.u);
    const speedFactor = 1 / (1 + speed * speed * C.speedSensitivity); // lots of lock parking, little at 300
    const assistFactor = 1 - this.assist.steerAssist * 0.35 * Math.min(1, speed / 60);
    const maxSteer = C.maxSteerAngle * (this.assist.steerScale ?? 1)
      * (C.minSteerFraction + (1 - C.minSteerFraction) * speedFactor) * assistFactor;
    const targetSteer = Math.max(-1, Math.min(1, input.steer)) * maxSteer;
    // How fast this particular driver can wind the wheel - a keyboard player is
    // rate-limited far more than the car itself, which is what stops it darting.
    const windOn = this.assist.steerRate ?? C.steerRate;
    const windBack = this.assist.steerReturnRate ?? C.steerReturnRate;
    const rate = (Math.abs(targetSteer) > Math.abs(this.steer) ? windOn : windBack) * dt;
    if (targetSteer > this.steer) this.steer = Math.min(targetSteer, this.steer + rate);
    else this.steer = Math.max(targetSteer, this.steer - rate);

    /* ---- aero ---- */
    const v2 = this.u * this.u + this.v * this.v;
    // Running in another car's wake cuts drag - the real reason a following car can
    // pull alongside on a straight. It costs some downforce in the corners too.
    const drag = C.dragCoef * v2 * dragScale;
    const downforce = C.downforceCoef * v2 * (0.82 + 0.18 * dragScale);
    this.drafting = dragScale < 0.98;

    /* ---- vertical loads, including longitudinal transfer ---- */
    const staticFront = C.mass * GRAVITY * (C.cgToRear / C.wheelbase);
    const staticRear = C.mass * GRAVITY * (C.cgToFront / C.wheelbase);
    const transfer = (C.mass * this.lastAx0 * C.cgHeight) / C.wheelbase;
    let Fzf = staticFront + downforce * C.downforceFrontShare - transfer;
    let Fzr = staticRear + downforce * (1 - C.downforceFrontShare) + transfer;
    Fzf = Math.max(400, Fzf);
    Fzr = Math.max(400, Fzr);

    const mu = C.gripPeak * grip * (0.97 + 0.03 * this.skill);

    /* ---- tyre slip angles ----
     * Worked out before the engine so traction control knows how much grip the rear
     * tyres are already spending on cornering.                                     */
    // Guard the low-speed singularity: below walking pace, slip angles are meaningless.
    const uSafe = Math.max(Math.abs(this.u), 2.0) * (this.u < 0 ? -1 : 1);
    const slipFront = Math.atan2(this.v + C.cgToFront * this.r, Math.abs(uSafe)) - this.steer;
    const slipRear = Math.atan2(this.v - C.cgToRear * this.r, Math.abs(uSafe));

    let Fyf = -C.corneringStiffnessFront * slipFront;
    let Fyr = -C.corneringStiffnessRear * slipRear;

    /* ---- engine and gearbox ---- */
    const ratio = C.totalRatios[this.gear - 1];
    const wheelRps = speed / (2 * Math.PI * C.wheelRadius);
    let rpm = wheelRps * 60 * ratio;
    if (rpm < C.idleRpm) rpm = C.idleRpm;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    if (this.shiftTimer === 0) {
      if (rpm > C.shiftUpRpm && this.gear < C.totalRatios.length) {
        this.gear++; this.shiftTimer = 0.12;
      } else if (rpm < C.shiftDownRpm && this.gear > 1) {
        this.gear--; this.shiftTimer = 0.12;
      }
    }
    this.rpm = Math.min(rpm, C.revLimit);

    const throttle = Math.max(0, Math.min(1, input.throttle));
    const brake = Math.max(0, Math.min(1, input.brake));
    this.throttle = throttle;
    this.brake = brake;

    const cutting = this.shiftTimer > 0.04; // brief torque cut on a shift
    let driveForce = cutting ? 0
      : throttle * torqueAt(this.rpm) * C.totalRatios[this.gear - 1]
        * C.drivetrainEfficiency / C.wheelRadius;

    /* ---- traction ----
     * The rears can only ever transmit the grip they have, and grip spent cornering
     * is not available for drive. So traction control limits the engine to what is
     * LEFT after the corner has taken its share - the friction circle - rather than
     * to a flat fraction of total grip. A flat cap either strangles the launch or
     * leaves nothing for corner exit; this does neither.
     *
     * Without traction control the tyres simply break away, and a spinning tyre
     * gives less grip than a gripping one, which is why the raw car is slower off
     * the line - exactly as in reality.                                            */
    const rearGripMax = mu * Fzr;
    const rearLateralUse = Math.min(Math.abs(Fyr), rearGripMax);
    const tc = this.assist.tractionControl;
    // Floored at a quarter of rear grip: at the cornering limit the circle leaves
    // nothing for drive, and cutting the engine dead mid-corner unloads the rear and
    // spins the car - lift-off oversteer. A real system eases off, it does not cut.
    const cap = tc > 0
      ? Math.max(
        rearGripMax * 0.25,
        Math.sqrt(Math.max(0, rearGripMax * rearGripMax - rearLateralUse * rearLateralUse)) * tc
      )
      : rearGripMax;
    if (driveForce > cap) {
      // Measured against total rear grip, not against the cap: mid-corner the cap
      // approaches zero, and dividing by it makes a trivial overshoot read as a
      // massive slide, which had the AI lifting off for no reason.
      this.wheelspin = Math.min(1, (driveForce - cap) / rearGripMax);
      driveForce = tc > 0 ? cap : cap * 0.90;
    } else {
      this.wheelspin = 0;
    }

    /* ---- braking, and reverse ---- *
     * The same key does both: it brakes while rolling forwards, and once the car
     * has stopped it selects reverse (with its own modest force and speed cap).   */
    const REVERSE_TOP_SPEED = 12; // m/s
    /* Reverse is LATCHED. It arms only once the car has genuinely been stopped for
     * a moment - so braking hard to a standstill does not fire you backwards - and
     * then stays engaged until the brake is released. Without the latch, arming on
     * "nearly stopped" cuts out the instant the car starts moving, and it just
     * shuffles backwards at 2 km/h forever. */
    if (Math.abs(this.u) < 0.6) this.reverseArm += dt;
    else this.reverseArm = 0;

    if (brake <= 0 || this.u > 0.6) this.reversing = false;
    else if (this.reverseArm > 0.35) this.reversing = true;

    let brakeForce = 0;
    let reverseForce = 0;
    if (brake > 0) {
      if (this.reversing && this.u > -REVERSE_TOP_SPEED) {
        // Must comfortably beat the rolling drag of a gravel trap or grass verge,
        // or a car that spins off can never reverse itself back out.
        reverseForce = -brake * 9000;
      } else if (this.u > 0.2) {
        brakeForce = brake * C.brakeForceMax;
      }
    }
    // Throttle also acts as the brake when rolling backwards.
    if (this.u < -0.5 && throttle > 0) brakeForce = Math.max(brakeForce, throttle * 12000);
    // Brakes are limited by grip, not just by caliper force: heavy at speed where
    // downforce presses the car down, much weaker as it slows and the wings stop working.
    const longGripMax = mu * (Fzf + Fzr);
    if (brakeForce > longGripMax) brakeForce = longGripMax;

    // Friction circle: longitudinal demand eats into cornering grip.
    const frontLong = brakeForce * C.brakeFrontShare;
    const rearLong = driveForce + brakeForce * (1 - C.brakeFrontShare) + Math.abs(reverseForce);

    const frontGripMax = mu * Fzf;
    const fyfMax = Math.sqrt(Math.max(0, frontGripMax * frontGripMax - frontLong * frontLong));
    const fyrMax = Math.sqrt(Math.max(0, rearGripMax * rearGripMax - rearLong * rearLong));

    const fyfSat = Math.min(1, fyfMax / (Math.abs(Fyf) || 1e-6));
    const fyrSat = Math.min(1, fyrMax / (Math.abs(Fyr) || 1e-6));
    Fyf *= fyfSat;
    Fyr *= fyrSat;

    // How far past the limit the tyres are - drives squeal and spin risk.
    this.slipRatio = Math.min(1, Math.max(1 - fyrSat, 1 - fyfSat, this.wheelspin));
    // Rear-only version. This is the one a driver would lift for: the front washing
    // wide is understeer, and backing off the throttle for that just loses time.
    this.rearSlip = Math.min(1, Math.max(1 - fyrSat, this.wheelspin));

    /* ---- stability control: a gentle yaw damper, like a real car's ESC ---- */
    let yawAssist = 0;
    if (this.assist.stabilityControl > 0) {
      const desiredR = (this.steer * speed) / C.wheelbase;
      yawAssist = -(this.r - desiredR) * this.assist.stabilityControl * C.yawInertia * 1.6;
    }

    /* ---- equations of motion in the body frame ---- */
    const gradeForce = -C.mass * GRAVITY * grade;
    // Drag, rolling resistance and brakes all oppose whichever way the car is going.
    const dir = this.u >= 0 ? 1 : -1;
    const rollDrag = Math.abs(this.u) > 0.4 ? C.rollingResistance + extraRoll : 0;

    const Fx = driveForce + reverseForce + gradeForce
      - dir * (drag + rollDrag + brakeForce)
      - Fyf * Math.sin(this.steer);

    const Fy = Fyf * Math.cos(this.steer) + Fyr;
    const Mz = C.cgToFront * Fyf * Math.cos(this.steer) - C.cgToRear * Fyr + yawAssist;

    const ax = Fx / C.mass + this.v * this.r;
    const ay = Fy / C.mass - this.u * this.r;
    const ar = Mz / C.yawInertia;

    this.lastAx0 = Fx / C.mass; // for next step's load transfer
    this.lateralG = Math.abs(Fy / C.mass) / GRAVITY;

    this.u += ax * dt;
    this.v += ay * dt;
    this.r += ar * dt;

    // Stop cleanly rather than jittering around zero.
    if (Math.abs(this.u) < 0.25 && throttle < 0.02 && brake < 0.02) {
      this.u *= 0.85; this.v *= 0.85; this.r *= 0.80;
    }
    // Yaw damping keeps the model stable at the big timesteps a browser can hit.
    this.r *= 1 - Math.min(0.4, 1.6 * dt);

    /* ---- integrate into the world ---- */
    this.yaw += this.r * dt;
    const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
    // Body +u is forward (along yaw), body +v is to the right.
    this.x += (this.u * sinY + this.v * cosY) * dt;
    this.z += (this.u * cosY - this.v * sinY) * dt;

    /* ---- spin detection (feeds the replay's SPIN_OFF events) ---- */
    const slideAngle = Math.abs(Math.atan2(this.v, Math.max(1, Math.abs(this.u))));
    const spinningNow = speed > 8 && (slideAngle > 0.62 || Math.abs(this.r) > 1.5);
    if (spinningNow) {
      this.spinTimer += dt;
      if (this.spinTimer > 0.25) this.spinning = true;
    } else {
      this.spinTimer = Math.max(0, this.spinTimer - dt * 2);
      if (this.spinTimer === 0) this.spinning = false;
    }

    this.wheelSpin += (speed / C.wheelRadius) * dt;
  }

  /** Head-on-ish impact with a wall: scrub speed, kick the car back onto the road. */
  hitWall(normalX, normalZ, depth) {
    // Split velocity into components along the wall and into it.
    const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
    let wx = this.u * sinY + this.v * cosY;
    let wz = this.u * cosY - this.v * sinY;
    const into = wx * normalX + wz * normalZ;
    if (into < 0) {
      // Remove the component going into the wall, keep most of the sliding part.
      wx -= normalX * into * 1.35;
      wz -= normalZ * into * 1.35;
      wx *= 0.86; wz *= 0.86;
    }
    this.x += normalX * depth;
    this.z += normalZ * depth;
    this.u = wx * sinY + wz * cosY;
    this.v = wx * cosY - wz * sinY;
    this.r *= 0.35;
    return Math.abs(into);
  }
}

export function torqueCurveAt(rpm) { return torqueAt(rpm); }
