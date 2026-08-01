/**
 * Apex Grand Prix - entry point.
 *
 * Owns the renderer, the screen flow (title -> driver -> circuit -> race -> replay
 * -> results), the input manager, and the render loop including split-screen.
 *
 * Physics runs at a fixed timestep inside RaceState regardless of frame rate
 * (spec section 13); this file only decides what to draw.
 */
import * as THREE from '../vendor/three.module.js';

import { Track } from './track/trackGeometry.js';
import { buildTrackMeshes, buildEnvironment } from './track/trackMesh.js';
import { findTrack } from './data/tracks.js';
import { buildCar } from './render/carModel.js';
import { CameraRig, VIEW_LABELS } from './render/cameras.js';
import { RaceState, PHASE } from './race/raceState.js';
import { ReplayManager, REPLAY_DURATION } from './replay/replayManager.js';
import { Hud, formatTime } from './ui/hud.js';
import { GameAudio } from './audio/audio.js';
import { driverName, teamName } from './data/teams.js';
import * as Screens from './ui/screens.js';
import { InputManager } from './input.js';
import {
  computeViewports, isSideBySide, onViewportChange, dividers,
  fitStage, STAGE_W, STAGE_H,
} from './ui/layout.js';
import { ProfileStore, ordinal as ordinalOf, PRIZE_COST } from './profiles.js';
import { Championship, roundFromRace } from './championship.js';
import { TouchControls } from './touch.js';

/* ============================== input ============================== */


/* ============================== game =============================== */

class Game {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.overlay = document.getElementById('hud');
    this.overlayCtx = this.overlay.getContext('2d');

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // 1, deliberately. The render target is exactly 640x360 pixels and the browser
    // scales that up - drawing more pixels than that and letting them be squeezed back
    // down would cost frame rate for nothing.
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.store = new ProfileStore();
    this.profiles = [];
    // Set while a season is being raced; null for a one-off race.
    this.championship = null;
    this.seasonAction = null;
    this.input = new InputManager(window);
    this.audio = new GameAudio();
    this.input.onFirstInput = () => this.audio.start();
    window.addEventListener('pointerdown', () => this.audio.start(), { once: true });

    // 'desktop' or 'mobile', chosen on the first screen.
    this.device = null;
    // Inside the stage, so the controls are laid out in 640x360 units and scaled with
    // everything else rather than floating over the top at real pixel sizes.
    this.touch = new TouchControls(document.getElementById('stage') || document.body);
    this.touch.onFirstInput = () => this.audio.start();

    this.clock = new THREE.Clock();
    this.rigs = [];
    this.carVisuals = [];
    this.state = 'menu';
    this.fpsSamples = [];

    onViewportChange(() => this.resize());
    this.resize();

    // Global toggles. M mutes - except in a four-player race, where M is player 4's
    // camera key and muting the game every time they change view would be no use to
    // anybody.
    window.addEventListener('keydown', (e) => {
      if (e.key === 'm' || e.key === 'M') {
        if (this.race?.mode === 4) return;
        this.muted = !this.muted;
        this.audio.setMuted(this.muted);
      }
    });

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  /**
   * Fits the 640x360 stage to the window.
   *
   * Nothing inside the game is resized - the render target, the HUD canvas and every
   * menu stay exactly 640x360 for ever. All that changes is how big that box is drawn,
   * which is a CSS transform the browser handles on the GPU. That is what keeps the
   * aspect ratio exact and stops anything being stretched or cut off.
   */
  resize() {
    const stage = document.getElementById('stage');
    const fit = fitStage(stage);
    this.stageFit = fit;

    // The internal resolution. Locked, and never derived from the window.
    this.viewW = STAGE_W;
    this.viewH = STAGE_H;
    this.renderer.setSize(STAGE_W, STAGE_H, false);
    this.overlay.width = STAGE_W;
    this.overlay.height = STAGE_H;
    this.overlayScale = 1;
    this.viewports = null;
  }

  /** Viewport rectangles in stage pixels, top-left origin (spec section 5). */
  computeViewports(count) {
    return computeViewports(count, STAGE_W, STAGE_H);
  }

  /* ------------------------- screen flow -------------------------- */

  /**
   * Sets the game up for a keyboard or for a touchscreen.
   *
   * The choice is remembered so the right one is highlighted next time, but the
   * screen is always shown - a tablet gets passed around, and the person holding it
   * next may want something different.
   */
  setDevice(device) {
    this.device = device;
    const mobile = device === 'mobile';
    document.body.classList.toggle('mobile-mode', mobile);
    this.input.alternate = mobile ? this.touch : null;
    if (!mobile) this.touch.hide();
    try { localStorage.setItem('apex-grand-prix.device', device); } catch { /* fine */ }
  }

  /** What to highlight on the device screen: what was chosen last, or a guess. */
  suggestedDevice() {
    try {
      const saved = localStorage.getItem('apex-grand-prix.device');
      if (saved === 'mobile' || saved === 'desktop') return saved;
    } catch { /* no storage, fall through to the guess */ }
    return TouchControls.likelyTouch() ? 'mobile' : 'desktop';
  }

  async run() {
    for (;;) {
      try {
        if (!this.device) this.setDevice(await Screens.showDeviceSelect(this.suggestedDevice()));

        const mode = await Screens.showTitle(this.device);
        if (mode === 'device') { this.device = null; continue; }

        // Who is at the keyboard. Their settings and records travel with them.
        const profiles = [];
        for (let i = 0; i < mode; i++) {
          const claimed = profiles.map((p) => p.id);
          profiles.push(await Screens.showProfileSelect(this.store, i, mode, claimed));
        }
        this.profiles = profiles;

        // Anyone who has earned a prize gets the chance to spend it before choosing.
        for (let i = 0; i < mode; i++) await this.offerPrize(profiles[i]);

        // Single race or a championship? A saved season is offered here.
        const saved = Championship.from(this.store.championship());
        const event = await Screens.showEventSelect(saved);

        const players = [];
        for (let i = 0; i < mode; i++) {
          const taken = players.map((p) => p.driverId);
          const profile = this.store.get(profiles[i].id) || profiles[i];
          players.push(await Screens.showDriverSelect(i, taken, mode, profile));
        }

        if (event === 'single') {
          const { trackId, laps } = await Screens.showTrackSelect(profiles);
          this.rememberChoices(profiles, players, laps);
          this.claimCustomDrivers(profiles, players, 'single');
          await this.startRace(mode, players, trackId, laps);
          continue;
        }

        // A championship: either carry on with the saved one or set up a new one.
        let champ = saved;
        if (event === 'season') {
          const { laps } = await Screens.showSeasonSetup();
          champ = new Championship({ laps });
        }
        this.rememberChoices(profiles, players, champ.laps);
        // A prize driver taken into a season stays for the whole season, so it is
        // recorded with the season - a table loaded back later still knows them.
        this.claimCustomDrivers(profiles, players, 'championship', champ);
        this.store.saveChampionship(champ.toJSON());
        await this.runChampionship(mode, players, champ);
      } catch (err) {
        if (err && err.message === 'cancelled') continue; // Esc: go back a step
        console.error(err);
        Screens.showError(err?.message || String(err));
        return;
      }
    }
  }

  /**
   * Shows the prize screen when somebody has earned enough for a custom driver.
   *
   * Skipping is fine - the points stay banked. Once a driver has been made the screen
   * stops appearing until it has been used up and another 100 points earned.
   */
  async offerPrize(profile) {
    if (!this.store.canMakeCustomDriver(profile.id)) return;
    const current = this.store.get(profile.id);
    const choice = await Screens.showPrizeScreen(current);
    if (choice) this.store.makeCustomDriver(profile.id, choice);
  }

  /**
   * Notes that a prize driver has been taken out, and what for.
   *
   * A single race uses it up as soon as that race is over; a championship keeps it for
   * the whole season. Either way it is only ever driven by the person who won it.
   */
  claimCustomDrivers(profiles, players, kind, champ = null) {
    players.forEach((player, i) => {
      if (!player.custom) return;
      this.store.useCustomDriver(profiles[i].id, kind, champ ? champ.id : null);
      champ?.addCustom(player.custom);
    });
  }

  /** Remembers each person's choices, so next time is set up the way they like it. */
  rememberChoices(profiles, players, laps) {
    profiles.forEach((profile, i) => {
      this.store.rememberSettings(profile.id, {
        steering: players[i].steering,
        driverId: players[i].driverId,
        laps,
      });
    });
  }

  /**
   * Runs a season: race the calendar in order, points after each round, and a
   * champion at the end.
   *
   * The season is written to storage after every round, so closing the window
   * between races loses nothing.
   */
  async runChampionship(mode, players, champ) {
    this.championship = champ;

    while (!champ.complete) {
      const trackId = champ.nextTrackId;

      Screens.showLoading(`Round ${champ.round} of ${champ.total} — building the circuit…`);
      await new Promise((r) => setTimeout(r, 30));

      await this.startRace(mode, players, trackId, champ.laps);

      // startRace only returns once the player has left the results screen; by then
      // the round has been scored and saved, and `action` says what they chose.
      if (this.seasonAction === 'quit') break;
    }

    this.championship = null;
    if (champ.complete) this.store.clearChampionship();
  }

  /* --------------------------- race setup ------------------------- */

  async startRace(mode, players, trackId, laps) {
    this.teardownRace();

    const track = new Track(findTrack(trackId));
    this.track = track;

    this.scene = new THREE.Scene();
    const env = buildEnvironment(track, this.scene, this.renderer);
    this.sun = env.sun;
    buildTrackMeshes(track, this.scene);

    this.race = new RaceState(track, {
      mode,
      laps,
      players,
      onEvent: (e) => this.onRaceEvent(e),
    });

    // Car models.
    this.carVisuals = this.race.cars.map((car) => {
      const model = buildCar(car.team, car.driver);
      this.scene.add(model.group);
      return model;
    });

    // One camera rig per player.
    this.viewports = this.computeViewports(mode);
    this.rigs = this.race.players.map((_, i) => {
      const vp = this.viewports[i];
      const rig = new CameraRig(vp.w / vp.h);
      rig.setView('chase');
      return rig;
    });

    this.hud = new Hud(track);
    if (this.championship) {
      this.hud.addMessage(
        `Round ${this.championship.round} of ${this.championship.total}`, 4.5);
    }
    this.audio.allocateVoices(mode);
    this.audio.setCrowdBase(0.025);

    this.replay = null;
    this.followOverride = null;
    this.state = 'racing';
    this.lastCountdownLights = -1;
    Screens.hideUI();
    if (this.device === 'mobile') this.touch.show();
    this.clock.getDelta(); // discard the loading pause

    // Wait until the race is over and the player has chosen what to do next.
    await this.raceLifecycle(mode, players, trackId, laps);
  }

  async raceLifecycle(mode, players, trackId, laps) {
    // Wait for the race to finish.
    await new Promise((resolve) => { this.onRaceComplete = resolve; });

    // File each person's result under their own name.
    const playerReports = this.recordResults(trackId);
    const champ = this.championship;

    // The on-screen controls have no job once the flag is out, and they would sit on
    // top of the results.
    this.touch.hide();

    // Score the championship round before the results screen appears - so the points
    // can be shown next to the finishing order, and so a race that has been run can
    // never be lost by closing the window on the results.
    if (champ) {
      const { rows, fastestDriverId } = roundFromRace(this.race);
      champ.recordRound(trackId, rows, fastestDriverId);
      this.store.saveChampionship(champ.toJSON());
    }

    // A beat between the flag and the table of numbers: how did it go, and confetti
    // if it went well. Skipped for a practice lap, which has nobody to finish ahead of.
    if (!this.race.practice) await this.celebrateRace(playerReports);

    for (;;) {
      const canReplay = this.race.events.some((e) => e.playerIndex >= 0);
      const action = await Screens.showResults(this.race, this.track,
        { canReplay, playerReports, championship: champ });

      if (action === 'replay') {
        Screens.hideUI();
        await this.playReplay();
        continue;                                   // back to the results screen
      }

      if (champ) {
        // The title is settled before the table appears, so the celebration lands
        // between the two - just as it does after a single race.
        if (champ.complete) await this.celebrateSeason(champ, players);

        const next = await Screens.showStandings(champ, {
          justRaced: trackId,
          playerDriverIds: players.map((p) => p.driverId),
        });
        this.seasonAction = next === 'next' ? 'next' : 'quit';
        this.teardownRace();
        return;
      }

      // A prize driver is good for one race, and that race has just been run.
      this.retireCustomDrivers('single');

      if (action === 'again') {
        Screens.showLoading('Back to the grid…');
        await new Promise((r) => setTimeout(r, 30));
        await this.startRace(mode, players, trackId, laps);
        return;
      }
      this.teardownRace();
      return;                                       // back to the main menu
    }
  }

  /**
   * The message between the flag and the results.
   *
   * A podium gets confetti and the points that come with it; anything else gets an
   * encouraging line. In a two-player race the better of the two results decides
   * which it is, because they are both watching the same screen.
   */
  async celebrateRace(reports) {
    const best = reports.reduce(
      (top, r) => (r.position && (!top || r.position < top.position) ? r : top), null);
    const podium = !!best && best.position <= 3;

    const earned = reports.reduce((sum, r) => sum + (r.prizeGained || 0), 0);
    const subtitle = podium
      ? `${ordinalOf(best.position)} place · +${earned} prize points`
        + `${this.prizeProgress(reports)}`
      : 'Every race counts. The podium is closer than you think.';

    await Screens.showCelebration(podium ? 'podium' : 'try', { subtitle });
  }

  /** "72 of 100 points towards your own driver" - only while it means something. */
  prizeProgress(reports) {
    const first = reports[0];
    if (!first) return '';
    const points = this.store.prizePoints(first.profile.id);
    if (points >= PRIZE_COST) return ' · you have earned your own driver!';
    return ` · ${points} of ${PRIZE_COST} towards your own driver`;
  }

  /**
   * The end of a season: files the result, pays out for a title, and celebrates one
   * if the player's team won it.
   */
  async celebrateSeason(champ, players) {
    const outcome = this.recordTitles(champ, players);
    if (!outcome) return;

    // A prize driver taken into this season has now had its outing.
    this.retireCustomDrivers('championship', champ.id);

    if (outcome.won) {
      await Screens.showCelebration('champion', {
        subtitle: `${outcome.team} take the championship · +${outcome.earned} prize points`
          + `${this.prizeProgress(outcome.reports)}`,
      });
    } else {
      await Screens.showCelebration('try', {
        subtitle: `${outcome.team} won the championship. Next season is yours.`,
      });
    }
  }

  /**
   * Adds a finished season to each player's record. A player counts as a champion
   * if the winning team is the team they were driving for.
   */
  recordTitles(champ, players) {
    const team = champ.championTeam();
    const driver = champ.championDriver();
    if (!team || !driver || !this.profiles?.length) return null;

    let won = false;
    let earned = 0;
    const reports = [];
    this.profiles.forEach((profile, i) => {
      const mine = team.drivers.some((d) => d.driver.id === players[i]?.driverId);
      const outcome = this.store.recordChampionship(profile.id, {
        teamName: teamName(team.team),
        driverName: driverName(driver.driver),
        teamChampion: mine,
      });
      if (mine) won = true;
      earned += outcome?.prizeGained || 0;
      reports.push({ profile });
    });

    return { won, earned, reports, team: teamName(team.team) };
  }

  /**
   * Takes back any prize driver whose one outing is over.
   *
   * A driver taken into a season is only retired when THAT season finishes, so
   * stopping halfway and coming back later still finds them waiting.
   */
  retireCustomDrivers(kind, seasonId = null) {
    for (const profile of this.profiles || []) {
      const custom = this.store.customDriver(profile.id);
      if (!custom || custom.usedFor !== kind) continue;
      if (kind === 'championship' && custom.seasonId && custom.seasonId !== seasonId) continue;
      this.store.retireCustomDriver(profile.id);
    }
  }

  /**
   * Files each player's result against their profile, and returns what to show them.
   * Called once per race, before the results screen.
   */
  recordResults(trackId) {
    if (!this.race || !this.profiles?.length) return [];
    const results = this.race.results();
    const fastest = this.race.fastestLap();

    return this.race.players.map((car, i) => {
      const profile = this.profiles[i];
      if (!profile) return null;
      const row = results.find((r) => r.car === car);
      const outcome = this.store.recordRace(profile.id, {
        trackId,
        bestLap: car.bestLap,
        position: row ? row.position : results.length,
        fieldSize: this.race.cars.length,
        tookFastestLap: fastest === car,
        practice: this.race.practice,
      });
      return {
        profile: this.store.get(profile.id) || profile,
        position: row ? row.position : null,
        bestLap: car.bestLap,
        personalBest: outcome.personalBest,
        previousBest: outcome.previousBest,
        // Prize points, which are the player's own and separate from anything the
        // championship awards.
        podium: outcome.podium,
        prizeGained: outcome.prizeGained,
        prizePoints: outcome.prizePoints,
      };
    }).filter(Boolean);
  }

  playReplay() {
    return new Promise((resolve) => {
      this.replay = new ReplayManager(this.race);
      this.replayResolve = resolve;
      this.state = 'replay';
      // Replays always start on the chase camera; the player may switch (spec 10).
      for (const rig of this.rigs) { rig.setView('chase'); rig.initialised = false; }
      this.viewports = this.computeViewports(1);
      this.rigs[0].setAspect(this.viewports[0].w / this.viewports[0].h);
      this.clock.getDelta();
    });
  }

  finishReplay() {
    this.state = 'postrace';
    this.replay?.restoreFinalState();
    this.replay = null;
    this.audio.silenceEngines();
    this.viewports = this.computeViewports(this.race.mode);
    this.rigs.forEach((rig, i) => {
      rig.setAspect(this.viewports[i].w / this.viewports[i].h);
      rig.initialised = false;
    });
    this.replayResolve?.();
    this.replayResolve = null;
  }

  teardownRace() {
    if (this.carVisuals) for (const v of this.carVisuals) v.dispose?.();
    this.carVisuals = [];
    this.rigs = [];
    this.race = null;
    this.replay = null;
    this.scene = null;
    this.state = 'menu';
    this.audio.silenceEngines();
    this.touch.hide();
  }

  /* --------------------------- race events ------------------------ */

  onRaceEvent(e) {
    switch (e.type) {
      case 'collision':
        this.audio.collision(e.force);
        for (const car of e.cars) {
          if (!car.isPlayer) continue;
          const rig = this.rigs[car.playerIndex];
          rig?.addShake(Math.min(1, e.force / 14));
        }
        break;
      case 'replayEvent': {
        const ev = e.event;
        if (ev.type === 'TOP_SPEED') {
          this.hud?.flashTopSpeed(ev.data.speed);
          this.audio.cheer(0.35);
        }
        if (ev.type === 'OVERTAKE') {
          // Small, down the side: these arrive while you are alongside somebody, which
          // is precisely when you need to be able to see out.
          this.hud?.addMessage(
            ev.data.gained ? `Overtake on ${ev.data.rival}` : `${ev.data.rival} got past`,
            2.4,
            { tone: ev.data.gained ? 'good' : 'bad' }
          );
          this.audio.cheer(0.6);
        }
        if (ev.type === 'SPIN_OFF') this.audio.cheer(0.25);
        break;
      }
      case 'pitEntered':
        if (e.car.isPlayer) this.hud?.addMessage('Pit lane - new tyres', 2.5, { tone: 'warn' });
        break;
      case 'pitStopBegin':
        if (e.car.isPlayer) this.audio.cheer(0.3);
        break;
      case 'pitStopEnd':
        if (e.car.isPlayer) {
          this.hud?.addMessage('Fresh tyres - go!', 2, { tone: 'good' });
          this.audio.blip(760, 0.14, 0.16);
        }
        break;
      case 'recovered':
        if (e.car.isPlayer) {
          this.hud?.addMessage('Marshals returned you to the track', 3, { tone: 'warn' });
          this.rigs[e.car.playerIndex]?.addShake(0.2);
        }
        break;
      case 'raceFinished':
        this.hud?.addMessage('Chequered flag', 4, { big: true });
        this.audio.cheer(1.4);
        this.state = 'postrace';
        // A short beat on the flag itself, then the celebration takes over for its
        // three seconds. Kept brief because the celebration is the pause now.
        setTimeout(() => {
          this.audio.silenceEngines();
          this.onRaceComplete?.();
          this.onRaceComplete = null;
        }, 900);
        break;
      default: break;
    }
  }

  /* ----------------------------- loop ----------------------------- */

  loop() {
    requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());

    if (this.state === 'racing' || this.state === 'postrace') this.updateRacing(dt);
    else if (this.state === 'replay') this.updateReplay(dt);

    this.input.endFrame();

    // Rolling frame-rate readout for the debug corner.
    this.fpsSamples.push(dt);
    if (this.fpsSamples.length > 40) this.fpsSamples.shift();
  }

  updateRacing(dt) {
    const race = this.race;
    if (!race) return;

    // Camera switches (edge-triggered, per player).
    race.players.forEach((car, i) => {
      if (this.input.cameraPressed(i, race.mode)) {
        const view = this.rigs[i].cycleView();
        this.audio.blip(520, 0.06, 0.08);
        this.hud?.addMessage(`${race.mode > 1 ? `P${i + 1}: ` : ''}${VIEW_LABELS[view]}`, 1.2);
      }
    });

    const inputs = race.players.map((_, i) =>
      this.state === 'racing' ? this.input.driveInput(i, race.mode) : { throttle: 0, brake: 0.3, steer: 0 });

    race.update(dt, inputs);

    // Countdown light blips.
    if (race.phase === PHASE.COUNTDOWN) {
      const lights = this.countdownLights(race.countdown);
      if (lights !== this.lastCountdownLights) {
        this.lastCountdownLights = lights;
        if (lights > 0) this.audio.blip(320, 0.16, 0.16);
      }
    } else if (this.lastCountdownLights !== 99) {
      this.lastCountdownLights = 99;
      this.audio.blip(880, 0.3, 0.2);
      this.hud?.addMessage('GO', 1.2, { big: true });
    }

    this.syncCarVisuals();
    this.updateCameras(dt, race.players);
    this.audio.update(dt, race.players, race.cars);
    this.hud?.update(dt);
    this.render(race.players);
  }

  updateReplay(dt) {
    const replay = this.replay;
    if (!replay) return;

    if (this.input.cameraPressed(0, 1) || this.input.consume('c')) {
      const view = this.rigs[0].cycleView();
      this.audio.blip(520, 0.06, 0.08);
    }
    if (this.input.consume('Escape') || this.input.consume('Enter')) {
      this.finishReplay();
      return;
    }

    const followed = replay.update(dt);
    if (replay.finished) { this.finishReplay(); return; }

    if (followed) {
      replay.applyPose();
      this.followOverride = followed;
      this.syncCarVisuals();
      this.updateCameras(dt, [followed]);
      this.audio.update(dt, [followed], this.race.cars);
    }
    this.hud?.update(dt);
    this.render(followed ? [followed] : []);
  }

  syncCarVisuals() {
    this.race.cars.forEach((car, i) => {
      const model = this.carVisuals[i];
      const v = car.vehicle;
      model.group.position.set(v.x, v.y, v.z);
      model.group.rotation.set(0, v.yaw, 0);
      // Lean the body a little into the corner and under braking - sells the load.
      model.body.rotation.z = -Math.max(-0.06, Math.min(0.06, v.v * 0.006));
      model.body.rotation.x = Math.max(-0.03, Math.min(0.03, -v.lastAx0 * 0.0016));
      // Not negated: a positive steer angle turns the car toward world +X, and
      // rotating the wheel hubs by a positive angle points them the same way.
      model.setSteer(v.steer);
      model.roll(v.wheelSpin);
      model.setWheelChange(car.wheelChange || 0);
    });
  }

  updateCameras(dt, followCars) {
    followCars.forEach((car, i) => {
      const rig = this.rigs[i];
      if (!rig || !car) return;
      const model = this.carVisuals[this.race.cars.indexOf(car)];
      rig.update(model.group, model.anchors, car.vehicle.speed, dt);
    });

  }

  /**
   * Aims the sun's shadow camera at one car.
   *
   * Called before EACH viewport is drawn, not once per frame. The shadow camera only
   * covers about 140 m, so pointing it at player 1 and leaving it there put
   * everything around player 2 outside the shadow map - and outside means shadowed,
   * so the whole of player 2's half of the screen went dark as soon as the two of
   * them were more than a corner apart.
   */
  aimSunAt(car) {
    if (!this.sun || !car) return;
    const v = car.vehicle;
    this.sun.position.set(v.x + 220, v.y + 380, v.z + 140);
    this.sun.target.position.set(v.x, v.y, v.z);
    this.sun.target.updateMatrixWorld();
  }

  countdownLights(countdown) {
    const thresholds = [4.0, 3.2, 2.4, 1.6, 0.8];
    return thresholds.filter((t) => countdown <= t).length;
  }

  /* ---------------------------- render ---------------------------- */

  render(followCars) {
    if (!this.scene) return;
    const vps = this.viewports || this.computeViewports(followCars.length || 1);
    const h = this.viewH;

    this.renderer.setScissorTest(vps.length > 1);
    followCars.forEach((car, i) => {
      const rig = this.rigs[i];
      const vp = vps[i];
      if (!rig || !vp) return;
      rig.setAspect(vp.w / vp.h);
      // Each player gets the shadow camera pointed at their own car, so both halves
      // of a split screen are lit correctly. three.js rebuilds the shadow map on
      // every render() call, so moving the light here is enough.
      this.aimSunAt(car);
      // WebGL's viewport origin is bottom-left; our rectangles are top-left.
      const y = h - (vp.y + vp.h);
      this.renderer.setViewport(vp.x, y, vp.w, vp.h);
      this.renderer.setScissor(vp.x, y, vp.w, vp.h);
      this.renderer.render(this.scene, rig.camera);
    });
    this.renderer.setScissorTest(false);

    this.drawOverlay(followCars, vps);
  }

  /**
   * The area the HUD may use inside a viewport.
   *
   * On a touchscreen the bottom strip belongs to the joystick and the buttons, so the
   * HUD is given a shorter box and everything it anchors to the bottom - the speedo,
   * the lap and position stack, the driver plate - moves up clear of them. The 3D view
   * still fills the whole screen; only the readouts move.
   */
  hudRect(vp) {
    if (!vp) return vp;
    if (this.device !== 'mobile' || !this.touch.active) return vp;
    // Taken from the real buttons, so the HUD follows them however the stylesheet
    // sizes them on this screen rather than guessing and overlapping.
    const band = this.touch.controlHeight() || vp.h * 0.30;
    return { x: vp.x, y: vp.y, w: vp.w, h: Math.max(120, vp.h - band) };
  }

  drawOverlay(followCars, vps) {
    const ctx = this.overlayCtx;
    const scale = this.overlayScale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    ctx.scale(scale, scale);

    if (!this.race || !this.hud) return;

    followCars.forEach((car, i) => {
      const vp = this.hudRect(vps[i]);
      if (!vp || !car) return;
      this.hud.draw(ctx, vp, {
        car,
        race: this.race,
        cameraView: this.rigs[i].view,
        isReplay: this.state === 'replay',
        label: this.race.mode > 1 && this.state !== 'replay' ? `P${car.playerIndex + 1}` : '',
      });
    });

    // Lines between the panes, worked out from the panes themselves so they cannot
    // disagree with the layout - one for a two-way split, two for three columns or
    // four quarters.
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    for (const line of dividers(vps, this.viewW, this.viewH, 2)) {
      ctx.fillRect(line.x, line.y, line.w, line.h);
    }

    if (this.race.phase === PHASE.COUNTDOWN) this.drawStartLights(ctx);
    if (this.state === 'replay') this.drawReplayOverlay(ctx);
  }

  /** Five red lights, then out - a standing start (spec section 5). */
  drawStartLights(ctx) {
    const w = this.viewW;
    const lit = this.countdownLights(this.race.countdown);
    const n = 5;
    const r = Math.max(14, Math.min(30, w / 46));
    const gap = r * 2.9;
    const totalW = gap * (n - 1);
    const cx = w / 2 - totalW / 2;
    const cy = Math.max(60, this.viewH * 0.13);

    ctx.save();
    ctx.fillStyle = 'rgba(8,10,14,0.72)';
    ctx.beginPath();
    ctx.roundRect(cx - r * 2.2, cy - r * 1.9, totalW + r * 4.4, r * 3.8, r * 0.6);
    ctx.fill();

    for (let i = 0; i < n; i++) {
      const x = cx + i * gap;
      ctx.beginPath();
      ctx.arc(x, cy, r, 0, 7);
      if (i < lit) {
        ctx.fillStyle = '#ff2b2b';
        ctx.shadowColor = '#ff2b2b';
        ctx.shadowBlur = r * 1.2;
      } else {
        ctx.fillStyle = 'rgba(60,20,20,0.9)';
        ctx.shadowBlur = 0;
      }
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  drawReplayOverlay(ctx) {
    const w = this.viewW, h = this.viewH;
    const replay = this.replay;
    if (!replay) return;
    const u = h / 1000;

    // Broadcast-style caption strip.
    const caption = replay.captionFor();
    if (caption) {
      const x = 30 * u, y = h - 190 * u;
      const boxW = 520 * u, boxH = 86 * u;
      ctx.fillStyle = 'rgba(8,10,14,0.78)';
      ctx.beginPath();
      ctx.roundRect(x, y, boxW, boxH, 8 * u);
      ctx.fill();
      ctx.fillStyle = caption.team.primary;
      ctx.fillRect(x, y, 7 * u, boxH);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${30 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(caption.title, x + 24 * u, y + 28 * u);

      ctx.font = `600 ${18 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      const sub = [driverName(caption.driver), caption.detail].filter(Boolean).join(' · ');
      ctx.fillText(sub, x + 24 * u, y + 60 * u);

      ctx.textAlign = 'right';
      ctx.font = `600 ${16 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillText(`race time ${formatTime(caption.raceTime)}`, x + boxW - 20 * u, y + 60 * u);
      if (caption.playerLabel) {
        ctx.fillStyle = '#ffd34d';
        ctx.fillText(caption.playerLabel, x + boxW - 20 * u, y + 26 * u);
      }
    }

    // REPLAY badge and progress through the minute.
    ctx.textAlign = 'left';
    ctx.font = `800 ${26 * u}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = '#ff4d4d';
    ctx.fillText('● REPLAY', 30 * u, h - 224 * u);

    const barW = w - 60 * u;
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(30 * u, h - 74 * u, barW, 6 * u);
    ctx.fillStyle = '#ffd34d';
    ctx.fillRect(30 * u, h - 74 * u, barW * Math.min(1, replay.elapsed / REPLAY_DURATION), 6 * u);

    ctx.font = `600 ${15 * u}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText('Shift or C to change camera · Enter to skip', 30 * u, h - 46 * u);

    // Closing card: finishing positions and total race time (spec section 10).
    if (replay.showingEndCard) this.drawReplayEndCard(ctx);
  }

  drawReplayEndCard(ctx) {
    const w = this.viewW, h = this.viewH;
    const u = h / 1000;
    const results = this.race.results();
    const boxW = Math.min(w * 0.62, 700 * u);
    const rows = Math.min(results.length, 14);
    const boxH = (120 + rows * 42) * u;
    const x = (w - boxW) / 2, y = (h - boxH) / 2;

    ctx.fillStyle = 'rgba(6,8,12,0.9)';
    ctx.beginPath();
    ctx.roundRect(x, y, boxW, boxH, 12 * u);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.font = `800 ${34 * u}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('FINAL POSITIONS', x + boxW / 2, y + 42 * u);

    ctx.font = `600 ${17 * u}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(`Total race time ${formatTime(results[0]?.totalTime)}`, x + boxW / 2, y + 74 * u);

    ctx.textAlign = 'left';
    for (let i = 0; i < rows; i++) {
      const r = results[i];
      const ry = y + (108 + i * 42) * u;
      ctx.fillStyle = r.car.isPlayer ? 'rgba(255,255,255,0.14)' : 'transparent';
      ctx.fillRect(x + 20 * u, ry - 16 * u, boxW - 40 * u, 34 * u);
      ctx.fillStyle = r.team.primary;
      ctx.fillRect(x + 20 * u, ry - 16 * u, 5 * u, 34 * u);

      ctx.font = `700 ${19 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(r.position).padStart(2), x + 40 * u, ry);
      ctx.fillText(driverName(r.driver), x + 82 * u, ry);
      ctx.font = `600 ${16 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText(teamName(r.team), x + 300 * u, ry);
      ctx.textAlign = 'right';
      ctx.fillText(i === 0 ? formatTime(r.totalTime)
        : `+${(r.totalTime - results[0].totalTime).toFixed(3)}`, x + boxW - 34 * u, ry);
      ctx.textAlign = 'left';
    }
  }
}

/* ============================== boot ============================== */

const game = new Game();
game.run();
window.__game = game; // handy for poking at from the console
