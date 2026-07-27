/**
 * A simulated keyboard player, shared by checkPlayerFeel.mjs and the smoke test.
 *
 * The AI is a bad guide to how the car feels to a person: it steers smoothly and by
 * tiny amounts, which a keyboard cannot do. This drives the way someone actually
 * does - keys all the way on or all the way off, with a reaction delay.
 */
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';
import { RaceState, PHASE, PHYSICS_DT } from '../src/race/raceState.js';
import { AIDriver } from '../src/ai/aiDriver.js';

export const DEFAULT_REACTION = 0.16;

/**
 * Turns a smooth controller's wishes into keyboard presses.
 *
 * Steering uses hysteresis: a person commits to a press and holds it until they
 * clearly no longer want to turn that way. Re-deciding from scratch every reaction
 * period makes the driver saw at the wheel several times a second, which nobody
 * does, and makes a perfectly drivable car look undrivable.
 */
export class KeyboardDriver {
  /**
   * @param style 'competent' - lifts and brakes about where a racing driver would
   *              'beginner'  - the way most people actually play: throttle pinned
   *                            except when panicking, braking left far too late and
   *                            still on the brakes while turning in, and steering
   *                            slammed to full lock. This is the one that matters.
   *              'chaos'     - mashes the keys at random. Worse than any real person
   *                            could manage, and the proof that the calm settings
   *                            cannot be spun no matter what is done to them.
   */
  constructor(car, track, reaction = DEFAULT_REACTION, style = 'competent') {
    this.reaction = reaction;
    this.style = style;
    this.car = car;
    this.brain = new AIDriver(car, track);
    this.held = { throttle: 0, brake: 0, steer: 0 };
    this.timer = 0;
  }

  update(dt, cars, race) {
    const want = this.brain.update(dt, cars, race);
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = this.reaction;
      const mag = Math.abs(want.steer);
      const dir = Math.sign(want.steer);
      const stillHolding = this.held.steer !== 0 && dir === this.held.steer;

      if (this.style === 'chaos') {
        // Random keys, with the throttle held most of the time so it is fast enough
        // to be dangerous. Deliberately unfair.
        const roll = Math.random();
        this.held = {
          throttle: roll < 0.75 ? 1 : 0,
          brake: roll > 0.88 ? 1 : 0,
          steer: Math.random() < 0.55 ? (Math.random() < 0.5 ? -1 : 1) : 0,
        };
      } else if (this.style === 'beginner') {
        // Full lock at the slightest suggestion, and hangs on to it.
        const threshold = stillHolding ? 0.02 : 0.08;
        // Only brakes once it is genuinely much too fast, so braking overlaps
        // turn-in - the classic way a beginner spins a car.
        const braking = want.brake > 0.6;
        this.held = {
          throttle: braking ? 0 : 1,   // otherwise flat out, always
          brake: braking ? 1 : 0,
          steer: mag > threshold ? dir : 0,
        };
      } else {
        const threshold = stillHolding ? 0.05 : 0.16;
        this.held = {
          throttle: want.throttle > 0.45 ? 1 : 0,
          brake: want.brake > 0.25 ? 1 : 0,
          steer: mag > threshold ? dir : 0,
        };
      }
    }
    return this.held;
  }
}

/**
 * Drives a number of laps at a given steering setting, and measures it.
 *
 * @param traffic false = alone on track, which measures the car itself
 *                true  = a full 14-car race, which is how the game is really played.
 *                        Contact with other cars is a major cause of spins and the
 *                        solo test cannot see it at all.
 */
export function driveLaps(levelId, laps = 4, reaction = DEFAULT_REACTION,
  style = 'competent', traffic = false, trackId = TRACKS[0].id) {
  const track = new Track(findTrack(trackId));
  const race = new RaceState(track, {
    mode: 1,
    players: [{ driverId: 'verstappen', steering: levelId }],
    onEvent: () => {},
  });

  const me = race.players[0];
  if (traffic) {
    // Everyone else is driven by the AI, as in a real race.
    for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);
  } else {
    race.cars = [me];
    race.order = [me];
    race.prevOrder = [me.index];
    race.grid = [me];
    race.placeOnGrid();
  }
  race.laps = laps;

  const driver = new KeyboardDriver(me, track, reaction, style);
  let t = 0, onKerb = 0, onGrass = 0, spinTime = 0, worstSlide = 0, worstWide = 0;
  let racingTime = 0;

  while (race.phase !== PHASE.FINISHED && t < 900) {
    const input = driver.update(PHYSICS_DT, race.cars, race);
    race.step(PHYSICS_DT, [input]);
    t += PHYSICS_DT;
    if (race.phase !== PHASE.RACING) continue;
    racingTime += PHYSICS_DT;

    const v = me.vehicle;
    if (me.loc.surface === 'kerb') onKerb += PHYSICS_DT;
    if (me.loc.surface === 'grass') onGrass += PHYSICS_DT;
    if (v.spinning) spinTime += PHYSICS_DT;
    // How far sideways the car is travelling compared with where it points.
    const slide = Math.abs(Math.atan2(v.v, Math.max(1, Math.abs(v.u)))) * 57.3;
    if (v.speed > 8) worstSlide = Math.max(worstSlide, slide);
    // How far past the white line it ran - the signature of understeer.
    worstWide = Math.max(worstWide, Math.abs(me.loc.lateral) - me.loc.width * 0.5);
  }

  return {
    spins: me.spins,
    onKerb, onGrass, racingTime, spinTime,
    worstSlide, worstWide,
    best: me.bestLap,
    laps: me.lapsCompleted,
  };
}
