/**
 * Movie mode: the whole race, start to finish, under the player's control.
 *
 * The highlights reel next door picks a minute of the best moments and plays them at
 * normal speed, because that is what a highlights reel is. This is the opposite: no
 * editing, no cuts, the entire race from the lights going out to the flag, with the
 * controls of a video player - play, pause, wind forwards, wind back, and jump to any
 * moment of it.
 *
 * Built from exactly the same snapshots the reel uses (spec section 13: event
 * snapshots, never video), so it costs nothing extra to record and a whole race can
 * be scrubbed through instantly in either direction.
 *
 * Deliberately free of any DOM or three.js. It owns WHERE the film is up to and
 * WHOSE car is being followed, and nothing about how any of that is drawn, so the
 * whole thing can be exercised from node.
 */
import { poseCarsAt } from './replayManager.js';

/**
 * The speeds the film can run at, slowest to fastest, with a stop in the middle.
 *
 * Symmetrical on purpose: everything you can do forwards you can do backwards at the
 * same speed, which is what makes winding back to the moment you missed feel like
 * winding back rather than like a different feature.
 */
export const MOVIE_RATES = [-8, -4, -2, -1, 0, 1, 2, 4, 8];

/** Where a standing start is: rate 1, playing forwards. */
const NORMAL_SPEED = MOVIE_RATES.indexOf(1);
const STOPPED = MOVIE_RATES.indexOf(0);

/** How far a single jump moves, in seconds of race. */
export const MOVIE_SKIP = 10;

export class MovieManager {
  /** @param race the finished RaceState */
  constructor(race) {
    this.race = race;
    this.snapshots = race.snapshots || [];

    // The film runs from the first snapshot to the last. The clock the rest of the
    // game shows is race time, so the film is measured in it too.
    this.startTime = this.snapshots.length ? this.snapshots[0].t : 0;
    this.endTime = this.snapshots.length
      ? this.snapshots[this.snapshots.length - 1].t : 0;
    this.duration = Math.max(0, this.endTime - this.startTime);

    this.time = this.startTime;
    this.rateIndex = NORMAL_SPEED;
    this.finished = false;
    // Set for a moment each time the film reaches an end, so the screen can say why
    // it stopped rather than just stopping.
    this.atEnd = null;

    /* Playback rewinds each car's position and lap count to mid-race values, so the
     * final ones are kept here and put back afterwards - otherwise the results screen
     * shows mid-race standings after you have watched the film. */
    this.finalState = race.cars.map((car) => ({
      car, position: car.position, lapsCompleted: car.lapsCompleted,
    }));

    this.followable = this.buildFollowList();
    this.followIndex = 0;
  }

  /**
   * Whose car the film can follow.
   *
   * Everybody who was playing comes first, in player order, so in a shared race each
   * person can watch their own race back. The winner goes on the end when they were
   * not one of the players, because the race that decided the result is usually worth
   * a look too.
   */
  buildFollowList() {
    const list = [...this.race.players];
    const results = this.race.results?.() || [];
    const winner = results.length ? results[0].car : null;
    if (winner && !list.includes(winner)) list.push(winner);
    return list.length ? list : this.race.cars.slice(0, 1);
  }

  get followed() { return this.followable[this.followIndex] || null; }

  /** Watch somebody else. Wraps round, so one control reaches everybody. */
  followNext() {
    if (this.followable.length < 2) return this.followed;
    this.followIndex = (this.followIndex + 1) % this.followable.length;
    return this.followed;
  }

  /* ---------------------------- transport --------------------------- */

  get rate() { return MOVIE_RATES[this.rateIndex]; }
  get paused() { return this.rate === 0; }

  /** How far through, 0 to 1, for a progress bar. */
  get progress() {
    return this.duration > 0 ? (this.time - this.startTime) / this.duration : 0;
  }

  play() { if (this.paused) this.rateIndex = NORMAL_SPEED; }
  pause() { this.rateIndex = STOPPED; }

  togglePause() {
    if (this.paused) this.play(); else this.pause();
  }

  /**
   * One step faster, or one step less far into rewind.
   *
   * Stepping through zero rather than around it means the same control both speeds
   * the film up and brings it back out of rewind, which is how every video player
   * anybody has used already behaves.
   */
  faster() {
    this.rateIndex = Math.min(MOVIE_RATES.length - 1, this.rateIndex + 1);
    return this.rate;
  }

  slower() {
    this.rateIndex = Math.max(0, this.rateIndex - 1);
    return this.rate;
  }

  /** Jump, without changing whether the film is running or which way. */
  skip(seconds) {
    this.seek(this.time + seconds);
  }

  seek(t) {
    const wanted = Math.max(this.startTime, Math.min(this.endTime, t));
    this.time = wanted;
    this.atEnd = null;
    this.finished = false;
  }

  /** Jump to a fraction of the way through - what dragging a progress bar does. */
  seekFraction(f) {
    this.seek(this.startTime + this.duration * Math.max(0, Math.min(1, f)));
  }

  /**
   * Advance the film.
   *
   * @param dt real seconds since the last frame
   * @returns the car being followed, which is never null while the film is up
   */
  update(dt) {
    if (this.duration <= 0) {
      this.finished = true;
      return this.followed;
    }

    const moved = dt * this.rate;
    if (moved !== 0) {
      const next = this.time + moved;
      /* Running off either end stops the film rather than wrapping it. Wrapping would
       * be worse than useless: winding back past the start would fling you to the
       * chequered flag, which is the one moment somebody rewinding has just decided
       * they did not want to be at. */
      if (next >= this.endTime) {
        this.time = this.endTime;
        this.pause();
        this.atEnd = 'end';
      } else if (next <= this.startTime) {
        this.time = this.startTime;
        this.pause();
        this.atEnd = 'start';
      } else {
        this.time = next;
        this.atEnd = null;
      }
    }
    return this.followed;
  }

  /** Pose every car for the moment the film is showing. */
  applyPose(dt = 1 / 60) {
    poseCarsAt(this.race, this.snapshots, this.time, dt * this.rate);
  }

  /** Puts the final standings back once the film is closed. */
  restoreFinalState() {
    for (const s of this.finalState) {
      s.car.position = s.position;
      s.car.lapsCompleted = s.lapsCompleted;
    }
  }

  /**
   * What to write across the bottom: where the film is up to, how fast it is going,
   * and whose car is on screen.
   */
  caption() {
    const car = this.followed;
    return {
      time: this.time,
      duration: this.duration,
      elapsed: this.time - this.startTime,
      progress: this.progress,
      rate: this.rate,
      paused: this.paused,
      atEnd: this.atEnd,
      driver: car?.driver || null,
      team: car?.team || null,
      position: car?.position ?? null,
      // Only worth saying whose car it is when more than one person was racing.
      playerLabel: car?.isPlayer && this.race.mode > 1
        ? `PLAYER ${car.playerIndex + 1}` : '',
    };
  }
}
