/**
 * Race State Manager (Product Spec sections 5, 10, 11, 13).
 *
 * Owns the 14 entries, steps the physics at a fixed timestep, counts laps, ranks
 * the field, resolves car-to-car and barrier contact, keeps every statistic the
 * results screen needs, and records the replay event snapshots.
 */
import { Vehicle, SURFACE_GRIP, SURFACE_DRAG, ASSIST_PRESETS, playerAssist } from '../physics/vehicle.js';
import { AIDriver } from '../ai/aiDriver.js';
import { fieldWithCustoms } from '../data/teams.js';

export const PHYSICS_DT = 1 / 120;
const SNAPSHOT_HZ = 20;
/** Floats per car per snapshot: x, y, z, yaw, speed, steer, rpm, position, laps. */
export const SNAPSHOT_STRIDE = 9;
/**
 * How quickly the marshals step in. A car that has covered less than
 * STRANDED_DISTANCE in STRANDED_SECONDS, and is off the road or facing the wrong
 * way, gets lifted back onto the track.
 *
 * The distance has to match the time: a car crawling through a slow corner at 16 km/h
 * still covers 8 m in 1.82 s, so genuinely slow driving does not trip it - only
 * actually being stuck does.
 */
export const STRANDED_SECONDS = 1.82;
export const STRANDED_DISTANCE = 8;

/**
 * Race length options, and which lap the compulsory tyre change falls on.
 *
 * A short race has no stop. The longer ones do, and the lap is chosen so there is
 * real racing on both sides of it.
 */
export const RACE_LENGTHS = [
  {
    laps: 1, pitLap: null, practice: true,
    name: 'Practice', blurb: 'One lap on your own, no other cars',
  },
  { laps: 3, pitLap: 2, name: '3 laps', blurb: 'Quick - pit stop on lap 2' },
  { laps: 5, pitLap: null, name: '5 laps', blurb: 'Short - no pit stop' },
  { laps: 7, pitLap: 6, name: '7 laps', blurb: 'Pit stop on lap 6' },
  { laps: 10, pitLap: 5, name: '10 laps', blurb: 'Pit stop on lap 5' },
];

export const DEFAULT_RACE_LENGTH = 5;

export function raceLengthFor(laps) {
  return RACE_LENGTHS.find((r) => r.laps === laps) || RACE_LENGTHS[0];
}

/** How much grip a set of tyres loses over its life, and how quickly. */
const TYRE_WEAR_PER_LAP = 0.016;   // 1.6% of grip a lap
const TYRE_WEAR_FLOOR = 0.90;      // never worse than 10% down

export const PIT = {
  ENTERING: 'entering',
  STOPPED: 'stopped',
  LEAVING: 'leaving',
};

export const EVENT = {
  SPIN_OFF: 'SPIN_OFF',
  TOP_SPEED: 'TOP_SPEED',
  OVERTAKE: 'OVERTAKE',
  CLOSE_BATTLE: 'CLOSE_BATTLE',
  FINISH_LINE: 'FINISH_LINE',
};

export const PHASE = {
  COUNTDOWN: 'countdown',
  RACING: 'racing',
  FINISHED: 'finished',
};

/* ---------------------------- collisions --------------------------- */

// Three circles down the length of the car approximate its footprint cheaply.
const BODY_CIRCLES = [2.0, 0.0, -2.0];
const BODY_RADIUS = 0.95;

/* ------------------------------ entries ---------------------------- */

function makeEntry(index, entry, isPlayer, playerIndex, steering) {
  const vehicle = new Vehicle({
    // Players steer through a keyboard and get a calmer, rate-limited wheel at the
    // sensitivity they chose; the AI turns a wheel and needs the car's full response.
    assist: isPlayer ? playerAssist(steering) : ASSIST_PRESETS.forgiving,
    skill: entry.driver.skill,
  });
  return {
    index,
    driver: entry.driver,
    team: entry.team,
    vehicle,
    isPlayer,
    playerIndex,          // 0 or 1 for players, -1 for AI
    ai: null,

    loc: null,
    started: false,       // has this car crossed the line to begin lap 1?
    lapsCompleted: 0,
    progress: 0,
    prevS: 0,
    maxSThisLap: 0,
    lapStart: 0,
    lapTimes: [],
    bestLap: null,

    position: index + 1,
    gridPosition: index + 1,

    topSpeed: 0,
    distance: 0,
    speedSum: 0,
    speedSamples: 0,
    overtakes: 0,
    spins: 0,

    finished: false,
    finishTime: null,
    retired: false,

    // pit stops and tyres
    pitState: null,       // null | 'entering' | 'stopped' | 'leaving'
    pitTimer: 0,
    hasPitted: false,
    pitStops: 0,
    pitTimeLost: 0,
    wheelChange: 0,       // 0..1, drives the wheels-off-wheels-on animation
    tyreAge: 0,           // laps on this set

    // transient
    wasSpinning: false,
    battleTimer: new Map(),
    lastCollision: 0,
    progressMark: 0,
    distanceMark: 0,
    progressMarkTime: 0,
  };
}

export class RaceState {
  /**
   * @param track   Track instance
   * @param options { mode: 1|2, players: [{ driverId }], onEvent }
   */
  constructor(track, options) {
    this.track = track;
    this.mode = options.mode;
    const length = raceLengthFor(options.laps ?? track.laps ?? DEFAULT_RACE_LENGTH);
    this.laps = length.laps;
    // The lap on which every car must change tyres, or null for a short race.
    this.pitLap = length.pitLap;
    // Practice: one lap with the circuit to yourself, for learning it.
    this.practice = !!length.practice;
    this.onEvent = options.onEvent || (() => {});

    this.time = 0;
    this.phase = PHASE.COUNTDOWN;
    this.countdown = 5.0;
    this.finishOrder = [];
    this.events = [];
    this.snapshots = [];
    this.snapshotTimer = 0;
    this.accumulator = 0;

    /* --- build the 14-car field --- */
    //
    // A player may be driving a custom driver they have won. That driver takes a seat
    // at their team, so the grid stays at 14, and it is only ever driven by the person
    // whose prize it was - the AI pool is built from what is left after the players
    // have chosen, and a custom driver is always chosen.
    const customs = options.players.map((p) => p.custom).filter(Boolean);
    const chosen = options.players.map((p) => p.driverId);
    const pool = fieldWithCustoms(customs, chosen);
    const playerEntries = chosen.map((id) => pool.find((e) => e.driver.id === id));
    if (playerEntries.some((e) => !e)) {
      throw new Error('a chosen driver is not in the field');
    }
    // AI take every driver the players did not pick (spec section 5). A custom driver
    // that somehow went unclaimed is dropped rather than handed to a bot.
    const aiEntries = pool.filter((e) => !chosen.includes(e.driver.id) && !e.driver.custom);

    this.cars = [];
    playerEntries.forEach((e, i) => {
      this.cars.push(makeEntry(this.cars.length, e, true, i, options.players[i].steering));
    });
    // In practice you have the circuit to yourself, so the AI field is left out.
    if (!this.practice) {
      aiEntries.forEach((e) => {
        this.cars.push(makeEntry(this.cars.length, e, false, -1));
      });
    }
    this.players = this.cars.filter((c) => c.isPlayer);

    this.assignGrid();
    this.placeOnGrid();

    for (const car of this.cars) {
      if (!car.isPlayer) car.ai = new AIDriver(car, track);
    }
  }

  /**
   * Grid order (spec section 5: "randomised or track-defined").
   *
   * Heavily randomised on purpose. A grid sorted strictly by pace just produces a
   * procession - the quick cars are already at the front and nothing ever happens.
   * Mixing it up puts fast drivers behind slower ones and creates real racing.
   */
  assignGrid() {
    const order = [...this.cars].sort((a, b) => {
      const rate = (c) => c.driver.skill + c.driver.consistency * 0.3 + Math.random() * 1.6;
      return rate(b) - rate(a);
    });

    // Players get randomised slots in the top two thirds of the grid. The bounds
    // matter for a small field: practice has a single car, and asking for a slot
    // outside the grid leaves a hole in it.
    const playerSlots = [];
    const usable = Math.max(
      this.players.length,
      Math.min(order.length, Math.floor(order.length * 0.66))
    );
    while (playerSlots.length < this.players.length) {
      const slot = Math.floor(Math.random() * usable);
      if (!playerSlots.includes(slot)) playerSlots.push(slot);
    }
    playerSlots.sort((a, b) => a - b);

    const ai = order.filter((c) => !c.isPlayer);
    const grid = new Array(order.length).fill(null);
    this.players.forEach((p, i) => { grid[playerSlots[i]] = p; });
    let k = 0;
    for (let i = 0; i < grid.length; i++) if (!grid[i]) grid[i] = ai[k++];

    grid.forEach((car, i) => {
      car.gridPosition = i + 1;
      car.position = i + 1;
    });
    this.grid = grid;
    this.order = [...grid];
    this.prevOrder = this.order.map((c) => c.index);
  }

  placeOnGrid() {
    const slots = this.track.startingGrid(this.cars.length);
    this.grid.forEach((car, i) => {
      const slot = slots[i];
      car.vehicle.place(slot.x, slot.y, slot.z, slot.heading);
      car.loc = this.track.locate(slot.x, slot.z);
      car.prevS = car.loc.s;
      car.maxSThisLap = 0;
      car.progress = car.loc.s;
      car.startS = car.loc.s;
    });
  }

  /* --------------------------- main update -------------------------- */

  /**
   * Advance the race. Physics always runs at a fixed timestep regardless of frame
   * rate (spec section 13); a long frame is simply broken into several steps.
   */
  update(frameDt, playerInputs) {
    const dt = Math.min(0.1, frameDt); // never simulate more than 100 ms of catch-up
    this.accumulator += dt;

    let steps = 0;
    while (this.accumulator >= PHYSICS_DT && steps < 24) {
      this.step(PHYSICS_DT, playerInputs);
      this.accumulator -= PHYSICS_DT;
      steps++;
    }
    if (steps === 24) this.accumulator = 0; // give up on catching up further
  }

  step(dt, playerInputs) {
    const track = this.track;

    if (this.phase === PHASE.COUNTDOWN) {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = PHASE.RACING;
        this.countdown = 0;
        for (const car of this.cars) {
          car.lapStart = 0;
          car.progressMark = car.progress;
          car.distanceMark = car.distance;
          car.progressMarkTime = 0;
        }
      }
    } else {
      this.time += dt;
    }

    const racing = this.phase !== PHASE.COUNTDOWN;
    if (racing) this.updateSlipstream();

    /* ---- decide inputs and integrate ---- */
    for (const car of this.cars) {
      const v = car.vehicle;
      let input;

      const pitInput = racing ? this.updatePit(car, dt) : null;

      if (!racing) {
        // Held on the grid. A player may rev the engine but cannot creep forward
        // or roll back down the hill before the lights go out.
        const rev = car.isPlayer ? (playerInputs[car.playerIndex]?.throttle || 0) : 0;
        input = { throttle: rev, brake: 1, steer: 0, handbrake: true };
      } else if (pitInput) {
        // The stop is driven for the player as well as the AI.
        input = pitInput;
      } else if (car.finished) {
        // Slow down on the cool-down lap rather than vanishing.
        input = car.ai
          ? car.ai.update(dt, this.cars, this)
          : { throttle: 0, brake: 0.25, steer: 0 };
        if (car.ai) input.throttle *= 0.5;
      } else if (car.isPlayer) {
        input = playerInputs[car.playerIndex] || { throttle: 0, brake: 0, steer: 0 };
      } else {
        input = car.ai.update(dt, this.cars, this);
      }

      // Worn tyres give a little less grip - which is what makes a fresh set worth
      // the time the stop costs.
      const tyreGrip = Math.max(TYRE_WEAR_FLOOR, 1 - car.tyreAge * TYRE_WEAR_PER_LAP);
      // In the pit lane the surface is paved, wherever the car happens to be sitting.
      const surface = car.pitState ? 'pit' : car.loc.surface;
      const grip = (SURFACE_GRIP[surface] ?? 1) * tyreGrip;
      const drag = SURFACE_DRAG[surface] ?? 0;
      v.step(dt, input, grip, car.loc.grade, drag, car.dragScale ?? 1);
      v.y = car.loc.height;
    }

    /* ---- contact ---- */
    this.resolveCarContacts();
    // A car in the pit lane is outside the normal track edge on purpose, so the
    // barrier check would shove it straight back onto the circuit.
    for (const car of this.cars) if (!car.pitState) this.resolveBarrier(car);

    /* ---- track position, laps, stats ---- */
    for (const car of this.cars) {
      const v = car.vehicle;
      const prev = car.loc;
      car.loc = track.locate(v.x, v.z, prev ? prev.index : -1);
      this.updateLap(car, dt);

      const kmh = v.speedKmh;
      if (kmh > car.topSpeed) {
        // A new personal best over 300 is a highlight moment (spec section 10).
        if (car.isPlayer && kmh > 300 && kmh - car.topSpeed > 1.5) {
          this.record(EVENT.TOP_SPEED, car, { speed: kmh }, 0.6);
        }
        car.topSpeed = kmh;
      }
      car.distance += v.speed * dt;
      car.speedSum += v.speed;
      car.speedSamples++;

      if (v.spinning && !car.wasSpinning) {
        car.spins++;
        this.record(EVENT.SPIN_OFF, car, {}, 1.0);
      }
      car.wasSpinning = v.spinning;

      if (racing) this.checkStranded(car, dt);
    }

    if (racing) {
      this.updateOrder();
      this.updateBattles(dt);
      this.recordSnapshot(dt);
    }
  }

  /* ----------------------------- laps ------------------------------- */

  updateLap(car, dt) {
    const L = this.track.length;
    const s = car.loc.s;
    const prev = car.prevS;

    if (s > car.maxSThisLap) car.maxSThisLap = s;

    // Crossing the line: s jumps from near the end of the lap back to near zero,
    // and only counts if most of the lap was actually driven (so reversing over
    // the line or cutting the circuit cannot gain a lap).
    const wrapped = prev > L * 0.75 && s < L * 0.25;
    if (wrapped && car.maxSThisLap > L * 0.75 && !car.finished) {
      car.maxSThisLap = 0;

      if (!car.started) {
        // The grid sits behind the line: this first crossing STARTS lap 1.
        car.started = true;
        car.lapStart = this.time;
      } else {
        const lapTime = this.time - car.lapStart;
        car.lapTimes.push(lapTime);
        if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
        car.lapStart = this.time;
        car.lapsCompleted++;
        car.tyreAge++;

        if (car.lapsCompleted >= this.laps) {
          car.finished = true;
          car.finishTime = this.time;
          // Frozen here, because a finished car carries on driving until the players
          // are home. Left to run, the winner's distance keeps climbing and everyone
          // still racing starts to look a lap down when they are seconds behind.
          car.finishProgress = car.lapsCompleted * L + s;
          this.finishOrder.push(car);
          if (car.isPlayer) {
            this.record(EVENT.FINISH_LINE, car, { position: this.finishOrder.length }, 2.0);
          }
          if (this.players.every((p) => p.finished)) this.finishRace();
        }
      }
    }
    car.prevS = s;
    // Before the first crossing the car is a negative distance from the line, which
    // keeps the running order continuous as the field streams across it.
    car.progress = (car.started ? car.lapsCompleted : -1) * L + s;
  }

  finishRace() {
    if (this.phase === PHASE.FINISHED) return;
    this.phase = PHASE.FINISHED;
    // Everyone still out there is classified in running order behind the finishers.
    const rest = this.order.filter((c) => !c.finished);
    const L = this.track.length;
    for (const car of rest) {
      // Estimated from where they are to the flag, counting EVERY lap they still owe -
      // not just the rest of the current one. Ignoring the whole laps made a car that
      // was genuinely a lap down look about thirty seconds behind.
      const lapsLeft = Math.max(1, this.laps - car.lapsCompleted);
      car.finishTime = this.time + ((lapsLeft - 1) * L + (L - car.loc.s)) / 60;
      // Classified where they are, so this is where their distance stops counting.
      car.finishProgress = car.progress;
      this.finishOrder.push(car);
    }
    this.finishOrder.forEach((car, i) => { car.finalPosition = i + 1; });
    this.onEvent({ type: 'raceFinished' });
  }

  /* --------------------------- ordering ----------------------------- */

  updateOrder() {
    // Finishers keep the order they crossed the line; everyone else by distance.
    this.order.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });

    const newIndex = new Map();
    this.order.forEach((car, i) => {
      newIndex.set(car.index, i);
      car.position = i + 1;
    });

    // A genuine overtake: two cars close together swapped places.
    for (let i = 0; i < this.prevOrder.length; i++) {
      const carIndex = this.prevOrder[i];
      const car = this.cars[carIndex];
      const now = newIndex.get(carIndex);
      if (now === undefined || now >= i) continue;
      const passed = this.cars[this.prevOrder[now]];
      if (!passed || passed === car) continue;
      const gap = Math.abs(this.track.deltaS(car.loc.s, passed.loc.s));
      if (gap > 30) continue;
      car.overtakes++;
      if (car.isPlayer || passed.isPlayer) {
        this.record(EVENT.OVERTAKE, car.isPlayer ? car : passed, {
          rival: (car.isPlayer ? passed : car).driver.code,
          gained: car.isPlayer,
        }, car.isPlayer ? 1.2 : 0.7);
      }
    }
    this.prevOrder = this.order.map((c) => c.index);
  }

  /** Wheel-to-wheel running for a sustained stretch is a highlight. */
  updateBattles(dt) {
    for (const player of this.players) {
      for (const other of this.cars) {
        if (other === player) continue;
        const gap = Math.abs(this.track.deltaS(player.loc.s, other.loc.s));
        const key = other.index;
        const t = (player.battleTimer.get(key) || 0);
        if (gap < 9 && !player.finished) {
          const nt = t + dt;
          player.battleTimer.set(key, nt);
          if (t < 2.5 && nt >= 2.5) {
            this.record(EVENT.CLOSE_BATTLE, player, { rival: other.driver.code }, 0.9);
          }
        } else if (t > 0) {
          player.battleTimer.set(key, Math.max(0, t - dt * 2));
        }
      }
    }
  }

  /**
   * Slipstreaming. A car tucked up behind another punches through a hole in the air
   * and gains real speed on the straights - this, not any artificial boost, is what
   * makes overtaking possible (spec section 9: no boosts).
   */
  updateSlipstream() {
    for (const car of this.cars) {
      let best = 1;
      for (const other of this.cars) {
        if (other === car) continue;
        const gap = this.track.deltaS(car.loc.s, other.loc.s);
        if (gap <= 1 || gap > 40) continue;                       // must be ahead, and close
        if (Math.abs(other.loc.lateral - car.loc.lateral) > 3.5) continue; // and lined up
        // Strongest right behind the car ahead, fading to nothing by 40 m.
        const strength = 1 - gap / 40;
        best = Math.min(best, 1 - 0.30 * strength);
      }
      car.dragScale = best;
    }
  }

  /* ------------------------------ pit stops ------------------------------- */

  /** Is this car due in the pits on the lap it is currently running? */
  isPitLapFor(car) {
    return this.pitLap !== null && !car.hasPitted && !car.finished
      && car.started && car.lapsCompleted + 1 === this.pitLap;
  }

  /**
   * Drives a car through its pit stop, and returns the controls to use this step.
   * Returns null if the car is not in the pits.
   *
   * The whole stop is driven for you - by design. Threading a pit lane and stopping
   * on a mark is a fiddly thing to ask of four keyboard keys, and the point of the
   * stop is to watch the crew work, not to park accurately.
   */
  updatePit(car, dt) {
    const pit = this.track.pit;
    if (!pit) return null;
    const v = car.vehicle;
    const s = car.loc.s;

    // Peel into the lane just after the start line, on the lap the stop is due.
    if (!car.pitState && this.isPitLapFor(car)) {
      const past = this.track.deltaS(pit.entryS, s);
      if (past >= 0 && past < 120) {
        car.pitState = PIT.ENTERING;
        this.onEvent({ type: 'pitEntered', car });
      }
    }
    if (!car.pitState) return null;

    // How far to this car's OWN box, measured along the lap.
    const boxS = this.track.pitBoxFor(car.index);
    const toBox = this.track.deltaS(s, boxS);

    if (car.pitState === PIT.ENTERING) {
      if (toBox <= 2.5 && v.speed < 6) {
        car.pitState = PIT.STOPPED;
        car.pitTimer = pit.stopSeconds;
        car.pitBoxPose = this.track.pitPointAt(boxS);
        this.onEvent({ type: 'pitStopBegin', car });
      }
      // Slow to a stop on the mark: never faster than the pit limit, and easing off
      // as the box approaches.
      const target = Math.max(0, Math.min(pit.speedLimit, toBox * 0.5));
      return this.pitControls(car, target, pit.lateral);
    }

    if (car.pitState === PIT.STOPPED) {
      car.pitTimer -= dt;
      // Ease into the box exactly, so the car sits square on its mark with the crew
      // around it rather than wherever it happened to come to rest.
      const pose = car.pitBoxPose;
      if (pose) {
        const blend = Math.min(1, dt * 6);
        v.x += (pose.x - v.x) * blend;
        v.z += (pose.z - v.z) * blend;
        const want = Math.atan2(pose.sample.dx, pose.sample.dz);
        let d = want - v.yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        v.yaw += d * blend;
      }
      // Wheels come off over the first third, go back on over the last third.
      const done = 1 - Math.max(0, car.pitTimer) / pit.stopSeconds;
      car.wheelChange = Math.min(1, Math.max(0, (0.5 - Math.abs(done - 0.5)) * 3));
      car.pitTimeLost += dt;
      if (car.pitTimer <= 0) {
        car.pitState = PIT.LEAVING;
        car.hasPitted = true;
        car.pitStops++;
        car.tyreAge = 0;              // fresh set
        car.wheelChange = 0;
        this.onEvent({ type: 'pitStopEnd', car });
      }
      return { throttle: 0, brake: 1, steer: 0, handbrake: true };
    }

    // Leaving: run down the lane to the exit, then rejoin the track.
    const toExit = this.track.deltaS(s, pit.exitS);
    if (toExit <= 2 || toExit > this.track.length * 0.5) {
      car.pitState = null;
      car.wheelChange = 0;
      this.onEvent({ type: 'pitExited', car });
      return null;
    }
    return this.pitControls(car, pit.speedLimit, pit.lateral);
  }

  /** Steers toward a lateral offset at a target speed - used all through the stop. */
  pitControls(car, targetSpeed, lateral) {
    const v = car.vehicle;
    const lookahead = Math.max(8, Math.min(30, 6 + v.speed * 0.7));
    const smp = this.track.sampleAtS(car.loc.s + lookahead);
    const aimX = smp.x + smp.nx * lateral;
    const aimZ = smp.z + smp.nz * lateral;

    const dx = aimX - v.x, dz = aimZ - v.z;
    const sinY = Math.sin(v.yaw), cosY = Math.cos(v.yaw);
    const localX = dx * cosY - dz * sinY;
    const localZ = dx * sinY + dz * cosY;
    const steer = Math.max(-1, Math.min(1, Math.atan2(localX, Math.max(2, localZ)) * 1.6));

    const err = targetSpeed - v.speed;
    return {
      steer,
      throttle: err > 0 ? Math.min(1, 0.2 + err * 0.35) : 0,
      brake: err < -0.5 ? Math.min(1, -err * 0.30) : 0,
    };
  }

  /**
   * Marshals. A car that has beached itself - pinned against a barrier, or spun to a
   * halt in the gravel - is returned to the track facing the right way, exactly as it
   * would be recovered in a real race. Without this, one bad spin can leave a car
   * scraping along a wall for the rest of the afternoon, several laps down.
   */
  checkStranded(car, dt) {
    if (car.finished || car.retired || car.pitState) return;
    const v = car.vehicle;

    /* Judged on movement, not on speed. A car scraping down a barrier keeps lurching
     * forward and stopping, so a zero-speed timer never accumulates, yet it is going
     * nowhere.
     *
     * Two measures, and EITHER one counts as having moved:
     *   - progress along the lap, which is what actually matters in a race;
     *   - distance travelled through the world, which is the safety net. Inside a
     *     tight hairpin the nearest centreline point can flip to the other leg of the
     *     corner, so lap progress jumps about; without this second measure cars were
     *     being lifted out of hairpins mid-corner at 36 km/h.
     */
    const movedAlongLap = car.progress - car.progressMark;
    const movedThroughWorld = car.distance - car.distanceMark;
    if (movedAlongLap > STRANDED_DISTANCE || movedThroughWorld > STRANDED_DISTANCE * 1.5) {
      car.progressMark = car.progress;
      car.distanceMark = car.distance;
      car.progressMarkTime = this.time;
      return;
    }
    if (this.time - car.progressMarkTime < STRANDED_SECONDS) return;

    // Captured before the reset, so listeners can see what was actually wrong.
    // The speed is only a snapshot - a car can be shoved up to a decent number in the
    // last instant of a window it spent going nowhere - so the distances it failed to
    // cover are reported alongside it, and those are what the decision is made on.
    const speedBefore = v.speedKmh;
    const stationaryFor = this.time - car.progressMarkTime;
    const surfaceBefore = car.loc.surface;
    const trackDir = Math.atan2(car.loc.sample.dx, car.loc.sample.dz);
    let headingError = v.yaw - trackDir;
    while (headingError > Math.PI) headingError -= Math.PI * 2;
    while (headingError < -Math.PI) headingError += Math.PI * 2;

    // Off the road or facing the wrong way: recover promptly. Still on the road and
    // pointing the right way is usually just first-corner traffic, so give that much
    // longer before stepping in - but do step in eventually, because cars can also
    // gridlock against each other on the asphalt and never free themselves.
    const beached = !car.loc.onTrack || Math.abs(headingError) > 1.4;
    if (!beached && this.time - car.progressMarkTime < STRANDED_SECONDS * 2.5) return;

    const line = this.track.lineAtS(car.loc.s);
    const smp = this.track.sampleAtS(car.loc.s);
    v.place(
      smp.x + smp.nx * line.offset,
      smp.y,
      smp.z + smp.nz * line.offset,
      Math.atan2(smp.dx, smp.dz)
    );
    v.u = 10;                     // rolling gently, as a rejoining car would be
    car.loc = this.track.locate(v.x, v.z);
    car.prevS = car.loc.s;
    car.progressMark = car.progress;
    car.distanceMark = car.distance;
    car.progressMarkTime = this.time;
    this.onEvent({
      type: 'recovered', car, speedBefore, surfaceBefore, stationaryFor,
      movedAlongLap, movedThroughWorld, beached,
    });
  }

  /* --------------------------- contact ------------------------------ */

  resolveCarContacts() {
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i].vehicle;
      const sa = Math.sin(a.yaw), ca = Math.cos(a.yaw);
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j].vehicle;
        // Cheap reject before the circle test.
        const dx0 = b.x - a.x, dz0 = b.z - a.z;
        if (dx0 * dx0 + dz0 * dz0 > 49) continue;
        const sb = Math.sin(b.yaw), cb = Math.cos(b.yaw);

        // Resolve only the DEEPEST contact between the two cars. Resolving all nine
        // circle pairs at once over-separates them and can weld cars together.
        let bestOverlap = 0, bnx = 0, bnz = 0, bcx = 0, bcz = 0;
        const minD = BODY_RADIUS * 2;
        for (const oa of BODY_CIRCLES) {
          const ax = a.x + sa * oa, az = a.z + ca * oa;
          for (const ob of BODY_CIRCLES) {
            const bx = b.x + sb * ob, bz = b.z + cb * ob;
            const dx = bx - ax, dz = bz - az;
            const d = Math.hypot(dx, dz);
            if (d >= minD || d < 1e-6) continue;
            const overlap = minD - d;
            if (overlap > bestOverlap) {
              bestOverlap = overlap;
              bnx = dx / d; bnz = dz / d;
              bcx = (ax + bx) / 2; bcz = (az + bz) / 2;
            }
          }
        }
        if (bestOverlap <= 0) continue;

        // Push them apart. A car stopped in its pit box is treated as immovable, so
        // it cannot be shunted off its mark mid-tyre-change.
        const aFixed = cars[i].pitState === PIT.STOPPED;
        const bFixed = cars[j].pitState === PIT.STOPPED;
        const aShare = aFixed ? 0 : (bFixed ? 1 : 0.5);
        const bShare = bFixed ? 0 : (aFixed ? 1 : 0.5);
        a.x -= bnx * bestOverlap * aShare; a.z -= bnz * bestOverlap * aShare;
        b.x += bnx * bestOverlap * bShare; b.z += bnz * bestOverlap * bShare;

        // Exchange the closing part of their velocities (equal masses).
        const av = worldVel(a), bv = worldVel(b);
        const rel = (bv.x - av.x) * bnx + (bv.z - av.z) * bnz;
        if (rel < 0) {
          const imp = -rel * 0.55;
          setWorldVel(a, av.x - bnx * imp, av.z - bnz * imp);
          setWorldVel(b, bv.x + bnx * imp, bv.z + bnz * imp);
          a.r += (Math.random() - 0.5) * 0.25;
          b.r += (Math.random() - 0.5) * 0.25;
          const force = Math.abs(rel);
          if (force > 3) {
            this.onEvent({
              type: 'collision', force, x: bcx, z: bcz, cars: [cars[i], cars[j]],
            });
          }
        }
      }
    }
  }

  resolveBarrier(car) {
    const v = car.vehicle;
    const loc = this.track.locate(v.x, v.z, car.loc ? car.loc.index : -1);
    const def = this.track.def;
    const barrierOffset = def.barrierOffset ?? (1.6 + 9 + 1.5);
    const limit = loc.width * 0.5 + barrierOffset - 1.0;

    if (Math.abs(loc.lateral) > limit) {
      const side = loc.lateral > 0 ? 1 : -1;
      const s = loc.sample;
      // Wall normal points back toward the middle of the road.
      const nx = -side * s.nx, nz = -side * s.nz;
      const depth = Math.abs(loc.lateral) - limit;
      const impact = v.hitWall(nx, nz, depth);
      if (impact > 4) {
        this.onEvent({ type: 'collision', force: impact, x: v.x, z: v.z, cars: [car] });
      }
    }
  }

  /* --------------------- events and snapshots ----------------------- */

  record(type, car, data, importance) {
    this.events.push({
      type,
      time: this.time,
      carIndex: car.index,
      playerIndex: car.playerIndex,
      importance,
      data,
    });
    this.onEvent({ type: 'replayEvent', event: this.events[this.events.length - 1] });
  }

  /**
   * Event snapshots, not video (spec section 13): every car's pose a few times a
   * second, which the replay system interpolates back into motion.
   */
  recordSnapshot(dt) {
    this.snapshotTimer -= dt;
    if (this.snapshotTimer > 0) return;
    this.snapshotTimer = 1 / SNAPSHOT_HZ;

    const frame = new Float32Array(this.cars.length * SNAPSHOT_STRIDE);
    this.cars.forEach((car, i) => {
      const v = car.vehicle;
      const o = i * SNAPSHOT_STRIDE;
      frame[o + 0] = v.x;
      frame[o + 1] = v.y;
      frame[o + 2] = v.z;
      frame[o + 3] = v.yaw;
      frame[o + 4] = v.speed;
      frame[o + 5] = v.steer;
      frame[o + 6] = v.rpm;
      frame[o + 7] = car.position;
      frame[o + 8] = car.lapsCompleted;
    });
    this.snapshots.push({ t: this.time, frame });
  }

  /* ----------------------------- queries --------------------------- */

  /** Cars immediately ahead of and behind a given car, for the HUD. */
  neighbours(car) {
    const i = this.order.indexOf(car);
    return {
      ahead: i > 0 ? this.order[i - 1] : null,
      behind: i < this.order.length - 1 ? this.order[i + 1] : null,
      gapAhead: i > 0 ? Math.abs(this.track.deltaS(car.loc.s, this.order[i - 1].loc.s)) : null,
      gapBehind: i < this.order.length - 1
        ? Math.abs(this.track.deltaS(car.loc.s, this.order[i + 1].loc.s)) : null,
    };
  }

  fastestLap() {
    let best = null;
    for (const car of this.cars) {
      if (car.bestLap !== null && (!best || car.bestLap < best.bestLap)) best = car;
    }
    return best;
  }

  results() {
    const list = this.finishOrder.length ? this.finishOrder : this.order;
    const L = this.track.length;
    // How far behind the leader each car actually was when the flag fell, in whole
    // laps. This is NOT the same as comparing lap counters: the race stops the moment
    // the leader crosses the line, so a car five seconds behind is still showing one
    // lap fewer even though it is on the same lap. Measuring the distance is the only
    // way to tell a car that is genuinely a lap down from one that is right behind.
    const distanceOf = (car) => car.finishProgress ?? car.progress;
    const leaderProgress = list.length ? distanceOf(list[0]) : 0;

    return list.map((car, i) => ({
      position: car.finalPosition ?? i + 1,
      car,
      driver: car.driver,
      team: car.team,
      totalTime: car.finishTime,
      // Distance covered, frozen at the moment this car was classified.
      distance: distanceOf(car),
      lapsDown: Math.max(0, Math.floor((leaderProgress - distanceOf(car)) / L + 0.02)),
      bestLap: car.bestLap,
      averageSpeed: car.speedSamples ? (car.speedSum / car.speedSamples) * 3.6 : 0,
      topSpeed: car.topSpeed,
      overtakes: car.overtakes,
      spins: car.spins,
      gridPosition: car.gridPosition,
    }));
  }
}

/* --------------------------- small helpers ------------------------- */

function worldVel(v) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  return { x: v.u * s + v.v * c, z: v.u * c - v.v * s };
}
function setWorldVel(v, wx, wz) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  v.u = wx * s + wz * c;
  v.v = wx * c - wz * s;
}
