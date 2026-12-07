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
import { RaceState, PHASE, PHYSICS_DT, SESSIONS } from './race/raceState.js';
import * as Weekend from './ui/weekendScreens.js';
import * as CardScreens from './ui/driverCardScreens.js';
import { driverRating } from './driverCard.js';
import { ReplayManager, REPLAY_DURATION } from './replay/replayManager.js';
import { MovieManager, MOVIE_SKIP } from './replay/movieManager.js';
import { installMovieBar, showMovieBar, updateMovieBar } from './ui/movieBar.js';
import { Hud, formatTime } from './ui/hud.js';
import { GameAudio } from './audio/audio.js';
import { driverName, teamName } from './data/teams.js';
import * as Screens from './ui/screens.js';
import {
  installSettings, showGear, closeSettings, clearSettingsListeners,
} from './ui/settings.js';
import {
  installControls, showPauseButton, showHomeButton, showBackButton,
  setPauseButtonState,
} from './ui/nav.js';
import { abandonScreen, ensureElement } from './ui/dom.js';
import { InputManager } from './input.js';
import {
  computeViewports, isSideBySide, viewportSize, onViewportChange, dividers,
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.store = new ProfileStore();
    this.profiles = [];

    // The gear in the corner of every menu. It opens on whoever is playing, and tells
    // us when an account has been renamed or deleted so nothing here keeps pointing
    // at somebody who is no longer saved.
    installSettings(this.store, {
      currentProfileId: () => this.currentProfileId(),
      onChange: () => { this.profiles = this.profiles.filter((p) => this.store.get(p.id)); },
    });
    showGear(true);

    // Pause and home, in the same corner as the gear.
    this.paused = false;
    this.goingHome = false;
    installControls({
      onPause: () => this.togglePause(),
      onHome: () => this.goHome(),
      onBack: () => this.goBack(),
    });
    this.armHomeGate();
    this.armBackGate();

    // Movie mode's transport bar. Built once; shown only while the film is up.
    installMovieBar({
      onPlayPause: () => this.movie?.togglePause(),
      onSlower: () => this.movie?.slower(),
      onFaster: () => this.movie?.faster(),
      onSkipBack: () => this.movie?.skip(-MOVIE_SKIP),
      onSkipOn: () => this.movie?.skip(MOVIE_SKIP),
      onSeek: (f) => this.movie?.seekFraction(f),
      onCamera: () => this.rigs[0]?.cycleView(),
      onFollow: () => this.movie?.followNext(),
      onExit: () => this.finishMovie(),
    });

    // Set while a season is being raced; null for a one-off race.
    this.championship = null;
    this.seasonAction = null;
    this.input = new InputManager(window);
    this.audio = new GameAudio();
    this.input.onFirstInput = () => this.audio.start();
    window.addEventListener('pointerdown', () => this.audio.start(), { once: true });

    // 'desktop' or 'mobile', chosen on the first screen.
    this.device = null;
    this.touch = new TouchControls(document.body);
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
      // P pauses as well as the button. It is free in every player's key map, even
      // with four people on one keyboard, so it never steals somebody's control.
      if (e.key === 'p' || e.key === 'P') this.togglePause();
      // Practice and qualifying: F ends the session early, X starts it again.
      if (this.race?.session && this.state === 'racing' && !this.paused) {
        // With three or four on one keyboard F is player 3's steering: the button only.
        if ((e.key === 'f' || e.key === 'F') && this.race.mode < 3) this.finishSessionEarly();
        if (e.key === 'x' || e.key === 'X') this.restartSession();
      }
    });

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  resize() {
    const { w, h } = viewportSize();
    this.viewW = w; this.viewH = h;
    this.renderer.setSize(w, h, false);
    // Pin BOTH canvases to the genuinely visible area. Left to the stylesheet they
    // stretch to the layout viewport, which can be taller than what is on screen -
    // and in a stacked split screen every lost pixel comes off player 2's half.
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.overlay.width = Math.floor(w * Math.min(window.devicePixelRatio, 2));
    this.overlay.height = Math.floor(h * Math.min(window.devicePixelRatio, 2));
    this.overlay.style.width = w + 'px';
    this.overlay.style.height = h + 'px';
    this.overlayScale = this.overlay.width / w;
    this.viewports = null;
  }

  /** Viewport rectangles in CSS pixels, top-left origin (spec section 5). */
  computeViewports(count) {
    const { w, h } = viewportSize();
    return computeViewports(count, w, h);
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

  /**
   * Whose account the settings should open on: player 1 if a race is being set up,
   * otherwise whoever played last, and failing that the only name saved.
   */
  currentProfileId() {
    return this.profiles[0]?.id
      || this.store.lastUsed(0)?.id
      || this.store.list()[0]?.id
      || null;
  }

  /* ------------------------- pause and home ------------------------ */

  /**
   * Freezes the race where it stands.
   *
   * Only while there is a race actually running: pausing the results table or the
   * menus would freeze nothing and leave somebody looking at a stopped button.
   */
  togglePause() {
    if (this.state !== 'racing' || !this.race) {
      if (this.paused) this.setPaused(false);
      return;
    }
    this.setPaused(!this.paused);
  }

  setPaused(paused) {
    this.paused = paused;
    setPauseButtonState(paused);
    // The engines are the giveaway: a frozen picture with the field still howling
    // behind it does not read as paused at all.
    if (paused) this.audio.silenceEngines();
  }

  /**
   * One page back, to whatever was in front of this one.
   *
   * Refused during a race, a replay or the film: there is no previous PAGE from any
   * of those - you are not in the menus at all - and the way out of a race is the
   * home button, which says what it does. The button is hidden then anyway; this is
   * the guard behind it, for the keyboard and for anything that gets the state wrong.
   *
   * Implemented as the same signal Escape sends, so there is exactly one way back
   * through the flow rather than two that could disagree.
   */
  goBack() {
    if (this.state !== 'menu') return;
    closeSettings();
    abandonScreen();
    this.rejectScreen?.(new Error('cancelled'));
  }

  /**
   * Walks out of whatever is happening and goes back to the very first screen.
   *
   * Whatever was on screen is abandoned where it stands - the promise the game is
   * waiting on never settles, and instead the home gate below rejects, which unwinds
   * the whole run() flow in one go. The one thing that must not be left behind is a
   * listener: an abandoned screen still holding the keyboard would steal the arrow
   * keys from every screen after it.
   */
  goHome() {
    if (this.goingHome) return;
    this.goingHome = true;

    closeSettings();
    clearSettingsListeners();
    abandonScreen();

    this.setPaused(false);
    this.teardownRace();
    this.championship = null;
    this.seasonAction = null;
    this.profiles = [];
    Screens.hideUI();

    this.rejectHome?.(new Error('home'));
  }

  /**
   * Arms the signal the home button fires.
   *
   * Re-armed every time it goes off, because a rejected promise stays rejected and
   * the next screen would give up the instant it was raced against it.
   */
  armHomeGate() {
    this.homeGate = new Promise((_, reject) => { this.rejectHome = reject; });
    // Nothing awaits this on its own, and an unhandled rejection would be noise.
    this.homeGate.catch(() => {});
  }

  /**
   * The same idea for the back button, re-armed for every page.
   *
   * Separate from the home gate because they mean different things - one page back
   * against all the way out - and because this one fires far more often, so it must
   * not carry a rejection over from the page before.
   */
  armBackGate() {
    this.backGate = new Promise((_, reject) => { this.rejectScreen = reject; });
    this.backGate.catch(() => {});
  }

  /**
   * Waits for something, but gives up the moment somebody presses home.
   *
   * Everything the game waits on goes through here - screens, the flag, the replay -
   * because the home button has to work during all of them, not just the menus.
   */
  untilHome(promise) {
    return Promise.race([promise, this.homeGate, this.backGate]);
  }

  /** What to highlight on the device screen: what was chosen last, or a guess. */
  suggestedDevice() {
    try {
      const saved = localStorage.getItem('apex-grand-prix.device');
      if (saved === 'mobile' || saved === 'desktop') return saved;
    } catch { /* no storage, fall through to the guess */ }
    return TouchControls.likelyTouch() ? 'mobile' : 'desktop';
  }

  /**
   * The menu flow, as an ordered list of pages.
   *
   * Written as a list rather than as a run of `await`s so that BACK can mean what it
   * says: one page back. A straight sequence of awaits can only ever be abandoned and
   * restarted from the top, which is what Escape used to do - press it on the circuit
   * list and you were returned to the title screen, several pages further back than
   * you asked for.
   *
   * The list is rebuilt on every step, because its shape depends on answers given
   * part-way down it: two players means two "who is driving" pages and two driver
   * pages, and a championship ends on a different page to a single race. Each page
   * has a name, and the cursor moves by name rather than by number, so the list
   * changing under it never lands the player on the wrong page.
   *
   * @returns the pages, in order, for the answers given so far
   */
  flowPages(ctx) {
    const pages = [
      {
        name: 'device',
        run: async () => {
          this.setDevice(await Screens.showDeviceSelect(this.suggestedDevice()));
        },
      },
      {
        name: 'title',
        run: async () => {
          const chosen = await Screens.showTitle(this.device);
          // Three of the cards are not a step forward at all: one goes back to the
          // device screen, and the others open the rankings or the awards and come
          // back here.
          if (chosen === 'device') { this.device = null; return 'back'; }
          if (chosen === 'awards') {
            await Screens.showAwards(this.store);
            return 'stay';
          }
          if (chosen === 'rankings') {
            await Screens.showRankings(this.store);
            return 'stay';
          }
          if (chosen === 'mycard') {
            await CardScreens.runDriverCard(this.store);
            return 'stay';
          }
          // Championship mode is one driver chasing the world title, weekend by weekend.
          ctx.weekend = chosen === 'championship';
          ctx.mode = ctx.weekend ? 1 : chosen;
          if (ctx.weekend) ctx.event = null;
          return undefined;
        },
      },
    ];

    for (let i = 0; i < (ctx.mode || 0); i++) {
      pages.push({
        name: `profile-${i}`,
        run: async () => {
          const claimed = ctx.profiles.slice(0, i).map((p) => p.id);
          ctx.profiles[i] = await Screens.showProfileSelect(this.store, i, ctx.mode, claimed);
          ctx.profiles.length = i + 1;
          this.profiles = ctx.profiles;
          // A prize is offered as soon as its owner is known, so going back from it
          // returns to the name it belongs to rather than to somebody else's.
          await this.offerPrize(ctx.profiles[i]);
        },
      });
    }

    if (ctx.mode && ctx.weekend) {
      /* Championship mode: pick the team and driver first, then the season. */
      pages.push({
        name: 'driver-0',
        run: async () => {
          const profile = this.store.get(ctx.profiles[0].id) || ctx.profiles[0];
          ctx.players[0] = await Screens.showDriverSelect(0, [], 1, profile);
          ctx.players.length = 1;
        },
      });
      pages.push({
        name: 'weekend-setup',
        run: async () => {
          const saved = Championship.from(this.store.weekendChampionship());
          const profile = this.store.get(ctx.profiles[0].id) || ctx.profiles[0];
          const choice = await Weekend.showWeekendSetup(saved, profile);
          ctx.champ = choice.resume ? saved : new Championship({
            laps: choice.laps,
            eventTime: choice.eventTime,
            practiceMinutes: choice.practiceMinutes,
            weekend: true,
          });
        },
      });
      pages.push({
        name: 'weekend-run',
        run: async () => {
          this.rememberChoices(ctx.profiles, ctx.players, ctx.champ.laps, ctx.champ.eventTime);
          this.claimCustomDrivers(ctx.profiles, ctx.players, 'championship', ctx.champ);
          this.store.saveWeekendChampionship(ctx.champ.toJSON());
          await this.runWeekendChampionship(ctx.players, ctx.champ);
        },
      });
      return pages;
    }

    if (ctx.mode) {
      pages.push({
        name: 'event',
        run: async () => {
          ctx.saved = Championship.from(this.store.championship());
          ctx.event = await Screens.showEventSelect(ctx.saved);
        },
      });
    }

    if (ctx.event) {
      for (let i = 0; i < ctx.mode; i++) {
        pages.push({
          name: `driver-${i}`,
          run: async () => {
            const taken = ctx.players.slice(0, i).map((p) => p.driverId);
            const profile = this.store.get(ctx.profiles[i].id) || ctx.profiles[i];
            ctx.players[i] = await Screens.showDriverSelect(i, taken, ctx.mode, profile);
            ctx.players.length = i + 1;
          },
        });
      }

      pages.push(ctx.event === 'single'
        ? {
          name: 'track',
          run: async () => {
            const { trackId, laps, eventTime, qualifying } = await Screens.showTrackSelect(ctx.profiles);
            ctx.trackId = trackId;
            ctx.laps = laps;
            ctx.eventTime = eventTime;
            ctx.qualifying = !!qualifying;
          },
        }
        : {
          name: 'season',
          run: async () => {
            // Carrying on with a saved season needs no setting up.
            ctx.champ = ctx.saved;
            if (ctx.event === 'season') {
              const { laps, eventTime } = await Screens.showSeasonSetup(ctx.profiles);
              ctx.champ = new Championship({ laps, eventTime });
            }
          },
        });

      pages.push({
        name: 'race',
        run: async () => {
          if (ctx.event === 'single') {
            this.rememberChoices(ctx.profiles, ctx.players, ctx.laps, ctx.eventTime);
            this.claimCustomDrivers(ctx.profiles, ctx.players, 'single');
            this.eventTime = ctx.eventTime || 'day';
            if (ctx.qualifying) {
              await this.runQualifyingAndRace(ctx.mode, ctx.players, ctx.trackId, ctx.laps);
              return;
            }
            await this.startRace(ctx.mode, ctx.players, ctx.trackId, ctx.laps);
            return;
          }
          this.rememberChoices(ctx.profiles, ctx.players, ctx.champ.laps, ctx.champ.eventTime);
          // A prize driver taken into a season stays for the whole season, so it is
          // recorded with the season - a table loaded back later still knows them.
          this.claimCustomDrivers(ctx.profiles, ctx.players, 'championship', ctx.champ);
          this.store.saveChampionship(ctx.champ.toJSON());
          await this.runChampionship(ctx.mode, ctx.players, ctx.champ);
        },
      });
    }

    return pages;
  }

  async run() {
    for (;;) {
      /* A fresh set of answers each time round the outer loop: reaching the flag, or
       * pressing home, starts the whole flow again. Going BACK does not - it stays in
       * here, keeping every answer already given, which is the point of it. */
      const ctx = { mode: 0, profiles: [], players: [], event: null };
      let at = this.device ? 'title' : 'device';

      while (at) {
        const pages = this.flowPages(ctx);
        const index = pages.findIndex((page) => page.name === at);
        if (index < 0) break;                     // the flow no longer has this page

        // Back is offered wherever there is a page behind this one, and never on the
        // first: a button that does nothing is worse than no button.
        showHomeButton(at !== 'device');
        showBackButton(index > 0);
        this.armBackGate();

        let outcome;
        try {
          outcome = await this.untilHome(pages[index].run());
        } catch (err) {
          // The home button, from anywhere: forget the device too, so the next thing
          // shown is the screen it promises to take you to.
          if (err && err.message === 'home') {
            this.goingHome = false;
            this.armHomeGate();
            this.device = null;
            at = null;
            break;
          }
          /* Back, from the button or from Escape - both mean one page back now. On
           * the first page there is nothing behind it but the device screen. */
          if (err && err.message === 'cancelled') {
            if (index > 0) { at = pages[index - 1].name; continue; }
            this.device = null;
            at = null;
            break;
          }
          console.error(err);
          Screens.showError(err?.message || String(err));
          return;
        }

        if (outcome === 'stay') continue;

        // Worked out from the list as it stands AFTER the page ran, because the
        // answer just given may have changed the shape of what follows.
        const after = this.flowPages(ctx);
        const now = after.findIndex((page) => page.name === at);
        const next = after[now + (outcome === 'back' ? -1 : 1)];
        at = next ? next.name : null;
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
    const choice = await this.untilHome(Screens.showPrizeScreen(current));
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
  rememberChoices(profiles, players, laps, eventTime) {
    profiles.forEach((profile, i) => {
      this.store.rememberSettings(profile.id, {
        steering: players[i].steering,
        driverId: players[i].driverId,
        laps,
        // Saved as the race starts, so next time they are already set the same way.
        penalties: players[i].penalties,
        eventTime,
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
    this.eventTime = champ.eventTime || 'day';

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

  /** Writes a season to wherever its kind is kept. */
  saveSeason(champ) {
    if (champ.weekend) this.store.saveWeekendChampionship(champ.toJSON());
    else this.store.saveChampionship(champ.toJSON());
  }

  /* ----------------------- championship weekends ------------------ */

  /**
   * Championship mode: every round of the calendar as a full weekend - four practice
   * sessions, qualifying, and the race from the grid qualifying set - with points
   * after each race and the next weekend straight after.
   *
   * The season is saved after every race, so stopping between (or during) weekends
   * loses nothing but the weekend in progress.
   */
  async runWeekendChampionship(players, champ) {
    this.championship = champ;
    this.eventTime = champ.eventTime || 'day';

    while (!champ.complete) {
      const outcome = await this.runWeekend(players, champ);
      if (outcome === 'quit') break;
    }

    this.championship = null;
    if (champ.complete) this.store.clearWeekendChampionship();
  }

  /** How long qualifying runs: long enough for an out lap and two flying laps. */
  qualifyingSeconds(track) {
    return Math.round(Math.max(150, track.estimatedLapTime() * 2.8));
  }

  /**
   * A single race with qualifying first. Qualifying is its own session on the same
   * circuit - its own timing, its own results - and the only thing it hands the race
   * is the order of the grid. @returns 'raced' | 'quit'
   */
  async runQualifyingAndRace(mode, players, trackId, laps) {
    const def = findTrack(trackId);
    let rows = null;
    for (;;) {
      Screens.showLoading(`Qualifying · ${def.name} — building the circuit…`);
      await new Promise((r) => setTimeout(r, 30));
      const track = new Track(def);
      const session = { ...SESSIONS.find((s) => s.kind === 'qualifying'),
        duration: this.qualifyingSeconds(track) };
      const result = await this.runSession(players, trackId, laps, session, mode);
      if (result.restart) continue;
      const choice = await this.untilHome(Weekend.showSessionResults(result.rows,
        this.lastSessionTrack, session, null, { nextLabel: 'the starting grid', players: mode }));
      if (choice === 'restart') continue;
      if (choice === 'quit') return 'quit';
      rows = result.rows;
      break;
    }
    if (await this.untilHome(Weekend.showStartingGrid(rows, this.lastSessionTrack, null,
      { laps })) === 'quit') return 'quit';

    Screens.showLoading(`${def.name} — to the grid…`);
    await new Promise((r) => setTimeout(r, 30));
    await this.startRace(mode, players, trackId, laps, {
      gridOrder: rows.map((r) => r.driver.id),
    });
    return 'raced';
  }

  /** One weekend. @returns 'next' | 'quit' */
  async runWeekend(players, champ) {
    const trackId = champ.nextTrackId;
    const def = findTrack(trackId);

    if (await this.untilHome(Weekend.showWeekendSchedule(champ, 0)) === 'quit') return 'quit';

    let qualifying = null;
    for (let i = 0; i < SESSIONS.length; i++) {
      const base = SESSIONS[i];
      for (;;) {
        Screens.showLoading(`${base.name} · ${def.name} — building the circuit…`);
        await new Promise((r) => setTimeout(r, 30));
        const track = new Track(def);
        const session = {
          ...base,
          duration: base.kind === 'practice'
            ? champ.practiceMinutes * 60 : this.qualifyingSeconds(track),
        };
        const { rows, restart } = await this.runSession(players, trackId, champ.laps, session);
        if (restart) continue;

        const nextLabel = i + 1 < SESSIONS.length ? SESSIONS[i + 1].name : 'the starting grid';
        const choice = await this.untilHome(
          Weekend.showSessionResults(rows, this.lastSessionTrack, session, champ, { nextLabel }));
        if (choice === 'restart') continue;
        if (choice === 'quit') return 'quit';
        if (session.kind === 'qualifying') qualifying = rows;
        break;
      }
    }

    // The race preparation screen: the grid, exactly as qualifying set it.
    if (await this.untilHome(
      Weekend.showStartingGrid(qualifying, this.lastSessionTrack, champ)) === 'quit') return 'quit';

    Screens.showLoading(`Round ${champ.round} of ${champ.total} — to the grid…`);
    await new Promise((r) => setTimeout(r, 30));
    this.seasonAction = null;
    await this.startRace(1, players, trackId, champ.laps, {
      gridOrder: qualifying.map((r) => r.driver.id),
    });
    return this.seasonAction === 'quit' ? 'quit' : 'next';
  }

  /**
   * Runs one practice or qualifying session, with the player driving.
   * @returns { rows, restart } - the timing sheet, or a request to start again
   */
  async runSession(players, trackId, laps, session, mode = 1) {
    this.setupRace(mode, players, trackId, laps, { session });
    this.lastSessionTrack = this.track;
    this.showSessionBar(true);
    const outcome = await this.untilHome(
      new Promise((resolve) => { this.onSessionComplete = resolve; }));
    this.fastForwarding = false;
    const rows = outcome.restart ? null : this.race.sessionResults();
    this.teardownRace();
    return { rows, restart: !!outcome.restart };
  }

  /**
   * The player has done enough: their car comes in, and the rest of the session is
   * run without drawing it, so every other driver still gets the whole session to
   * set their times. The times are real - the field keeps driving to the clock.
   */
  async finishSessionEarly() {
    const race = this.race;
    if (!race?.session || this.fastForwarding || race.phase === PHASE.FINISHED) return;
    this.fastForwarding = true;
    this.setPaused(false);
    race.parkPlayers();
    this.state = 'fastforward';
    this.showSessionBar(false);
    showPauseButton(false);
    this.touch.hide();
    this.audio.silenceEngines();
    const idle = race.players.map(() => ({ throttle: 0, brake: 1, steer: 0 }));
    const step = () => {
      if (this.race !== race) return;               // left in the meantime
      const t0 = performance.now();
      while (race.phase !== PHASE.FINISHED && performance.now() - t0 < 40) {
        for (let k = 0; k < 24 && race.phase !== PHASE.FINISHED; k++) race.step(PHYSICS_DT, idle);
      }
      const left = Math.max(0, Math.ceil(race.sessionTimeLeft));
      Screens.showLoading(race.flagOut
        ? 'Chequered flag - the last laps are being completed…'
        : `The rest of the field is still running · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`);
      if (race.phase !== PHASE.FINISHED) setTimeout(step, 0);
    };
    step();
  }

  /** Starts the session again from nothing; no times from this run are kept. */
  restartSession() {
    if (!this.race?.session || this.fastForwarding) return;
    this.onSessionComplete?.({ restart: true });
    this.onSessionComplete = null;
  }

  /** The on-screen Finish / Restart buttons for practice and qualifying. */
  showSessionBar(visible) {
    if (!this.sessionBar) {
      const bar = ensureElement('session-bar', 'div', 'session-bar hidden');
      const finish = document.createElement('button');
      finish.className = 'session-button';
      finish.textContent = 'End session (F)';
      this.sessionFinishButton = finish;
      finish.addEventListener('click', () => this.finishSessionEarly());
      const restart = document.createElement('button');
      restart.className = 'session-button';
      restart.textContent = 'Restart (X)';
      restart.addEventListener('click', () => this.restartSession());
      for (const b of [finish, restart]) {
        b.addEventListener('keydown', (e) => e.preventDefault());
        bar.appendChild(b);
      }
      this.sessionBar = bar;
    }
    this.sessionFinishButton.textContent = (this.race?.mode || 1) < 3 ? 'End session (F)' : 'End session';
    this.sessionBar.classList.toggle('hidden', !visible);
  }

  /* --------------------------- race setup ------------------------- */

  async startRace(mode, players, trackId, laps, extra = {}) {
    this.setupRace(mode, players, trackId, laps, extra);
    // Wait until the race is over and the player has chosen what to do next.
    await this.raceLifecycle(mode, players, trackId, laps, extra);
  }

  /**
   * Builds the circuit, the cars and the cameras, and starts the clock.
   *
   * @param extra.gridOrder  driver ids, pole first: the grid qualifying set
   * @param extra.session    a practice or qualifying session instead of a race
   */
  setupRace(mode, players, trackId, laps, extra = {}) {
    this.teardownRace();

    const track = new Track(findTrack(trackId));
    this.track = track;

    // Day, evening or night (data/eventTimes.js): lights the sky, the circuit and the
    // cars alike.
    const timeOfDay = this.eventTime || 'day';
    this.scene = new THREE.Scene();
    const env = buildEnvironment(track, this.scene, this.renderer, timeOfDay);
    this.sun = env.sun;
    buildTrackMeshes(track, this.scene, { timeOfDay });

    this.race = new RaceState(track, {
      mode,
      laps,
      players,
      session: extra.session || null,
      gridOrder: extra.gridOrder || null,
      onEvent: (e) => this.onRaceEvent(e),
    });

    // Car models.
    this.carVisuals = this.race.cars.map((car) => {
      const model = buildCar(car.team, car.driver, { timeOfDay });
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
    if (extra.session) {
      this.hud.addMessage(`${extra.session.name} · ${track.name}`, 4.5);
    } else if (this.championship) {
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
    // Nothing behind the gear belongs in the middle of a race. Pause does.
    showGear(false);
    showBackButton(false);
    this.setPaused(false);
    showPauseButton(true);
    if (this.device === 'mobile') this.touch.show();
    this.clock.getDelta(); // discard the loading pause
  }

  async raceLifecycle(mode, players, trackId, laps, extra = {}) {
    // Wait for the race to finish - or for somebody to press home and walk out of it.
    await this.untilHome(new Promise((resolve) => { this.onRaceComplete = resolve; }));

    // The flag is out: there is nothing left to freeze.
    this.setPaused(false);
    showPauseButton(false);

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
      this.saveSeason(champ);
    }

    // A beat between the flag and the table of numbers: how did it go, and confetti
    // if it went well. Skipped for a practice lap, which has nobody to finish ahead of.
    if (!this.race.practice) await this.celebrateRace(playerReports);

    showGear(true);

    for (;;) {
      const canReplay = this.race.events.some((e) => e.playerIndex >= 0);
      // The film needs something recorded to play; two snapshots is a race.
      const canWatchMovie = (this.race.snapshots?.length || 0) > 1;
      const action = await this.untilHome(Screens.showResults(this.race, this.track,
        { canReplay, canWatchMovie, playerReports, championship: champ }));

      if (action === 'replay') {
        Screens.hideUI();
        showGear(false);
        await this.untilHome(this.playReplay());
        showGear(true);
        continue;                                   // back to the results screen
      }

      if (action === 'movie') {
        Screens.hideUI();
        showGear(false);
        await this.untilHome(this.playMovie());
        showGear(true);
        continue;                                   // back to the results screen
      }

      if (champ) {
        // The title is settled before the table appears, so the celebration lands
        // between the two - just as it does after a single race.
        if (champ.complete) await this.celebrateSeason(champ, players);

        const next = await this.untilHome(Screens.showStandings(champ, {
          justRaced: trackId,
          playerDriverIds: players.map((p) => p.driverId),
          autoAdvance: this.weekendAutoAdvance,
        }));
        this.seasonAction = next === 'next' ? 'next' : 'quit';
        this.teardownRace();
        return;
      }

      // A prize driver is good for one race, and that race has just been run.
      this.retireCustomDrivers('single');

      if (action === 'again') {
        Screens.showLoading('Back to the grid…');
        await new Promise((r) => setTimeout(r, 30));
        // Racing again keeps the grid qualifying set: the times still stand.
        await this.startRace(mode, players, trackId, laps,
          extra.gridOrder ? { gridOrder: extra.gridOrder } : {});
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
    const record = reports.find((r) => r.achievement);
    let subtitle = podium
      ? `${ordinalOf(best.position)} place · +${earned} prize points`
        + `${this.prizeProgress(reports)}`
      : 'Every race counts. The podium is closer than you think.';
    /* A lap record outranks the finishing position in the message. Coming fourth and
     * taking the record off the whole computer is a good afternoon, and being told
     * "the podium is closer than you think" instead would be daft. */
    if (record) {
      subtitle = `★ TRACK RECORD at ${this.track.name} · `
        + `${formatTime(record.achievement.time)} · ${record.profile.name}`;
    }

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

    if (champ.weekend) {
      // Championship mode is a drivers' title: did the player's driver take it?
      this.retireCustomDrivers('championship', champ.id);
      const top = champ.championDriver();
      const mine = players.some((p) => p.driverId === top.driver.id);
      await Screens.showCelebration(mine ? 'champion' : 'try', {
        subtitle: mine
          ? `World Drivers' Champion with ${teamName(top.team)}!`
          : `${driverName(top.driver)} (${teamName(top.team)}) is World Drivers' Champion.`
            + ' Next season is yours.',
      });
      return;
    }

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
      // An ordinary season is a team's title; Championship mode is a driver's.
      const mine = champ.weekend
        ? driver.driver.id === players[i]?.driverId
        : team.drivers.some((d) => d.driver.id === players[i]?.driverId);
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
      // The driver card's rating, before and after: it is worked out from the career
      // record this race is about to be added to.
      const ratingBefore = driverRating(this.store.get(profile.id)).rating;
      const outcome = this.store.recordRace(profile.id, {
        trackId,
        // How long the race was, which is what a podium in it is worth.
        laps: this.race.laps,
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
        // The track record, if this lap took it off whoever held it.
        achievement: outcome.achievement,
        ratingBefore,
        rating: driverRating(this.store.get(profile.id)).rating,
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

  /* ----------------------------- movie ---------------------------- */

  /**
   * The whole race, start to finish, under the player's control.
   *
   * Shares the replay's machinery - one camera rig, one viewport, the recorded
   * snapshots - but none of its editing. Every camera view is available, and the
   * player owns the clock.
   */
  playMovie() {
    return new Promise((resolve) => {
      this.movie = new MovieManager(this.race);
      this.movieResolve = resolve;
      this.state = 'movie';

      // One view for the film, whoever was racing: a split screen would be showing
      // the same recording twice.
      for (const rig of this.rigs) { rig.setView('chase'); rig.initialised = false; }
      this.viewports = this.computeViewports(1);
      this.rigs[0].setAspect(this.viewports[0].w / this.viewports[0].h);

      showMovieBar(true);
      updateMovieBar(this.movie.caption(), this.movie.followable.length > 1);
      this.clock.getDelta();
    });
  }

  finishMovie() {
    if (this.state !== 'movie') return;
    this.state = 'postrace';
    this.movie?.restoreFinalState();
    this.movie = null;
    showMovieBar(false);
    this.audio.silenceEngines();
    this.viewports = this.computeViewports(this.race.mode);
    this.rigs.forEach((rig, i) => {
      rig.setAspect(this.viewports[i].w / this.viewports[i].h);
      rig.initialised = false;
    });
    this.movieResolve?.();
    this.movieResolve = null;
  }

  /**
   * One frame of the film.
   *
   * The keys are the ones a video player has: space stops and starts it, left and
   * right wind it, and the camera keys work exactly as they do in a race, because a
   * camera that behaved differently here would be a different camera.
   */
  updateMovie(dt) {
    const movie = this.movie;
    if (!movie) return;

    if (this.input.consume('Escape')) { this.finishMovie(); return; }
    if (this.input.consume(' ', 'p')) movie.togglePause();
    if (this.input.consume('ArrowRight')) movie.faster();
    if (this.input.consume('ArrowLeft')) movie.slower();
    if (this.input.consume('ArrowUp')) movie.skip(MOVIE_SKIP);
    if (this.input.consume('ArrowDown')) movie.skip(-MOVIE_SKIP);
    if (this.input.consume('f')) movie.followNext();
    if (this.input.cameraPressed(0, 1) || this.input.consume('c')) {
      this.rigs[0].cycleView();
      this.audio.blip(520, 0.06, 0.08);
    }
    if (this.input.classicPressed(0, 1)) this.rigs[0].cycleClassicView();

    const followed = movie.update(dt);
    movie.applyPose(dt);
    this.syncCarVisuals();

    if (followed) {
      this.updateCameras(dt, [followed]);
      /* Engine sound only while the film is running at something like life speed.
       * At eight times over it is a shriek, and backwards it is nonsense. */
      if (movie.rate > 0 && movie.rate <= 2) {
        this.audio.update(dt, [followed], this.race.cars);
      } else {
        this.audio.silenceEngines();
      }
    }

    this.hud?.update(dt);
    updateMovieBar(movie.caption(), movie.followable.length > 1);
    this.render(followed ? [followed] : []);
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
    this.fastForwarding = false;
    if (this.carVisuals) for (const v of this.carVisuals) v.dispose?.();
    this.carVisuals = [];
    this.rigs = [];
    this.race = null;
    this.replay = null;
    this.scene = null;
    this.state = 'menu';
    this.audio.silenceEngines();
    this.touch.hide();
    showGear(true);
    showPauseButton(false);
    this.showSessionBar(false);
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
      case 'pitApproach':
        if (e.car.isPlayer) {
          this.hud?.addMessage('Pitting - slowing for the pit entry', 3, { tone: 'warn' });
        }
        break;
      case 'pitEntered':
        if (e.car.isPlayer) {
          this.hud?.addMessage('Pit lane - steer, the limiter has the speed', 3, { tone: 'warn' });
        }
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
      case 'penaltyWarning':
        if (e.car.isPlayer) {
          this.hud?.addMessage(
            `Track limits warning ${e.strikes} of ${e.of - 1}`
              + (e.strikes === e.of - 1 ? ' - next one is a penalty' : ''),
            3.2, { tone: 'warn' });
        }
        break;
      case 'penalty':
        if (e.car.isPlayer) {
          this.hud?.addMessage(`${e.seconds}s penalty: ${e.reason}`, 4.5, { tone: 'bad' });
          this.audio.blip(330, 0.22, 0.18);
        }
        break;
      case 'recovered':
        if (e.car.isPlayer) {
          this.hud?.addMessage('Marshals returned you to the track', 3, { tone: 'warn' });
          this.rigs[e.car.playerIndex]?.addShake(0.2);
        }
        break;
      case 'temperatureStage': {
        // Only worth a word to the driver when it is getting worse.
        if (!e.car.isPlayer) break;
        const order = ['normal', 'warm', 'hot', 'overheating', 'critical'];
        if (order.indexOf(e.stage) <= order.indexOf(e.from) || order.indexOf(e.stage) < 2) break;
        const words = {
          hot: ['Engine running hot - losing a little power', 'warn'],
          overheating: ['Engine overheating - lift off to cool it', 'bad'],
          critical: ['ENGINE CRITICAL - ease off until it cools', 'bad'],
        }[e.stage];
        this.hud?.addMessage(words[0], 3.2, { tone: words[1] });
        if (e.stage === 'critical') this.audio.blip(300, 0.25, 0.2);
        break;
      }
      case 'lapInvalidated':
        if (e.car.isPlayer) {
          this.hud?.addMessage('Track limits - this lap will be deleted', 3, { tone: 'bad' });
          this.audio.blip(260, 0.18, 0.14);
        }
        break;
      case 'lapDeleted':
        if (e.car.isPlayer) this.hud?.addMessage(`Lap deleted - ${formatTime(e.lapTime)} not counted`, 3, { tone: 'bad' });
        break;
      case 'sessionFlag':
        this.hud?.addMessage('Chequered flag - finish this lap', 4, { big: true });
        this.audio.blip(660, 0.3, 0.18);
        break;
      case 'sessionFinished':
        this.state = 'postrace';
        this.audio.cheer(0.8);
        setTimeout(() => {
          this.audio.silenceEngines();
          this.onSessionComplete?.({ restart: false });
          this.onSessionComplete = null;
        }, this.fastForwarding ? 0 : 700);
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
    else if (this.state === 'movie') this.updateMovie(dt);

    this.input.endFrame();

    // Rolling frame-rate readout for the debug corner.
    this.fpsSamples.push(dt);
    if (this.fpsSamples.length > 40) this.fpsSamples.shift();
  }

  updateRacing(dt) {
    const race = this.race;
    if (!race) return;

    /* Paused: nothing moves and nothing is read from the keyboard, but the picture is
     * still drawn every frame. Simply stopping would leave whatever the graphics card
     * happened to have in its buffer on screen, which is not reliably the last frame
     * of the race - and a black screen is a crash, not a pause. */
    if (this.paused) {
      this.syncCarVisuals();
      this.render(race.players);
      return;
    }

    /* Camera switches (edge-triggered, per player). Two keys each: the ordinary one
     * steps through every view, and the classic switch flicks between the cockpit
     * and the mirror. Each player has their own rig, so both work independently of
     * whoever else is on the keyboard. */
    race.players.forEach((car, i) => {
      let view = null;
      if (this.input.cameraPressed(i, race.mode)) view = this.rigs[i].cycleView();
      else if (this.input.classicPressed(i, race.mode)) view = this.rigs[i].cycleClassicView();
      if (!view) return;
      this.audio.blip(520, 0.06, 0.08);
      this.hud?.addMessage(`${race.mode > 1 ? `P${i + 1}: ` : ''}${VIEW_LABELS[view]}`, 1.2);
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
    // Where the light sits depends on the event time: overhead by day, low at
    // sunset, straight down from the floodlights at night.
    const [ox, oy, oz] = this.sun.userData.offset || [220, 380, 140];
    this.sun.position.set(v.x + ox, v.y + oy, v.z + oz);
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
    // Movie mode's transport bar owns the bottom of the screen, so the readouts sit
    // above it rather than underneath the buttons.
    if (this.state === 'movie') {
      return { x: vp.x, y: vp.y, w: vp.w, h: Math.max(120, vp.h - 130) };
    }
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
        isReplay: this.state === 'replay' || this.state === 'movie',
        label: this.race.mode > 1 && this.state === 'racing' ? `P${car.playerIndex + 1}` : '',
      });
    });

    // Lines between the panes, worked out from the panes themselves so they cannot
    // disagree with the layout - one for a two-way split, two for three columns or
    // four quarters.
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    for (const line of dividers(vps, this.viewW, this.viewH, 2)) {
      ctx.fillRect(line.x, line.y, line.w, line.h);
    }

    if (this.race.phase === PHASE.COUNTDOWN && !this.paused) this.drawStartLights(ctx);
    if (this.state === 'replay') this.drawReplayOverlay(ctx);
    if (this.state === 'movie') this.drawMovieOverlay(ctx);
    if (this.paused) this.drawPaused(ctx);
  }

  /**
   * Movie mode's caption: what is being watched, where in the race it is, and how
   * fast it is running. The transport bar itself is real buttons in the page, not
   * painted here, so a finger can find it.
   */
  drawMovieOverlay(ctx) {
    const movie = this.movie;
    if (!movie) return;
    const w = this.viewW, h = this.viewH;
    const u = h / 1000;
    const cap = movie.caption();

    /* --- who we are watching --- */
    if (cap.driver) {
      const x = 30 * u, y = 30 * u;
      const boxW = 460 * u, boxH = 78 * u;
      ctx.fillStyle = 'rgba(8,10,14,0.78)';
      ctx.beginPath();
      ctx.roundRect(x, y, boxW, boxH, 8 * u);
      ctx.fill();
      ctx.fillStyle = cap.team?.primary || '#ffffff';
      ctx.fillRect(x, y, 7 * u, boxH);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${28 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(driverName(cap.driver), x + 24 * u, y + 27 * u);

      ctx.font = `600 ${17 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      const sub = [teamName(cap.team), cap.position ? `P${cap.position}` : '']
        .filter(Boolean).join(' · ');
      ctx.fillText(sub, x + 24 * u, y + 56 * u);

      if (cap.playerLabel) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffd34d';
        ctx.font = `700 ${16 * u}px "Segoe UI", Roboto, sans-serif`;
        ctx.fillText(cap.playerLabel, x + boxW - 20 * u, y + 27 * u);
      }
    }

    /* --- MOVIE badge and the race clock --- */
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `800 ${24 * u}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = '#ffd34d';
    ctx.fillText('● MOVIE', 30 * u, 130 * u);

    ctx.font = `600 ${18 * u}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(`${formatTime(cap.elapsed)} / ${formatTime(cap.duration)}`,
      30 * u, 158 * u);

    // Why the film stopped, when it stopped on its own.
    if (cap.atEnd) {
      ctx.textAlign = 'center';
      ctx.font = `700 ${26 * u}px "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(cap.atEnd === 'end' ? 'END OF THE RACE' : 'BACK AT THE START',
        w / 2, h * 0.16);
    }
  }

  /**
   * The paused card, across the whole screen rather than per player: a split-screen
   * race is one race, and it is stopped for everybody at once.
   */
  drawPaused(ctx) {
    const w = this.viewW, h = this.viewH;
    const u = h / 1000;

    ctx.save();
    ctx.fillStyle = 'rgba(6,8,12,0.55)';
    ctx.fillRect(0, 0, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(34, 78 * u)}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('PAUSED', w / 2, h / 2 - 18 * u);

    ctx.font = `600 ${Math.max(13, 22 * u)}px "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText('P or the ▶ button to carry on · ⌂ to leave the race',
      w / 2, h / 2 + 40 * u);
    ctx.restore();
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
    const rows = Math.min(results.length, 20);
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
