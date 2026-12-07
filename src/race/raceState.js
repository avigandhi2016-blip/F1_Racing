/**
 * Race State Manager (Product Spec sections 5, 10, 11, 13).
 *
 * Owns the 22 entries, steps the physics at a fixed timestep, counts laps, ranks
 * the field, resolves car-to-car and barrier contact, keeps every statistic the
 * results screen needs, and records the replay event snapshots.
 */
import { Vehicle, SURFACE_GRIP, SURFACE_DRAG, ASSIST_PRESETS, playerAssist } from '../physics/vehicle.js';
import { AIDriver } from '../ai/aiDriver.js';
import { fieldWithCustoms } from '../data/teams.js';
import { planPitStops, stopSecondsFor } from './pitStrategy.js';
import { Stewards, penaltyState, TRACK_LIMIT_MARGIN } from './penalties.js';
import { temperatureState, updateTemperature } from './temperature.js';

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
    laps: 1, stops: 0, practice: true,
    name: 'Practice', blurb: 'One lap on your own, no other cars',
  },
  { laps: 3, stops: 1, name: '3 laps', blurb: 'Quick - pit stop on lap 2' },
  { laps: 5, stops: 0, name: '5 laps', blurb: 'Short - no pit stop' },
  { laps: 7, stops: 1, name: '7 laps', blurb: 'One stop, with racing either side of it' },
  { laps: 10, stops: 1, name: '10 laps', blurb: 'Full length - one stop, and tyres that wear' },
];

export const DEFAULT_RACE_LENGTH = 5;

export function raceLengthFor(laps) {
  return RACE_LENGTHS.find((r) => r.laps === laps) || RACE_LENGTHS[0];
}

/** How much grip a set of tyres loses over its life, and how quickly. */
const TYRE_WEAR_PER_LAP = 0.016;   // 1.6% of grip a lap
const TYRE_WEAR_FLOOR = 0.90;      // never worse than 10% down

export const PIT = {
  /** Still out on the circuit, slowing for the pit entry. */
  APPROACH: 'approach',
  ENTERING: 'entering',
  STOPPED: 'stopped',
  LEAVING: 'leaving',
};

/* ---------------------------- the pit lane -------------------------- */

/**
 * How quickly a steering key moves the car across the pit lane, in metres a second.
 *
 * Deliberately unhurried. The lane is seven metres wide and the whole of it is
 * covered in about two seconds, which is enough to pick a line and to move over for
 * somebody pulling out, without being twitchy at a speed this low.
 */
const PIT_STEER_RATE = 3.4;

/** Metres from the pit wall and the box line a car keeps for itself. */
const PIT_CAR_HALF_WIDTH = 1.15;

/**
 * How far before the box the game starts taking the line back, and how far after it
 * the car is handed back to the driver on the way out.
 *
 * The crew are standing in one place, so the last stretch into the box is not a
 * matter of opinion: whatever line the driver has chosen down the lane, the car is
 * eased across onto its own mark and arrives square on it.
 */
const PIT_BOX_PULL = 36;
/**
 * The car aims at its box from here on, and the last stretch is deliberately spare:
 * a car follows the line it is given a couple of metres late, so the aim has to
 * arrive at the mark before the car does or it stops just short of it.
 */
const PIT_BOX_SETTLED = 14;
const PIT_REJOIN = 26;

/** Fastest the ease onto the mark may shuffle a car, so it never looks like a jump. */
const PIT_EASE_SPEED = 5;

/** The most a pit-lane wall may move a car in one step. A wall nudges; it never throws. */
const PIT_WALL_NUDGE = 0.5;

/**
 * The gap in the fast lane a car waits for before pulling out of its box, in metres
 * behind and ahead, and the longest it will ever wait.
 *
 * A whole field pits on the same lap, so the first car to be released is being
 * released into thirteen others still streaming past on their way to their own
 * boxes. Pull out into that and the two of them wedge together in a lane with no
 * room to get round - and a car stuck in the pit lane is properly stuck, because
 * the marshals do not come into the pits. So the crew hold the car, exactly as a
 * real crew do, until there is somewhere to go.
 */
const PIT_MERGE_BEHIND = 26;
const PIT_MERGE_AHEAD = 7;
const PIT_MERGE_MAX_WAIT = 4;
/*
 * A player is never held at all. The crew drop the car and it goes: nobody is kept
 * sitting in their box, or kept from leaving the lane, because another car is coming.
 * What makes that safe is that cars in the pit lane do not collide with one another,
 * nor with cars out on the circuit (see resolveCarContacts), and a car that has just
 * rejoined is given PIT_REJOIN_GRACE seconds to get up to speed before contact with
 * the circuit traffic comes back - so it can neither wedge in the lane nor be
 * blocked at the exit.
 */
const PIT_REJOIN_GRACE = 2.0;

/**
 * How far before the pit entry a car starts slowing down, and how hard it brakes.
 *
 * This is the difference between a pit lane that works and one that only looks like
 * it does. Scrubbing off two hundred kilometres an hour takes about a hundred and
 * fifty metres, and if that happens after the car has turned into the lane then
 * nothing else in the lane can work: the car cannot follow the line it is given
 * while it is braking that hard, so the driver's steering does nothing, the car
 * arrives beside its box instead of on it, and it is doing well over the pit limit
 * the whole time it is between the white lines.
 *
 * So the braking is done where a real driver does it - out on the circuit, on the
 * run down to the entry. The car crosses into the lane already at the limit, and
 * from there the steering is precise enough to be worth giving to anybody.
 */
const PIT_APPROACH = 190;
const PIT_APPROACH_BRAKE = 20;   // m/s², a firm but unremarkable stop

export const EVENT = {
  SPIN_OFF: 'SPIN_OFF',
  TOP_SPEED: 'TOP_SPEED',
  OVERTAKE: 'OVERTAKE',
  CLOSE_BATTLE: 'CLOSE_BATTLE',
  FINISH_LINE: 'FINISH_LINE',
};

/**
 * The sessions of a championship weekend (see Game.runWeekendChampionship).
 *
 * A session is not a race: every car is out on the circuit at once, spread round the
 * lap, for a set time, chasing its best lap. When the clock runs out the chequered
 * flag comes out, and each car's session ends as it next crosses the line - so a
 * lap already under way when time runs out still counts, exactly as it does for real.
 */
export const SESSIONS = [
  { id: 'p1', kind: 'practice', name: 'Practice 1', short: 'P1' },
  { id: 'p2', kind: 'practice', name: 'Practice 2', short: 'P2' },
  { id: 'p3', kind: 'practice', name: 'Practice 3', short: 'P3' },
  { id: 'p4', kind: 'practice', name: 'Practice 4', short: 'P4' },
  { id: 'q', kind: 'qualifying', name: 'Qualifying', short: 'Q' },
];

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

function makeEntry(index, entry, isPlayer, playerIndex, steering, penalties = null) {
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
    // Where across the fast lane this car is being steered, in metres either side of
    // the middle. Positive is toward the circuit; the driver moves it, and it is
    // wound back to nothing on the way into the box.
    pitOffset: 0,
    pitTimer: 0,
    // How long this team's crew take over a stop. Their own figure, so a stop with a
    // quick team really is quicker than one with a slow team.
    pitStopSeconds: stopSecondsFor(entry.team),
    // Has this car stopped at all yet? The number of stops it OWES is pitPlan; this
    // is only "has been in once", which the season report reads.
    hasPitted: false,
    pitStops: 0,
    // The laps this car comes in on, decided before the lights go out from its
    // team's average. Stops already made are counted off the front by pitStops.
    pitPlan: [],
    pitTimeLost: 0,
    wheelChange: 0,       // 0..1, drives the wheels-off-wheels-on animation
    tyreAge: 0,           // laps on this set

    // The stewards' notebook on this car: which penalties apply to it, the warnings
    // it has had and the seconds it has been given. Only players have any switched
    // on - see race/penalties.js.
    penalty: penaltyState(isPlayer ? penalties : null),
    // Seconds left in which a car that has just come out of the pits passes through
    // other cars rather than being blocked by them.
    pitGhost: 0,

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
    /* Whether this race has pit stops at all. HOW MANY and WHEN is no longer one
     * number for the whole field - each car carries its own plan, worked out from its
     * team's average and the length of the race. See race/pitStrategy.js. */
    this.plannedStops = Math.max(0, length.stops || 0);
    this.hasPitStops = this.plannedStops > 0 && this.laps > 1;
    // Practice: one lap with the circuit to yourself, for learning it.
    this.practice = !!length.practice;
    this.onEvent = options.onEvent || (() => {});
    this.stewards = new Stewards(track, (e) => this.onEvent(e));

    /* A practice or qualifying session rather than a race: { id, kind, name, duration }.
     * No laps to run, no pit stops, no penalties - a clock, and a best lap each. */
    this.session = options.session || null;
    if (this.session) {
      this.laps = Infinity;
      this.plannedStops = 0;
      this.hasPitStops = false;
      this.practice = false;
      this.sessionTimeLeft = this.session.duration;
      this.flagOut = false;
      this.flagTime = null;
      // The longest anybody can need to finish a lap begun as the flag falls.
      this.flagLapAllowance = Math.max(90, track.estimatedLapTime() * 1.6);
    }
    /* The starting grid in order, as driver ids, when it has been decided beforehand -
     * by qualifying. Otherwise the grid is drawn up at random (assignGrid). */
    this.gridOrder = Array.isArray(options.gridOrder) ? options.gridOrder : null;

    this.time = 0;
    this.phase = PHASE.COUNTDOWN;
    // A session has no standing start: the cars are already out on the circuit.
    this.countdown = this.session ? 0.01 : 5.0;
    this.finishOrder = [];
    this.events = [];
    this.snapshots = [];
    this.snapshotTimer = 0;
    this.accumulator = 0;

    /* --- build the 22-car field --- */
    //
    // A player may be driving a custom driver they have won. That driver takes a seat
    // at their team, so the grid stays at 22, and it is only ever driven by the person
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
      this.cars.push(makeEntry(this.cars.length, e, true, i, options.players[i].steering,
        options.players[i].penalties));
    });
    // In practice you have the circuit to yourself, so the AI field is left out.
    if (!this.practice) {
      aiEntries.forEach((e) => {
        this.cars.push(makeEntry(this.cars.length, e, false, -1));
      });
    }
    // Every car its own engine temperature, starting from this circuit's heat.
    for (const car of this.cars) car.temperature = temperatureState(track.def);
    this.players = this.cars.filter((c) => c.isPlayer);
    this.planPitStops();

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
    /* Qualifying decided it: the grid is that order, exactly, first to last - pole
     * position is P1 on the grid. Anybody missing from the list (there should be
     * nobody) lines up behind, in the order they were entered. */
    if (this.gridOrder) {
      const rank = (car) => {
        const i = this.gridOrder.indexOf(car.driver.id);
        return i < 0 ? this.gridOrder.length + car.index : i;
      };
      const grid = [...this.cars].sort((a, b) => rank(a) - rank(b));
      grid.forEach((car, i) => {
        car.gridPosition = i + 1;
        car.position = i + 1;
      });
      this.grid = grid;
      this.order = [...grid];
      this.prevOrder = this.order.map((c) => c.index);
      return;
    }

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
    if (this.session) { this.placeForSession(); return; }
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

  /**
   * A session starts with the field spread out round the lap rather than bunched on
   * the grid, the way cars leave the pits through a session at their own times - so
   * everybody gets clear track for a flying lap. Each car starts behind the line, and
   * its first crossing starts its timed laps.
   */
  placeForSession() {
    const L = this.track.length;
    const n = this.grid.length;
    const spacing = Math.min(140, (L - 80) / Math.max(1, n));
    this.grid.forEach((car, i) => {
      const s = this.track.wrapS(this.track.startLineS - 40 - i * spacing);
      const smp = this.track.sampleAtS(s);
      const lat = this.track.lineAtS(s).offset;
      car.vehicle.place(smp.x + smp.nx * lat, smp.y, smp.z + smp.nz * lat,
        Math.atan2(smp.dx, smp.dz));
      car.loc = this.track.locate(car.vehicle.x, car.vehicle.z);
      car.prevS = car.loc.s;
      car.maxSThisLap = 0;
      car.progress = car.loc.s;
      car.startS = car.loc.s;
    });
  }

  /**
   * The player calls it a day before the clock runs out. Their car is taken off the
   * circuit - parked, so it neither moves nor gets in anybody's way - and the rest of
   * the field carries on until the session ends, which the game then runs on without
   * drawing it (see Game.runSessionToEnd). The field's times are real either way.
   */
  parkPlayers() {
    for (const car of this.players) {
      car.parked = true;
      car.finished = true;
      if (car.finishTime == null) car.finishTime = this.time;
    }
  }

  /** Runs the session clock, shows the flag, and ends it once everyone is in. */
  updateSessionClock(dt) {
    if (!this.session || this.phase !== PHASE.RACING) return;
    this.sessionTimeLeft = Math.max(0, this.sessionTimeLeft - dt);
    if (!this.flagOut && this.sessionTimeLeft <= 0) {
      this.flagOut = true;
      this.flagTime = this.time;
      this.onEvent({ type: 'sessionFlag' });
    }
    if (!this.flagOut) return;
    // Everybody has crossed the line under the flag - or long enough has passed for
    // any lap that was under way to have been finished.
    if (this.cars.every((c) => c.finished)
        || this.time - this.flagTime > this.flagLapAllowance) {
      this.phase = PHASE.FINISHED;
      this.onEvent({ type: 'sessionFinished' });
    }
  }

  /**
   * The classification of a session: everybody, fastest lap first. A car that never
   * set a time goes to the back, in order of how far it got - which is still a real
   * result, not a made-up one.
   */
  sessionResults() {
    const ranked = [...this.cars].sort((a, b) => {
      const ta = a.bestLap ?? Infinity, tb = b.bestLap ?? Infinity;
      if (ta !== tb) return ta - tb;
      return b.progress - a.progress;
    });
    const pole = ranked[0]?.bestLap ?? null;
    return ranked.map((car, i) => ({
      position: i + 1,
      car,
      driver: car.driver,
      team: car.team,
      bestLap: car.bestLap,
      gap: car.bestLap != null && pole != null ? car.bestLap - pole : null,
      laps: car.lapTimes.length,
    }));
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
      // Out of the session and parked: it does not move.
      if (car.parked) continue;

      /* Work out what the driver is asking for FIRST, then let the pit code take
       * what it needs off them. It needs different things at different moments -
       * only the speed on the run down to the entry, the speed and the line inside
       * the lane - and it can only do that if it is handed the real controls rather
       * than being asked before anybody has decided what they are.
       *
       * A car already in the lane is driven entirely by the pit code, so the AI is
       * not consulted at all: it would spend the stop watching a car that has been
       * stationary for three seconds and conclude it was stuck. */
      const inLane = car.pitState && car.pitState !== PIT.APPROACH;

      if (!racing) {
        // Held on the grid. A player may rev the engine but cannot creep forward
        // or roll back down the hill before the lights go out.
        const rev = car.isPlayer ? (playerInputs[car.playerIndex]?.throttle || 0) : 0;
        input = { throttle: rev, brake: 1, steer: 0, handbrake: true };
      } else if (car.finished) {
        // Slow down on the cool-down lap rather than vanishing.
        input = car.ai
          ? car.ai.update(dt, this.cars, this)
          : { throttle: 0, brake: 0.25, steer: 0 };
        if (car.ai) input.throttle *= 0.5;
      } else if (car.isPlayer) {
        input = playerInputs[car.playerIndex] || { throttle: 0, brake: 0, steer: 0 };
      } else if (inLane) {
        input = { throttle: 0, brake: 0, steer: 0 };
      } else {
        input = car.ai.update(dt, this.cars, this);
      }

      if (racing) input = this.updatePit(car, dt, input) || input;

      // Worn tyres give a little less grip - which is what makes a fresh set worth
      // the time the stop costs.
      const tyreGrip = Math.max(TYRE_WEAR_FLOOR, 1 - car.tyreAge * TYRE_WEAR_PER_LAP);
      // In the pit lane the surface is paved, wherever the car happens to be sitting.
      // On the approach the car is still out on the circuit, so the circuit's own
      // surface is what it is running on.
      const surface = (car.pitState && car.pitState !== PIT.APPROACH)
        ? 'pit' : car.loc.surface;
      const grip = (SURFACE_GRIP[surface] ?? 1) * tyreGrip;
      const drag = SURFACE_DRAG[surface] ?? 0;
      // An overheating engine gives up power (race/temperature.js).
      v.powerScale = car.temperature.power;
      v.step(dt, input, grip, car.loc.grade, drag, car.dragScale ?? 1);
      v.y = car.loc.height;
      if (racing) {
        const where = car.pitState === PIT.STOPPED ? 'box' : (inLane ? 'lane' : 'track');
        const before = car.temperature.stage;
        updateTemperature(car.temperature, dt, v.speed, input, where);
        if (car.temperature.stage !== before) {
          this.onEvent({ type: 'temperatureStage', car, stage: car.temperature.stage, from: before });
        }
      }
    }

    /* ---- contact ---- */
    this.resolveCarContacts();
    // A car in the pit lane is outside the normal track edge on purpose, so the
    // barrier check would shove it straight back onto the circuit. It gets the pit
    // lane's own walls instead.
    for (const car of this.cars) {
      // Only a car actually in the lane gets the lane's walls. One still slowing on
      // the approach is out on the circuit, and the circuit's barrier is its own.
      if (car.pitState && car.pitState !== PIT.APPROACH) this.resolvePitWalls(car);
      else this.resolveBarrier(car);
    }

    /* ---- track position, laps, stats ---- */
    for (const car of this.cars) {
      const v = car.vehicle;
      const prev = car.loc;
      car.loc = track.locate(v.x, v.z, prev ? prev.index : -1);
      this.updateLap(car, dt);
      // Practice and qualifying delete a lap that went past the track limits - judged,
      // like the race stewards, on the drivers who have Track Limits switched on.
      if (racing && this.session && car.penalty?.settings?.trackLimits && car.started && !car.lapInvalid
          && !car.pitState && !car.finished && v.speed > 8
          && Math.abs(car.loc.lateral) - car.loc.width * 0.5 > TRACK_LIMIT_MARGIN) {
        car.lapInvalid = true;
        this.onEvent({ type: 'lapInvalidated', car });
      }
      if (racing && !this.session) {
        this.stewards.watch(car, dt, this.time, !!car.pitState);
        if (car.pitGhost > 0) car.pitGhost = Math.max(0, car.pitGhost - dt);
      }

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
      if (!this.session) this.updateBattles(dt);
      this.recordSnapshot(dt);
      this.updateSessionClock(dt);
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
        // Nothing before the first crossing is timed, so nothing can be deleted.
        car.lapInvalid = false;
        // The grid sits behind the line: this first crossing STARTS lap 1.
        car.started = true;
        car.lapStart = this.time;
        // Crossing the line under the chequered flag ends a car's session.
        if (this.session && this.flagOut) {
          car.finished = true;
          car.finishTime = this.time;
        }
      } else {
        const lapTime = this.time - car.lapStart;
        car.lapTimes.push(lapTime);
        // In practice and qualifying a lap with all four wheels over the line is
        // deleted, as in real F1: it is driven and counted, but it cannot be a time.
        const deleted = this.session && car.lapInvalid;
        car.lapInvalid = false;
        if (deleted) {
          car.deletedLaps = (car.deletedLaps || 0) + 1;
          this.onEvent({ type: 'lapDeleted', car, lapTime });
        } else {
          if (this.session) (car.validLaps ||= []).push(lapTime);
          if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
        }
        car.lapStart = this.time;
        car.lapsCompleted++;
        car.tyreAge++;
        if (this.session && this.flagOut) {
          // That was the last lap of this car's session: it counted, and now it is in.
          car.finished = true;
          car.finishTime = this.time;
        }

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
    /* Time penalties are served at the flag, as they are in a real race: added to the
     * car's race time, and the order worked out again with them included. A stable
     * sort, so cars with nothing added keep the order they crossed the line in. */
    const penalised = (car) => car.finishTime + (car.penalty?.seconds || 0);
    if (this.finishOrder.some((c) => c.penalty?.seconds > 0)) {
      this.finishOrder = this.finishOrder
        .map((car, i) => ({ car, i }))
        .sort((a, b) => (penalised(a.car) - penalised(b.car)) || (a.i - b.i))
        .map((x) => x.car);
    }
    this.finishOrder.forEach((car, i) => { car.finalPosition = i + 1; });
    this.onEvent({ type: 'raceFinished' });
  }

  /* --------------------------- ordering ----------------------------- */

  updateOrder() {
    // In a session the order is the timing screen: fastest lap first.
    if (this.session) {
      this.order = this.sessionResults().map((r) => r.car);
      this.order.forEach((car, i) => { car.position = i + 1; });
      this.prevOrder = this.order.map((c) => c.index);
      return;
    }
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

  /**
   * Works out every car's stops before the lights go out.
   *
   * Each team has its own average (data/teams.js), scaled to the length of this
   * race, so the field no longer dives into the pit lane together on one prearranged
   * lap - McLaren come in more often than Racing Bull, and the traffic in the lane
   * sorts itself out across the race instead of arriving all at once.
   *
   * Decided up front rather than lap by lap because a strategy IS a plan: it is what
   * a team decides on Saturday and then races to.
   */
  planPitStops() {
    for (const car of this.cars) {
      car.pitPlan = this.hasPitStops
        ? planPitStops(car.team, this.laps, this.plannedStops) : [];
    }
  }

  /** Is this car due in the pits on the lap it is currently running? */
  isPitLapFor(car) {
    const next = this.nextPitLap(car);
    return next !== null && !car.finished && car.started
      && car.lapsCompleted + 1 === next;
  }

  /**
   * The next lap this car is due in the pits, or null if it has no stops left.
   *
   * The plan is a list of laps made at the start of the race; stops already served
   * are counted off the front of it, so this is simply the next one still owed.
   */
  nextPitLap(car) {
    if (!this.hasPitStops || !car.pitPlan) return null;
    const next = car.pitPlan[car.pitStops];
    return next === undefined ? null : next;
  }

  /** Every stop this car still owes, for the HUD and for anything reading strategy. */
  remainingPitLaps(car) {
    if (!this.hasPitStops || !car.pitPlan) return [];
    return car.pitPlan.slice(car.pitStops);
  }

  /**
   * Is this car on the run down to the pit entry, on the lap it must pit?
   *
   * The awkward part is that the pit entry sits just AFTER the start line, so the
   * approach to it is the end of the lap before. A car on lap 1 with the stop due on
   * lap 2 is already approaching, and asking "which lap is this car on" gives the
   * wrong answer by one. So the question asked here is the one that matters: which
   * lap will this car be on when it reaches the entry?
   */
  isApproachingPits(car) {
    const due = this.nextPitLap(car);
    if (due === null || car.finished || !car.started) return false;
    const entryS = this.track.pit?.entryS;
    if (entryS === undefined) return false;

    const toEntry = this.track.deltaS(car.loc.s, entryS);
    if (toEntry <= 0 || toEntry > PIT_APPROACH) return false;

    const crossesTheLineFirst = car.loc.s > entryS;
    const lapAtEntry = car.lapsCompleted + (crossesTheLineFirst ? 2 : 1);
    return lapAtEntry === due;
  }

  /**
   * Drives a car through its pit stop, and returns the controls to use this step.
   * Returns null if the car is not in the pits.
   *
   * The speed is not the driver's to choose. A real car crosses the line under a
   * limiter that will not let it go a mile an hour faster whatever the driver asks
   * for, and that is what happens here: the throttle and the brake are taken over
   * for the length of the lane, so the pit limit is never something you can break.
   *
   * The LINE through the lane is the driver's. Left and right move the car across
   * the fast lane exactly as they do on the circuit - to hold a line of your own, to
   * come past a car queueing for its box, to get out of the way of one pulling out.
   * The last thirty metres into the box are taken back, because the crew stand where
   * they stand, and a stop that depended on parking accurately with four keys would
   * be a punishment rather than a part of the race.
   *
   * @param driving whatever is currently driving this car - the player's keys, or
   *                the AI's controls. Read for its steering only.
   */
  updatePit(car, dt, driving = null) {
    const pit = this.track.pit;
    if (!pit) return null;
    const v = car.vehicle;
    const s = car.loc.s;

    // Start slowing on the circuit, on the run down to the entry.
    if (!car.pitState && this.isApproachingPits(car)) {
      car.pitState = PIT.APPROACH;
      car.pitOffset = 0;
      this.onEvent({ type: 'pitApproach', car });
    }

    if (car.pitState === PIT.APPROACH) {
      const toEntry = this.track.deltaS(s, pit.entryS);
      // Past the entry: turn in. The car is at the limit by now, which is what makes
      // everything after this point behave.
      if (toEntry <= 0 || toEntry > PIT_APPROACH * 1.5) {
        car.pitState = PIT.ENTERING;
        this.onEvent({ type: 'pitEntered', car });
      } else {
        /* The speed a car must already be down to at this point if it is going to
         * be at the pit limit by the entry, braking steadily the whole way. Well
         * back it comes out above racing speed, so nothing happens; the brakes come
         * on by themselves at the right moment. The line stays the driver's - only
         * the throttle and the brake are taken. */
        const target = Math.sqrt(
          pit.speedLimit * pit.speedLimit + 2 * PIT_APPROACH_BRAKE * toEntry);
        const err = target - v.speed;
        return {
          steer: driving?.steer || 0,
          throttle: err > 0 ? Math.min(1, 0.2 + err * 0.35) : 0,
          brake: err < -0.5 ? Math.min(1, -err * 0.30) : 0,
        };
      }
    }

    // Peel into the lane just after the start line, on the lap the stop is due. This
    // also catches a car that somehow got here without an approach - being lifted
    // back onto the circuit by the marshals mid-approach, say.
    if (!car.pitState && this.isPitLapFor(car)) {
      const past = this.track.deltaS(pit.entryS, s);
      if (past >= 0 && past < 120) {
        car.pitState = PIT.ENTERING;
        car.pitOffset = 0;
        this.onEvent({ type: 'pitEntered', car });
      }
    }
    if (!car.pitState) return null;

    // How far to this car's OWN box, measured along the lap.
    const boxS = this.track.pitBoxFor(car.index);
    const toBox = this.track.deltaS(s, boxS);

    if (car.pitState === PIT.ENTERING) {
      // Arriving at the mark: at walking pace, and anywhere from a little short of
      // the box to a little past it, because a nudge from behind should not cost
      // somebody their stop.
      if (toBox <= 2.5 && v.speed < 6) {
        car.pitState = PIT.STOPPED;
        car.pitTimer = car.pitStopSeconds ?? pit.stopSeconds;
        car.pitBoxPose = this.track.pitBoxPointAt(boxS);
        this.onEvent({ type: 'pitStopBegin', car });
      }
      // Slow to a stop on the mark: never faster than the pit limit, and easing off
      // as the box approaches.
      const target = Math.max(0, Math.min(pit.speedLimit, toBox * 0.5));
      return this.pitControls(car, target, this.pitLine(car, dt, driving, toBox));
    }

    if (car.pitState === PIT.STOPPED) {
      car.pitTimer -= dt;
      // Ease into the box exactly, so the car sits square on its mark with the crew
      // around it rather than wherever it happened to come to rest. Capped to a
      // shuffle, so a car shoved off its mark walks back rather than teleporting.
      const pose = car.pitBoxPose;
      if (pose) {
        const blend = Math.min(1, dt * 6);
        const dx = (pose.x - v.x) * blend;
        const dz = (pose.z - v.z) * blend;
        const move = Math.hypot(dx, dz);
        const cap = PIT_EASE_SPEED * dt;
        const scale = move > cap ? cap / move : 1;
        v.x += dx * scale;
        v.z += dz * scale;
        const want = Math.atan2(pose.sample.dx, pose.sample.dz);
        let d = want - v.yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        v.yaw += d * blend;
      }
      // Wheels come off over the first third, go back on over the last third.
      const done = 1 - Math.max(0, car.pitTimer) / (car.pitStopSeconds ?? pit.stopSeconds);
      car.wheelChange = Math.min(1, Math.max(0, (0.5 - Math.abs(done - 0.5)) * 3));
      car.pitTimeLost += dt;
      // The work is done, but the car is only released when there is a gap in the
      // lane to be released into. Waiting costs time, which is exactly what it costs
      // a real team, and is far better than a wedged car nobody can free.
      if (car.pitTimer <= 0
          && (car.isPlayer || car.pitTimer < -PIT_MERGE_MAX_WAIT
            || this.pitLaneClearFor(car, boxS))) {
        car.pitState = PIT.LEAVING;
        car.hasPitted = true;
        car.pitStops++;
        car.tyreAge = 0;              // fresh set
        car.wheelChange = 0;
        car.pitOffset = 0;            // rejoins the fast lane down the middle
        this.onEvent({ type: 'pitStopEnd', car });
      }
      return { throttle: 0, brake: 1, steer: 0, handbrake: true };
    }

    // Leaving: run down the lane to the exit, then rejoin the track.
    const toExit = this.track.deltaS(s, pit.exitS);
    if (toExit <= 2 || toExit > this.track.length * 0.5) {
      car.pitState = null;
      car.pitOffset = 0;
      car.wheelChange = 0;
      car.pitGhost = PIT_REJOIN_GRACE;
      this.onEvent({ type: 'pitExited', car });
      return null;
    }
    return this.pitControls(
      car, pit.speedLimit, this.pitLine(car, dt, driving, toBox));
  }

  /**
   * Is the fast lane beside this box clear enough to pull out into?
   *
   * Only cars actually moving down the lane count. One parked in its own box is out
   * of the way in the working lane, and one still out on the circuit slowing for the
   * entry is nowhere near.
   */
  pitLaneClearFor(car, boxS) {
    for (const other of this.cars) {
      if (other === car || !other.pitState) continue;
      if (other.pitState === PIT.STOPPED || other.pitState === PIT.APPROACH) continue;
      // Positive means the other car is already past the box and on its way.
      const gap = this.track.deltaS(boxS, other.loc.s);
      if (gap > -PIT_MERGE_BEHIND && gap < PIT_MERGE_AHEAD) return false;
    }
    return true;
  }

  /**
   * Where across the pit lane this car should be, this instant.
   *
   * Three things are blended into one number:
   *   - the driver's steering, which moves them across the fast lane and stays where
   *     they left it, the way holding a line on a straight does;
   *   - the pull onto their own box as it comes up;
   *   - the drift back out into the fast lane once the stop is done.
   *
   * @param toBox metres to this car's box, negative once it is behind them
   * @returns a distance from the circuit's centreline, negative into the pits
   */
  pitLine(car, dt, driving, toBox) {
    const pit = this.track.pit;

    // The person holding the keyboard picks their line. An AI car has no opinion and
    // sits in the middle, which is what leaves room to come past one that is queueing.
    const steer = car.isPlayer ? (driving?.steer || 0) : 0;
    /* The sign, which is the whole of this line and is worth being sure about rather
     * than reasoning about: pressing left gives a steering command of +1 (see
     * InputManager.driveInput), and a car on the circuit answering that command has
     * its track `lateral` go UP. So left is +lateral here too, and the car moves the
     * same way for the same key whether it is in the pit lane or out on the track -
     * which is the only thing a driver actually cares about. */
    const room = Math.max(0, pit.fastHalfWidth - PIT_CAR_HALF_WIDTH);
    car.pitOffset = clamp(car.pitOffset + steer * PIT_STEER_RATE * dt, -room, room);

    const chosen = pit.lateral + car.pitOffset;

    if (car.pitState === PIT.LEAVING) {
      // Pulling back out of the box and into the fast lane.
      const since = -toBox;
      const out = clamp(since / PIT_REJOIN, 0, 1);
      return pit.boxLateral + (chosen - pit.boxLateral) * out;
    }

    // On the way in: nothing until the box is close, then all of it by the time the
    // car is on top of it.
    const pull = clamp(
      (PIT_BOX_PULL - toBox) / (PIT_BOX_PULL - PIT_BOX_SETTLED), 0, 1);
    return chosen + (pit.boxLateral - chosen) * pull;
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
    if (car.finished || car.retired) return;
    const v = car.vehicle;

    /* A car in its box is meant to be sitting still, so the clock is held at zero
     * while it is - otherwise it is "stranded" before the crew have even finished,
     * and it starts its out-lap already condemned.
     *
     * The pit lane used to be skipped altogether, which quietly meant there was no
     * way out of a tangle in there at all: two cars wedged in the lane stayed wedged
     * for the rest of the race, several minutes of it, with the race waiting on them.
     * The pits are the one place a driver cannot help themselves, so they need this
     * more than the circuit does, not less. */
    if (car.pitState === PIT.STOPPED) {
      car.progressMark = car.progress;
      car.distanceMark = car.distance;
      car.progressMarkTime = this.time;
      return;
    }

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

    const smp = this.track.sampleAtS(car.loc.s);
    // A car recovered in the pit lane belongs back in the pit lane, pointing down
    // it. Putting it on the racing line would drop it onto a live circuit sideways.
    const inLane = car.pitState && car.pitState !== PIT.APPROACH;
    const offset = inLane ? this.track.pit.lateral : this.track.lineAtS(car.loc.s).offset;
    v.place(
      smp.x + smp.nx * offset,
      smp.y,
      smp.z + smp.nz * offset,
      Math.atan2(smp.dx, smp.dz)
    );
    if (inLane) car.pitOffset = 0;
    // Put back by the marshals is not a trip off the track.
    if (car.penalty) {
      car.penalty.outside = false;
      car.penalty.lastS = null;
      car.penalty.wrongWayTime = 0;
    }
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

  /**
   * Cars that pass through each other rather than colliding: anything in the pit lane,
   * and a car in the first moments after it rejoins from it. This is what keeps the
   * pits from ever wedging, and what lets a car leave the lane whatever is coming.
   */
  ghosted(car) {
    // In a session a car whose session is over is only cruising back: it must not be
    // in the way of anybody still on a timed lap.
    return car.parked || car.pitGhost > 0 || (this.session && car.finished)
      || (car.pitState && car.pitState !== PIT.APPROACH);
  }

  resolveCarContacts() {
    const cars = this.cars;
    const racing = this.phase !== PHASE.COUNTDOWN;
    for (let i = 0; i < cars.length; i++) {
      if (this.ghosted(cars[i])) continue;
      const a = cars[i].vehicle;
      const sa = Math.sin(a.yaw), ca = Math.cos(a.yaw);
      for (let j = i + 1; j < cars.length; j++) {
        if (this.ghosted(cars[j])) continue;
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
          // The stewards judge the incident on how the cars were moving going into
          // it, so they are asked before the bump changes anybody's speed.
          if (racing && !this.session && -rel > 3) {
            this.stewards.contact(cars[i], cars[j], -rel, this.time);
          }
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
    const side = loc.lateral > 0 ? 1 : -1;
    const limit = loc.width * 0.5 + barrierOffset - 1.0;

    /* Note what is deliberately NOT here: a car that goes off on the main straight is
     * stopped by the circuit's barrier, not by the pit wall, so it can end up on the
     * pit side of the white line. That is how the game has always behaved.
     *
     * Walling it off was tried, and the cure was worse than the complaint. The pit
     * wall sits barely two metres beyond the edge of the road, so making it solid
     * turned the whole main straight - the stretch a nervous driver wobbles down
     * most - into a corridor where a small mistake is a crash. The barrier keeps
     * cars short of the boxes and the crews, and that is the part that matters. */

    if (Math.abs(loc.lateral) > limit) {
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

  /**
   * The two walls of the pit lane: the pit wall on the circuit side, and the garage
   * frontage behind the boxes.
   *
   * Without these the lane is a painted stripe - steer hard enough and you would
   * drive out through the garages, or back onto the circuit in front of cars doing
   * three times your speed.
   *
   * The care here is all about what this must NOT do. A car peeling in is out on the
   * entry road for a hundred metres or more, still braking from full speed and only
   * gradually crossing over, and it is nowhere near either wall while it does. Treat
   * it as being against the pit wall and you shove it sideways into the lane at
   * racing speed - which is exactly the bug that made the lane unusable the first
   * time round. So a wall only ever acts on a car already within its own width of
   * it, and anything still out on the circuit gets the circuit's own barrier.
   */
  resolvePitWalls(car) {
    const pit = this.track.pit;
    if (!pit) { this.resolveBarrier(car); return; }
    const v = car.vehicle;
    const loc = this.track.locate(v.x, v.z, car.loc ? car.loc.index : -1);
    const s = loc.sample;

    const innerLimit = pit.innerEdge + PIT_CAR_HALF_WIDTH;
    const outerLimit = pit.outerEdge - PIT_CAR_HALF_WIDTH;

    // Coming back out over the pit wall, along the stretch where there is one. The
    // band is one car wide, so the push is always a nudge and never a jump.
    if (loc.lateral > -innerLimit && loc.lateral <= -pit.innerEdge
        && this.track.pitWallCovers(loc.s)) {
      v.hitWall(-s.nx, -s.nz, Math.min(PIT_WALL_NUDGE, loc.lateral + innerLimit));
      return;
    }

    // Still on the circuit side of the lane: the entry road, or the run back out
    // after the stop. The circuit's barrier is the one that applies out there.
    if (loc.lateral > -pit.innerEdge) { this.resolveBarrier(car); return; }

    // The garage frontage, which is solid the whole length of the lane. Its normal
    // points back toward the circuit, which is the +lateral direction.
    if (loc.lateral < -outerLimit && this.track.pitStretchCovers(loc.s)) {
      v.hitWall(s.nx, s.nz, Math.min(PIT_WALL_NUDGE, -outerLimit - loc.lateral));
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
      // Includes any time penalties, which is the time the car is classified on.
      totalTime: car.finishTime == null ? car.finishTime
        : car.finishTime + (car.penalty?.seconds || 0),
      penaltySeconds: car.penalty?.seconds || 0,
      penalties: car.penalty ? [...car.penalty.list] : [],
      // Distance covered, frozen at the moment this car was classified.
      distance: distanceOf(car),
      lapsDown: Math.max(0, Math.floor((leaderProgress - distanceOf(car)) / L + 0.02)),
      bestLap: car.bestLap,
      averageSpeed: car.speedSamples ? (car.speedSum / car.speedSamples) * 3.6 : 0,
      topSpeed: car.topSpeed,
      overtakes: car.overtakes,
      // How many times this car actually stopped, which now varies by team.
      pitStops: car.pitStops,
      pitPlan: car.pitPlan,
      spins: car.spins,
      gridPosition: car.gridPosition,
    }));
  }
}

/* --------------------------- small helpers ------------------------- */

function clamp(value, lo, hi) { return value < lo ? lo : (value > hi ? hi : value); }

function worldVel(v) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  return { x: v.u * s + v.v * c, z: v.u * c - v.v * s };
}
function setWorldVel(v, wx, wz) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  v.u = wx * s + wz * c;
  v.v = wx * c - wz * s;
}
