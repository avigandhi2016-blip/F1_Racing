import { readFileSync, existsSync } from 'node:fs';
/**
 * Browser-code smoke test. Run: node tools/smokeTest.mjs
 *
 * Stands up just enough of a fake DOM to exercise the code that normally only runs
 * in a browser - car mesh building, track meshes, HUD drawing, the menus, and a full
 * replay reel built from a simulated race. Catches integration mistakes without
 * needing to open a browser at all.
 */

/* ------------------------- minimal DOM shim ------------------------ */

const calls = { fill: 0, stroke: 0, text: 0 };

function stubContext2D() {
  const noop = () => {};
  return new Proxy({
    canvas: null,
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '', globalAlpha: 1,
    textAlign: 'left', textBaseline: 'alphabetic', lineJoin: 'miter',
    shadowColor: '', shadowBlur: 0,
    measureText: (t) => ({ width: String(t).length * 7 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: noop,
    fill: () => { calls.fill++; },
    stroke: () => { calls.stroke++; },
    fillText: () => { calls.text++; },
    strokeText: () => { calls.text++; },
    roundRect: noop,
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      // Every other canvas method is a no-op that returns undefined.
      return noop;
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}

/** Whichever text box last had focus(), so a test can check the cursor lands in one. */
let focused = null;

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this._text = '';
    // className and classList must share one source of truth, exactly as in a real
    // DOM - otherwise classes set one way are invisible to the other.
    this._classes = new Set();
    this.style = {
      setProperty: (k, v) => { this.style[k] = v; },
      removeProperty: () => {},
    };
    this.classList = {
      add: (c) => this._classes.add(c),
      remove: (c) => this._classes.delete(c),
      toggle: (c, on) => (on ? this._classes.add(c) : this._classes.delete(c)),
      contains: (c) => this._classes.has(c),
    };
    if (tag === 'canvas') {
      this.width = 300; this.height = 150;
      this._ctx = stubContext2D();
      this._ctx.canvas = this;
    }
  }
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  set innerHTML(v) { if (v === '') this.children = []; }
  get innerHTML() { return ''; }
  getContext() { return this._ctx; }
  appendChild(c) { this.children.push(c); return c; }
  addEventListener() {}
  removeEventListener() {}
  scrollIntoView() {}
  setAttribute(k, v) { this[k] = v; }
  removeAttribute(k) { delete this[k]; }
  focus() { focused = this; }
  blur() { if (focused === this) focused = null; }
  /** Depth-first search used by the assertions below. */
  find(pred) {
    if (pred(this)) return this;
    for (const c of this.children) {
      const hit = c.find?.(pred);
      if (hit) return hit;
    }
    return null;
  }
  countAll(pred) {
    let n = pred(this) ? 1 : 0;
    for (const c of this.children) n += c.countAll?.(pred) ?? 0;
    return n;
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll?.(pred, out);
    return out;
  }
}

/**
 * Elements the real page provides. They have to be the SAME element every time they
 * are asked for - the settings panel looks its container up once and then writes into
 * it, and a fresh throwaway div each call would mean nothing it built was ever
 * visible to a test.
 */
const byId = new Map();
const elementById = (id) => {
  if (!byId.has(id)) byId.set(id, new FakeElement(id === 'gear' ? 'button' : 'div'));
  return byId.get(id);
};
const uiRoot = elementById('ui');
const modalRoot = elementById('modal');
const listeners = new Map();

globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  getElementById: elementById,
};
globalThis.window = {
  innerWidth: 1600,
  innerHeight: 900,
  devicePixelRatio: 1,
  addEventListener: (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  },
  removeEventListener: (type, fn) => {
    const arr = listeners.get(type) || [];
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  },
};
globalThis.self = globalThis.window;

const pressKey = (key) => {
  for (const fn of listeners.get('keydown') || []) {
    fn({ key, code: key, preventDefault() {} });
  }
};

/**
 * Steps the highlight along with the arrow keys until it lands on a particular card,
 * then presses Enter.
 *
 * Screens that mix a settings row with a grid of cards do not start focused on the
 * grid, and where the highlight starts depends on the remembered setting - so a test
 * that hard-codes "press down once" is testing the setting, not the screen.
 */
function chooseCard(pred, { key = 'ArrowRight', max = 80 } = {}) {
  return chooseIn(uiRoot, pred, { key, max });
}

/** The same, over any container - the settings panel lives outside #ui. */
function chooseIn(rootEl, pred, { key = 'ArrowRight', max = 80 } = {}) {
  for (let i = 0; i < max; i++) {
    const card = rootEl.find((e) => pred(e) && e.classList.contains('focused'));
    if (card) { pressKey('Enter'); return card; }
    pressKey(key);
  }
  throw new Error('never reached the card being looked for');
}

/* ------------------------------ tests ------------------------------ */

const results = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail });
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
  }
};

const { Track } = await import('../src/track/trackGeometry.js');
const { TRACKS, findTrack } = await import('../src/data/tracks.js');
const { TEAMS, allEntries } = await import('../src/data/teams.js');
const { buildCar, teamBadgeCanvas, driverPortraitCanvas } = await import('../src/render/carModel.js');
const { buildTrackMeshes, buildEnvironment, terrainHeightField, terrainGrid, TERRAIN_STEP } =
  await import('../src/track/trackMesh.js');
const { CameraRig, VIEWS, CLASSIC_VIEWS } = await import('../src/render/cameras.js');
const { Hud } = await import('../src/ui/hud.js');
const { RaceState, PHASE, PHYSICS_DT, STRANDED_SECONDS, STRANDED_DISTANCE } =
  await import('../src/race/raceState.js');
const {
  planPitStops, planStopLaps, stopsForRace, maxStops,
  stopSecondsFor, stopSecondsRange, DEFAULT_STOP_SECONDS, FIRST_STOP_LAP,
} = await import('../src/race/pitStrategy.js');
const { AIDriver } = await import('../src/ai/aiDriver.js');
const { ReplayManager, REPLAY_DURATION } = await import('../src/replay/replayManager.js');
const { MovieManager, MOVIE_RATES } = await import('../src/replay/movieManager.js');
const Screens = await import('../src/ui/screens.js');
const Settings = await import('../src/ui/settings.js');
const { makeSelectable } = await import('../src/ui/dom.js');
const { InputManager, PLAYER_KEYS, CLASSIC_KEYS, classicKeyFor } =
  await import('../src/input.js');
const { Vehicle, ASSIST_PRESETS, STEERING_LEVELS, playerAssist, DEFAULT_STEERING_LEVEL } =
  await import('../src/physics/vehicle.js');
const { computeViewports, isSideBySide, dividers } = await import('../src/ui/layout.js');
const { RACE_LENGTHS } = await import('../src/race/raceState.js');
const { driveLaps } = await import('./keyboardDriver.mjs');
const {
  ProfileStore, ordinal, PRIZE_COST, PODIUM_POINTS, TITLE_POINTS,
  PODIUM_POINTS_BY_LAPS, podiumPointsFor,
} = await import('../src/profiles.js');
const { customEntry, fieldWithCustoms } = await import('../src/data/teams.js');
/** The whole grid: every driver of every team. */
const FIELD = TEAMS.length * 2;
const { CELEBRATION_SECONDS } = await import('../src/ui/screens.js');
const { Championship, POINTS, FASTEST_LAP_POINT, roundFromRace } =
  await import('../src/championship.js');
const { teamName, driverName } = await import('../src/data/teams.js');
const THREE = await import('../vendor/three.module.js');

const track = new Track(findTrack(TRACKS[0].id));

check('track builds', () => `${track.length.toFixed(0)} m, ${track.samples.length} samples`);

check('every car model builds', () => {
  let tris = 0;
  for (const { team, driver } of allEntries()) {
    const model = buildCar(team, driver);
    if (!model.group || model.wheels.length !== 4) throw new Error('bad car model');
    for (const view of VIEWS) {
      if (!model.anchors[view]) throw new Error(`missing camera anchor: ${view}`);
    }
    model.setSteer(0.2);
    model.roll(1.5);
    tris += model.body.geometry.index.count / 3;
  }
  return `${FIELD} cars, ${Math.round(tris / FIELD)} triangles each`;
});

check('badges and portraits draw', () => {
  for (const team of TEAMS) {
    teamBadgeCanvas(team, 96);
    for (const d of team.drivers) driverPortraitCanvas(team, d, 128);
  }
  return `${TEAMS.length} badges, ${FIELD} portraits`;
});

/**
 * Regression guard: the landscape burying the road made the whole circuit look like
 * grass. Checks the INTERPOLATED MESH, not just the height field - the first version
 * of this bug survived a field-only check, because the mesh rises between vertices.
 * A linear patch never exceeds its highest corner, so testing the four corners of
 * each enclosing grid cell bounds the real surface.
 */
check('terrain mesh never rises above the road', () => {
  const heightAt = terrainHeightField(track);
  const { minX, minZ } = terrainGrid(track);
  const cache = new Map();
  const vertexHeight = (c, r) => {
    const key = c * 100000 + r;
    let h = cache.get(key);
    if (h === undefined) {
      h = heightAt(minX + c * TERRAIN_STEP, minZ + r * TERRAIN_STEP);
      cache.set(key, h);
    }
    return h;
  };

  let worst = -Infinity, worstAt = 0;
  for (let i = 0; i < track.samples.length; i += 2) {
    const s = track.samples[i];
    const hw = s.width * 0.5;
    for (const lat of [-hw, -hw * 0.5, 0, hw * 0.5, hw]) {
      const x = s.x + s.nx * lat, z = s.z + s.nz * lat;
      const c = Math.floor((x - minX) / TERRAIN_STEP);
      const r = Math.floor((z - minZ) / TERRAIN_STEP);
      // Highest corner of the cell this road point sits inside.
      const top = Math.max(
        vertexHeight(c, r), vertexHeight(c + 1, r),
        vertexHeight(c, r + 1), vertexHeight(c + 1, r + 1)
      );
      const above = top - s.y;
      if (above > worst) { worst = above; worstAt = s.s; }
    }
  }
  if (worst > -0.05) {
    throw new Error(`terrain mesh rises ${worst.toFixed(2)} m above the road `
      + `at s=${worstAt.toFixed(0)} m`);
  }
  return `mesh stays ${(-worst).toFixed(2)} m below the road at its closest`;
});

check('track meshes build', () => {
  const scene = new THREE.Scene();
  buildEnvironment(track, scene, null);
  const group = buildTrackMeshes(track, scene);
  let meshes = 0, verts = 0;
  group.traverse((o) => {
    if (o.isMesh) {
      meshes++;
      verts += o.geometry.attributes.position?.count || 0;
    }
  });
  if (meshes < 8) throw new Error('suspiciously few meshes');
  return `${meshes} meshes, ${(verts / 1000).toFixed(0)}k vertices`;
});

/**
 * Regression guard for the bug that made the circuit look like a grass field: the
 * road strip was wound facing downward, so it was back-face culled and invisible
 * from above. Raycasting straight down at the road must hit the road first.
 */
check('the road is the top surface when viewed from above', () => {
  const scene = new THREE.Scene();
  buildTrackMeshes(track, scene);
  // Without this every child still has an identity world matrix, so raycasting sees
  // the grandstands sitting at the origin, straddling the start line.
  scene.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const hits = {};
  let example = null;

  for (let i = 0; i < track.samples.length; i += 11) {
    const s = track.samples[i];
    for (const lat of [-s.width * 0.42, -s.width * 0.2, 0, s.width * 0.2, s.width * 0.42]) {
      const x = s.x + s.nx * lat, z = s.z + s.nz * lat;
      // Starts just above the road, so overhead structures like the start gantry
      // are not what we measure - this is about the surface under the car.
      ray.set(new THREE.Vector3(x, s.y + 2.5, z), down);
      const first = ray.intersectObject(scene, true)[0];
      const name = first ? (first.object.name || 'unnamed') : 'nothing';
      hits[name] = (hits[name] || 0) + 1;
      if (!['road', 'racing-line', 'start-stripe', 'grid-box'].includes(name) && !example) {
        example = `s=${s.s.toFixed(0)}m lat=${lat.toFixed(1)}m hit "${name}"`;
      }
    }
  }
  const total = Object.values(hits).reduce((a, b) => a + b, 0);
  // The road, or something deliberately painted on top of it, must always win.
  const onRoad = ['road', 'racing-line', 'start-stripe', 'grid-box'];
  const wrong = Object.entries(hits).filter(([name]) => !onRoad.includes(name));
  if (wrong.length) {
    throw new Error(`${wrong.map(([n, c]) => `${c}x ${n}`).join(', ')} `
      + `found above the road (e.g. ${example})`);
  }
  return `${total} points checked, all covered by road surface `
    + `(${Object.entries(hits).map(([n, c]) => `${n}:${c}`).join(' ')})`;
});

check('camera rig cycles every view', () => {
  const rig = new CameraRig(16 / 9);
  const model = buildCar(TEAMS[0], TEAMS[0].drivers[0]);
  const seen = new Set();
  for (let i = 0; i < VIEWS.length; i++) {
    seen.add(rig.view);
    for (let f = 0; f < 8; f++) rig.update(model.group, model.anchors, 60, 1 / 60);
    if (!isFinite(rig.camera.position.x) || !isFinite(rig.camera.position.y)) {
      throw new Error(`camera position went non-finite in ${rig.view} view`);
    }
    rig.cycleView();
  }
  // Counted from VIEWS itself, so adding a view does not mean editing a test to
  // say a different number - it means the new view is checked automatically.
  if (seen.size !== VIEWS.length) {
    throw new Error(`saw ${seen.size} of ${VIEWS.length} views`);
  }
  return [...seen].join(', ');
});

/**
 * The looking-behind view has one job, and it is a job no other view does: point the
 * camera the other way. Every other check here would pass just as happily on a view
 * that quietly pointed forwards, which is the mistake worth guarding against.
 */
check('the looking-behind view actually looks behind', () => {
  if (!VIEWS.includes('rear')) throw new Error('there is no rear view to cycle to');
  const model = buildCar(TEAMS[0], TEAMS[0].drivers[0]);
  const anchor = model.anchors.rear;
  if (!anchor) throw new Error('the car has no anchor for the rear view');

  // +Z is the front of the car, so looking behind means looking at negative Z.
  if (anchor.look.z >= anchor.pos.z) {
    throw new Error(`it looks forward: from z=${anchor.pos.z} toward z=${anchor.look.z}`);
  }
  // And out over the car rather than into the back of the driver's head.
  if (anchor.pos.y < 1.2) throw new Error(`too low to see over the car (y=${anchor.pos.y})`);

  // Settled in the view, the camera must genuinely face the other way from the
  // forward views - compared in world space, which is what a player sees.
  const facing = (view) => {
    const rig = new CameraRig(16 / 9);
    rig.setView(view);
    for (let f = 0; f < 120; f++) rig.update(model.group, model.anchors, 60, 1 / 60);
    const dir = new THREE.Vector3();
    rig.camera.getWorldDirection(dir);
    if (!Number.isFinite(dir.x) || !Number.isFinite(dir.z)) {
      throw new Error(`the ${view} camera went non-finite`);
    }
    return dir;
  };

  const rear = facing('rear');
  for (const forward of ['cockpit', 'roof', 'chase']) {
    const dot = rear.dot(facing(forward));
    if (dot > -0.5) {
      throw new Error(`the rear view is not opposed to ${forward} (dot ${dot.toFixed(2)})`);
    }
  }
  return `looks back down the road, opposed to cockpit, roof and chase`;
});

/**
 * The classic-view switch follows two rules, and the second one is the easy one to
 * get wrong: from anywhere that is NOT a classic view it must land on the cockpit,
 * not merely step to whatever happens to come next.
 */
check('the classic switch steps between the cockpit and looking behind', () => {
  if (CLASSIC_VIEWS.length !== 2) {
    throw new Error(`expected two classic views, got ${CLASSIC_VIEWS.join(', ')}`);
  }
  if (CLASSIC_VIEWS[0] !== 'cockpit' || CLASSIC_VIEWS[1] !== 'rear') {
    throw new Error(`classic views are ${CLASSIC_VIEWS.join(', ')}`);
  }
  for (const view of CLASSIC_VIEWS) {
    if (!VIEWS.includes(view)) throw new Error(`${view} is not one of the camera views`);
  }

  const rig = new CameraRig(16 / 9);

  // From every view that is NOT classic, one press lands on the cockpit.
  for (const view of VIEWS.filter((v) => !CLASSIC_VIEWS.includes(v))) {
    rig.setView(view);
    const landed = rig.cycleClassicView();
    if (landed !== 'cockpit' || rig.view !== 'cockpit') {
      throw new Error(`from ${view} the switch went to ${rig.view}, not the cockpit`);
    }
  }

  // Already classic: step on to the next one, and round again.
  rig.setView('cockpit');
  if (rig.cycleClassicView() !== 'rear') throw new Error('cockpit did not step to rear');
  if (rig.cycleClassicView() !== 'cockpit') throw new Error('rear did not step back to cockpit');

  // The ordinary camera key still reaches every view, classic ones included.
  rig.setView(VIEWS[0]);
  const all = new Set();
  for (let i = 0; i < VIEWS.length; i++) { all.add(rig.view); rig.cycleView(); }
  if (all.size !== VIEWS.length) {
    throw new Error(`the normal cycle now reaches only ${all.size} of ${VIEWS.length} views`);
  }
  return 'cockpit ⇄ rear, and anything else lands on the cockpit first';
});

check('the classic switch is R for player 1 and Enter for player 2', () => {
  const im = new InputManager();

  // On your own you are still player one, so it is still R - even though the DRIVING
  // keys change to the arrows when nobody else is playing.
  im.keyDown('r');
  if (!im.classicPressed(0, 1)) throw new Error('R did nothing for a solo player');
  if (im.classicPressed(0, 1)) throw new Error('R repeated while held down');
  im.keyUp('r');

  // Two players, each on their own key and neither able to move the other's camera.
  const two = new InputManager();
  two.keyDown('r');
  if (two.classicPressed(1, 2)) throw new Error('P1 pressing R switched P2');
  if (!two.classicPressed(0, 2)) throw new Error('R did nothing for P1');
  two.keyUp('r');

  two.keyDown('Enter');
  if (two.classicPressed(0, 2)) throw new Error('P2 pressing Enter switched P1');
  if (!two.classicPressed(1, 2)) throw new Error('Enter did nothing for P2');
  if (two.classicPressed(1, 2)) throw new Error('Enter repeated while held down');
  two.keyUp('Enter');

  // Nobody is given a key they have no car for.
  if (classicKeyFor(1, 1)) throw new Error('player 2 has a key in a one-player race');
  if (classicKeyFor(2, 4) || classicKeyFor(3, 4)) {
    throw new Error('players 3 and 4 were given a classic switch');
  }

  // And it does not collide with anything already in use.
  const taken = new Set();
  for (const map of PLAYER_KEYS) for (const k of Object.values(map)) taken.add(k);
  for (const key of CLASSIC_KEYS) {
    if (taken.has(key)) throw new Error(`"${key}" is already a driving key`);
  }
  return 'R for P1, Enter for P2, solo included, no clashes';
});

/* --- run a real race, then draw the HUD and build a replay from it --- */

let race;
check('race runs to the chequered flag', () => {
  race = new RaceState(track, {
    mode: 1,
    players: [{ driverId: 'verstappen' }],
    onEvent: () => {},
  });
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

  let t = 0;
  while (race.phase !== PHASE.FINISHED && t < 600) {
    const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
    race.step(PHYSICS_DT, inputs);
    t += PHYSICS_DT;
  }
  if (race.phase !== PHASE.FINISHED) throw new Error('race never finished');
  return `${race.results()[0].totalTime.toFixed(1)} s, ${race.events.length} events, `
    + `${race.snapshots.length} snapshots`;
});

check('HUD draws for every camera view', () => {
  const hud = new Hud(track);
  const ctx = stubContext2D();
  const before = calls.text;
  hud.flashTopSpeed(318);
  hud.addMessage('test message');
  hud.update(0.016);
  for (const view of VIEWS) {
    // Full screen, and both halves of a split screen.
    for (const rect of [
      { x: 0, y: 0, w: 1600, h: 900 },
      { x: 0, y: 0, w: 1600, h: 450 },
      { x: 0, y: 450, w: 1600, h: 450 },
    ]) {
      hud.draw(ctx, rect, {
        car: race.players[0], race, cameraView: view, isReplay: false, label: 'P1',
      });
    }
  }
  if (calls.text - before < 50) throw new Error('HUD drew almost nothing');
  return `${calls.text - before} text draws across 4 views x 3 viewports`;
});

check('replay reel fills one minute, players only, chronological', () => {
  const replay = new ReplayManager(race);
  if (!replay.clips.length) throw new Error('no clips selected');
  const total = replay.clips.reduce((a, c) => a + (c.end - c.start), 0);
  if (total > REPLAY_DURATION + 0.001) {
    throw new Error(`reel is ${total.toFixed(1)} s, longer than ${REPLAY_DURATION} s`);
  }
  if (total < REPLAY_DURATION - 2) {
    throw new Error(`reel is only ${total.toFixed(1)} s, should fill ${REPLAY_DURATION} s`);
  }
  // No stretch of the race may appear twice.
  const sorted = [...replay.clips].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].carIndex === sorted[i - 1].carIndex && sorted[i].start < sorted[i - 1].end - 0.01) {
      throw new Error('two clips of the same car overlap');
    }
  }
  for (const clip of replay.clips) {
    const car = race.cars[clip.carIndex];
    if (!car.isPlayer) throw new Error(`clip follows an AI car (${car.driver.code})`);
  }
  // Within each player's block, moments must run in the order they happened.
  const byPlayer = new Map();
  for (const c of replay.clips) {
    if (!byPlayer.has(c.playerIndex)) byPlayer.set(c.playerIndex, []);
    byPlayer.get(c.playerIndex).push(c.start);
  }
  for (const [p, starts] of byPlayer) {
    for (let i = 1; i < starts.length; i++) {
      if (starts[i] < starts[i - 1]) throw new Error(`player ${p} clips out of order`);
    }
  }
  return `${replay.clips.length} clips, ${total.toFixed(1)} s total`;
});

check('replay playback poses cars and produces captions', () => {
  const replay = new ReplayManager(race);
  let frames = 0, captions = 0;
  const dt = 1 / 60;
  while (!replay.finished && frames < 60 * 90) {
    const followed = replay.update(dt);
    if (followed) {
      replay.applyPose();
      const v = followed.vehicle;
      if (!isFinite(v.x) || !isFinite(v.yaw)) throw new Error('replay produced a bad pose');
      if (replay.captionFor()) captions++;
    }
    frames++;
  }
  if (!replay.finished) throw new Error('replay never ended');
  return `${(frames / 60).toFixed(1)} s of playback, ${captions} captioned frames`;
});

/* ------------------------------ movie ------------------------------- */

/**
 * Movie mode is the whole race under the player's control, so what has to be true is
 * that the controls reach all of it: every second of the race, forwards and back, at
 * every speed, without ever running off either end.
 */
check('the movie covers the whole race and can be wound both ways', () => {
  const movie = new MovieManager(race);
  const snaps = race.snapshots;
  if (snaps.length < 2) throw new Error('the race recorded nothing to play');

  // The film is the race: it starts at the first snapshot and ends at the last.
  if (Math.abs(movie.startTime - snaps[0].t) > 1e-6) throw new Error('does not start at the start');
  if (Math.abs(movie.endTime - snaps[snaps.length - 1].t) > 1e-6) {
    throw new Error('does not run to the end of the race');
  }
  if (movie.duration < race.time * 0.9) {
    throw new Error(`only covers ${movie.duration.toFixed(1)}s of a ${race.time.toFixed(1)}s race`);
  }

  // Plays forwards at normal speed to begin with.
  if (movie.paused || movie.rate !== 1) throw new Error(`starts at rate ${movie.rate}`);
  movie.update(1);
  if (Math.abs(movie.time - (movie.startTime + 1)) > 1e-6) {
    throw new Error('a second of playback did not advance a second of race');
  }

  /* --- fast forward, rewind, and the stop in between --- */
  const seen = new Set();
  for (let i = 0; i < 12; i++) { seen.add(movie.rate); movie.faster(); }
  if (!seen.has(2) || !seen.has(8)) throw new Error(`fast forward reached ${[...seen].join(', ')}`);
  if (movie.rate !== 8) throw new Error(`fast forward ran past the top: ${movie.rate}`);

  for (let i = 0; i < 20; i++) movie.slower();
  if (movie.rate !== -8) throw new Error(`rewind ran past the bottom: ${movie.rate}`);

  // Winding back really does move backwards through the race.
  movie.seekFraction(0.5);
  const middle = movie.time;
  movie.update(1);
  if (movie.time >= middle) throw new Error('rewinding did not move back through the race');

  // Pause holds it exactly where it is, however long you leave it.
  movie.pause();
  const held = movie.time;
  movie.update(5);
  if (movie.time !== held) throw new Error('a paused film moved on');
  movie.togglePause();
  if (movie.paused) throw new Error('play did not start it again');

  /* --- neither end can be run off --- */
  movie.seekFraction(1);
  for (let i = 0; i < 5; i++) movie.faster();
  movie.update(30);
  if (movie.time > movie.endTime + 1e-6) throw new Error('ran past the chequered flag');
  if (!movie.paused || movie.atEnd !== 'end') throw new Error('did not stop at the end');

  movie.seekFraction(0);
  for (let i = 0; i < 20; i++) movie.slower();
  movie.update(30);
  if (movie.time < movie.startTime - 1e-6) throw new Error('wound back past the start');
  if (!movie.paused || movie.atEnd !== 'start') throw new Error('did not stop at the start');

  // Jumping is clamped the same way, from anywhere.
  movie.seekFraction(0.5);
  movie.skip(-99999);
  if (movie.time !== movie.startTime) throw new Error('a big jump back overshot');
  movie.skip(99999);
  if (movie.time !== movie.endTime) throw new Error('a big jump on overshot');

  movie.restoreFinalState();
  return `${movie.duration.toFixed(0)}s of race, ${MOVIE_RATES.length} speeds `
    + `from ${MOVIE_RATES[0]}x to ${MOVIE_RATES[MOVIE_RATES.length - 1]}x`;
});

check('the movie shows the race at whatever moment it is wound to', () => {
  // Read the real finishing order BEFORE anything is wound anywhere: once a film has
  // posed the cars they are standing wherever it last showed them, so a "final"
  // reading taken after that is a mid-race one.
  const finalPositions = race.cars.map((c) => c.position);

  const movie = new MovieManager(race);
  const car = race.cars[0];
  const where = () => ({ x: car.vehicle.x, z: car.vehicle.z });

  movie.seekFraction(0);
  movie.applyPose();
  const atStart = where();

  movie.seekFraction(1);
  movie.applyPose();
  const atEnd = where();

  const travelled = Math.hypot(atEnd.x - atStart.x, atEnd.z - atStart.z);
  if (!Number.isFinite(travelled)) throw new Error('the car went to a non-finite place');

  // Wind back to the start and the car has to be back where it started, to the
  // metre - that is the whole promise of a scrub bar.
  movie.seekFraction(0);
  movie.applyPose();
  const again = where();
  const drift = Math.hypot(again.x - atStart.x, again.z - atStart.z);
  if (drift > 0.001) throw new Error(`winding back left the car ${drift.toFixed(2)} m out`);

  // And the standings are put back afterwards, so the results table is not left
  // showing mid-race positions.
  movie.seekFraction(0.3);
  movie.applyPose();
  movie.restoreFinalState();
  const restored = race.cars.map((c) => c.position);
  if (restored.join() !== finalPositions.join()) {
    throw new Error('the final standings were not put back after watching');
  }
  return `scrubs to any moment and back, ${travelled.toFixed(0)} m between start and flag`;
});

check('the movie can follow every player, in a shared race as well as a solo one', () => {
  // Solo: one player, and the film opens on them.
  const solo = new MovieManager(race);
  if (solo.followed !== race.players[0]) throw new Error('a solo film does not open on the player');

  // Two players: each is followable, in player order, and the control wraps round.
  const twoTrack = new Track(findTrack(TRACKS[0].id));
  const two = new RaceState(twoTrack, {
    mode: 2,
    laps: 1,
    players: [{ driverId: 'verstappen' }, { driverId: 'norris' }],
    onEvent: () => {},
  });
  for (const c of two.cars) if (!c.ai) c.ai = new AIDriver(c, twoTrack);
  for (let i = 0; i < 600; i++) {
    two.step(PHYSICS_DT, two.players.map((p) => p.ai.update(PHYSICS_DT, two.cars, two)));
  }

  const film = new MovieManager(two);
  if (film.followed !== two.players[0]) throw new Error('does not open on player 1');
  if (!film.followable.includes(two.players[1])) throw new Error('player 2 cannot be watched');

  const order = [];
  for (let i = 0; i < film.followable.length; i++) {
    order.push(film.followed);
    film.followNext();
  }
  if (order[0] !== two.players[0] || order[1] !== two.players[1]) {
    throw new Error('the players are not offered in player order');
  }
  if (film.followed !== order[0]) throw new Error('following did not come back round');

  // Whose car it is gets said out loud only when more than one person was racing.
  if (solo.caption().playerLabel) throw new Error('a solo film labels the player');
  if (film.caption().playerLabel !== 'PLAYER 1') {
    throw new Error(`shared race labelled "${film.caption().playerLabel}"`);
  }
  return `${film.followable.length} cars followable in a two-player race, players first`;
});

/* ----------------------------- layout ------------------------------- */

/**
 * The split-screen panes must tile the window exactly. A gap or an overlap along
 * either edge is what "player two's screen is cut off" looks like.
 */
check('split-screen panes tile the window exactly', () => {
  const sizes = [
    [1920, 1080], [1366, 768], [1280, 720], [1348, 616],
    [1024, 1366], [800, 600], [2560, 1440], [1365, 767], // odd numbers too
  ];
  const notes = [];
  for (const [w, h] of sizes) {
    for (const count of [1, 2]) {
      const vps = computeViewports(count, w, h);
      if (vps.length !== count) throw new Error(`${w}x${h}: expected ${count} panes`);

      let area = 0;
      for (const v of vps) {
        if (v.w <= 0 || v.h <= 0) throw new Error(`${w}x${h}: empty pane`);
        if (v.x < 0 || v.y < 0 || v.x + v.w > w || v.y + v.h > h) {
          throw new Error(`${w}x${h}: pane ${JSON.stringify(v)} runs off the screen`);
        }
        area += v.w * v.h;
      }
      if (area !== w * h) {
        throw new Error(`${w}x${h} with ${count}: panes cover ${area} of ${w * h} px `
          + `- ${JSON.stringify(vps)}`);
      }
      // No overlap between the two panes.
      if (count === 2) {
        const [a, b] = vps;
        const overlap = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
          * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        if (overlap > 0) throw new Error(`${w}x${h}: panes overlap by ${overlap} px`);
      }
    }
    const two = computeViewports(2, w, h);
    notes.push(`${w}x${h} ${isSideBySide(two) ? 'side-by-side' : 'stacked'}`);
  }
  return notes.join(', ');
});

check('three and four players get the panes they were promised', () => {
  // A range of windows, including odd numbers, since the panes have to tile whatever
  // the browser gives us.
  const notes = [];
  for (const [W, H] of [[1920, 1080], [1280, 720], [1365, 767], [800, 600]]) {
    const mid = { x: W / 2, y: H / 2 };

    /* --- four quarters --- */
    const quads = computeViewports(4, W, H);
    if (quads.length !== 4) throw new Error(`${quads.length} quarters`);
    // Judged on where the middle of the pane is. Using its left edge gets the answer
    // wrong on an odd width, where the right-hand pane starts a pixel left of centre.
    const corner = (vp) => `${vp.y + vp.h / 2 < mid.y ? 'top' : 'bottom'} `
      + `${vp.x + vp.w / 2 < mid.x ? 'left' : 'right'}`;
    const wanted = ['top right', 'bottom right', 'bottom left', 'top left'];
    quads.forEach((vp, i) => {
      if (corner(vp) !== wanted[i]) {
        throw new Error(`player ${i + 1} got the ${corner(vp)} quarter, expected ${wanted[i]}`);
      }
      // Quarters, so each is half the window each way, give or take an odd pixel.
      if (Math.abs(vp.w - W / 2) > 1 || Math.abs(vp.h - H / 2) > 1) {
        throw new Error(`player ${i + 1}'s quarter is ${vp.w}x${vp.h}`);
      }
    });

    /* --- three columns --- */
    const cols = computeViewports(3, W, H);
    if (cols.length !== 3) throw new Error(`${cols.length} columns`);
    const byX = [...cols].sort((a, b) => a.x - b.x);
    if (byX[0] !== cols[0]) throw new Error('player 1 is not in the left column');
    if (byX[1] !== cols[2]) throw new Error('player 3 is not in the middle column');
    if (byX[2] !== cols[1]) throw new Error('player 2 is not in the right column');
    for (const vp of cols) {
      if (vp.h !== H) throw new Error('a column is not full height');
      if (Math.abs(vp.w - W / 3) > 1) throw new Error(`a column is ${vp.w} wide, not a third`);
    }

    /* --- both tile the window exactly, with no gap and no overlap --- */
    for (const [count, panes] of [[3, cols], [4, quads]]) {
      const area = panes.reduce((sum, p) => sum + p.w * p.h, 0);
      if (area !== W * H) throw new Error(`${count} panes cover ${area} of ${W * H}`);
      for (let i = 0; i < panes.length; i++) {
        const a = panes[i];
        if (a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H) {
          throw new Error(`${count}P: a pane leaves the window`);
        }
        for (let j = i + 1; j < panes.length; j++) {
          const b = panes[j];
          const over = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
            * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
          if (over > 0) throw new Error(`${count}P: panes ${i} and ${j} overlap by ${over}`);
        }
      }
    }

    // And the dividers land on the joins: one line for two panes, two for three or four.
    const counts = [1, 2, 3, 4].map((n) => dividers(computeViewports(n, W, H), W, H).length);
    if (counts.join(',') !== '0,1,2,2') {
      throw new Error(`dividers per player count: ${counts.join(', ')}`);
    }

  notes.push(`${W}x${H}: quarters ${quads[0].w}x${quads[0].h}, `
    + `columns ${cols.map((c) => c.w).join('/')}`);
  }
  return notes.join(' · ');
});

/**
 * The running order on screen mid-race.
 *
 * All fourteen places, so a driver can see the whole race rather than a guess at it.
 * The only reason to show fewer is that fewer will physically fit - a quarter-pane or
 * the strip above a phone's controls - and even then the player's own row and the
 * cars either side of it have to survive the cut, because those are the ones being
 * raced at that moment.
 */
check('the leaderboard lists every place when there is room for them', () => {
  const hud = new Hud(track);
  const me = race.players[0];

  // Watch what is written, and where.
  const drawn = [];
  const spy = stubContext2D();
  spy.fillText = (text, x, y) => drawn.push({ text: String(text), y });

  const codesOnScreen = () => {
    const codes = new Set(race.cars.map((c) => c.driver.code));
    return drawn.filter((d) => codes.has(d.text)).map((d) => d.text);
  };

  /* --- a full screen shows the lot --- */
  drawn.length = 0;
  hud.draw(spy, { x: 0, y: 0, w: 1920, h: 1080 }, {
    car: me, race, cameraView: 'chase', isReplay: false, label: '',
  });
  const full = codesOnScreen();
  const unique = new Set(full);
  if (unique.size !== race.cars.length) {
    throw new Error(`a full screen listed ${unique.size} of ${race.cars.length} places`);
  }
  // Every position number is there too, first to last.
  for (let pos = 1; pos <= race.cars.length; pos++) {
    const label = String(pos).padStart(2);
    if (!drawn.some((d) => d.text === label)) throw new Error(`no row for P${pos}`);
  }

  /* --- every split-screen layout shows them all as well --- */
  const layouts = [];
  for (const players of [2, 3, 4]) {
    for (const vp of computeViewports(players, 1920, 1080)) {
      drawn.length = 0;
      hud.draw(spy, vp, {
        car: me, race, cameraView: 'chase', isReplay: false, label: 'P1',
      });
      const here = new Set(codesOnScreen());
      if (here.size !== race.cars.length) {
        throw new Error(`a ${players}-player pane (${vp.w}x${vp.h}) listed `
          + `${here.size} of ${race.cars.length} places`);
      }
    }
    layouts.push(`${players}p`);
  }

  /* --- and where they genuinely will not fit, the useful ones survive --- */
  drawn.length = 0;
  hud.draw(spy, { x: 0, y: 0, w: 900, h: 300 }, {
    car: me, race, cameraView: 'chase', isReplay: false, label: '',
  });
  const squeezed = new Set(codesOnScreen());
  if (!squeezed.size) throw new Error('a short pane showed no running order at all');
  if (squeezed.size >= race.cars.length) {
    throw new Error('a short pane claimed to fit the whole field');
  }
  if (!squeezed.has(me.driver.code)) {
    throw new Error('a short pane dropped the player from their own leaderboard');
  }

  return `${race.cars.length} of ${race.cars.length} on a full screen and on ${layouts.join(', ')} panes; `
    + `${squeezed.size} when only that many fit`;
});

check('every HUD element stays inside its pane', () => {
  const hud = new Hud(track);
  // Record where things are drawn by watching the canvas calls.
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const note = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
  };
  const tracking = stubContext2D();
  for (const m of ['fillText', 'strokeText']) {
    tracking[m] = (t, x, y) => note(x, y);
  }
  tracking.fillRect = (x, y, w, h) => { note(x, y); note(x + w, y + h); };
  tracking.arc = (x, y, r) => { note(x - r, y - r); note(x + r, y + r); };
  tracking.roundRect = (x, y, w, h) => { note(x, y); note(x + w, y + h); };

  const results = [];
  // Including small and awkward windows, where a stacked pane gets very short.
  for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720], [1366, 638], [1024, 600]]) {
    for (const vp of computeViewports(2, w, h)) {
      bounds.minX = bounds.minY = Infinity; bounds.maxX = bounds.maxY = -Infinity;
      hud.draw(tracking, vp, {
        car: race.players[0], race, cameraView: 'chase', isReplay: false, label: 'P1',
      });
      // Drawing is done in pane-local coordinates after the translate.
      const slack = 2;
      if (bounds.minX < -slack || bounds.minY < -slack
          || bounds.maxX > vp.w + slack || bounds.maxY > vp.h + slack) {
        throw new Error(`${w}x${h} pane ${vp.w}x${vp.h}: HUD spans `
          + `x ${bounds.minX.toFixed(0)}..${bounds.maxX.toFixed(0)}, `
          + `y ${bounds.minY.toFixed(0)}..${bounds.maxY.toFixed(0)}`);
      }
      results.push(`${vp.w}x${vp.h} ok`);
    }
  }
  return results.join(', ');
});

/* ------------------------------ input ------------------------------- */

/**
 * Which key does what (spec section 6). Steering is checked as a RELATIONSHIP -
 * left and right must be opposites and non-zero - never as a hard-coded sign; which
 * way round that sign goes is the job of the on-screen steering test below.
 */
check('controls match the spec exactly', () => {
  const im = new InputManager();
  const withKeys = (keys, player, mode) => {
    for (const k of keys) im.keyDown(k);
    const out = im.driveInput(player, mode);
    for (const k of keys) im.keyUp(k);
    return out;
  };
  const expect = (label, got, want) => {
    for (const [k, v] of Object.entries(want)) {
      if (got[k] !== v) throw new Error(`${label}: ${k} was ${got[k]}, expected ${v}`);
    }
  };

  // 1 player: arrow keys (spec section 6).
  const upRight = withKeys(['ArrowUp', 'ArrowRight'], 0, 1);
  expect('1P accelerate', upRight, { throttle: 1, brake: 0 });
  const downLeft = withKeys(['ArrowDown', 'ArrowLeft'], 0, 1);
  expect('1P brake', downLeft, { throttle: 0, brake: 1 });
  if (upRight.steer === 0 || downLeft.steer === 0) throw new Error('steering did nothing');
  if (Math.sign(upRight.steer) === Math.sign(downLeft.steer)) {
    throw new Error('left and right steer the same way');
  }

  // WASD must do nothing in a 1-player game.
  expect('1P ignores WASD', withKeys(['w', 'd'], 0, 1), { throttle: 0, brake: 0, steer: 0 });

  // 2 players: P1 on WASD, P2 on the arrows, independently and at the same time.
  for (const k of ['w', 'a', 'ArrowDown', 'ArrowRight']) im.keyDown(k);
  const p1 = im.driveInput(0, 2);
  const p2 = im.driveInput(1, 2);
  for (const k of ['w', 'a', 'ArrowDown', 'ArrowRight']) im.keyUp(k);
  expect('2P player 1 (WASD)', p1, { throttle: 1, brake: 0 });
  expect('2P player 2 (arrows)', p2, { throttle: 0, brake: 1 });
  if (Math.sign(p1.steer) === Math.sign(p2.steer)) {
    throw new Error('A and right-arrow steered the same way');
  }

  return '1P arrows+Shift, 2P: W A S D + C and arrows + Shift, players independent';
});

/**
 * Three and four players, and the rule that a set of keys only does anything when
 * there is a car on the grid for it.
 */
check('three and four player controls, each set live only in its own race', () => {
  const im = new InputManager();
  const drive = (keys, player, mode) => {
    for (const k of keys) im.keyDown(k);
    const out = im.driveInput(player, mode);
    for (const k of keys) im.keyUp(k);
    return out;
  };
  const dead = (out) => out.throttle === 0 && out.brake === 0 && out.steer === 0;

  // Player 3 on T F G H, in both the races they take part in.
  let p3left = null;
  for (const mode of [3, 4]) {
    const p3up = drive(['t'], 2, mode);
    const p3down = drive(['g'], 2, mode);
    p3left = drive(['f'], 2, mode);
    const p3right = drive(['h'], 2, mode);
    if (p3up.throttle !== 1) throw new Error(`${mode}P: T did not accelerate player 3`);
    if (p3down.brake !== 1) throw new Error(`${mode}P: G did not brake player 3`);
    if (Math.sign(p3left.steer) === Math.sign(p3right.steer) || p3left.steer === 0) {
      throw new Error(`${mode}P: F and H do not steer opposite ways`);
    }
  }

  const p4up = drive(['i'], 3, 4);
  const p4down = drive(['k'], 3, 4);
  const p4left = drive(['j'], 3, 4);
  const p4right = drive(['l'], 3, 4);
  if (p4up.throttle !== 1) throw new Error('I did not accelerate player 4');
  if (p4down.brake !== 1) throw new Error('K did not brake player 4');
  if (Math.sign(p4left.steer) === Math.sign(p4right.steer) || p4left.steer === 0) {
    throw new Error('J and L do not steer opposite ways');
  }

  // Steering direction must agree with the keys everyone already knows: F like A,
  // J like A, H like D, L like D.
  const a = drive(['a'], 0, 4);
  if (Math.sign(p3left.steer) !== Math.sign(a.steer)) throw new Error('F steers against A');
  if (Math.sign(p4left.steer) !== Math.sign(a.steer)) throw new Error('J steers against A');

  // A set of keys with no car behind it must do nothing at all.
  for (const mode of [1, 2]) {
    if (!dead(drive(['t', 'f'], 2, mode))) throw new Error(`player 3 drove in a ${mode}P race`);
  }
  for (const mode of [1, 2, 3]) {
    if (!dead(drive(['i', 'j'], 3, mode))) throw new Error(`player 4 drove in a ${mode}P race`);
  }

  // Camera keys, edge-triggered, one per player.
  im.keyDown('b');
  if (!im.cameraPressed(2, 3)) throw new Error('B did not change the camera for player 3');
  if (im.cameraPressed(2, 3)) throw new Error('B repeated while held');
  im.keyUp('b');
  im.keyDown('m');
  if (!im.cameraPressed(3, 4)) throw new Error('M did not change the camera for player 4');
  im.keyUp('m');

  // And players 1 and 2 are untouched by any of it.
  const p1 = drive(['w'], 0, 4);
  const p2 = drive(['ArrowUp'], 1, 4);
  if (p1.throttle !== 1 || p2.throttle !== 1) throw new Error('P1/P2 keys changed');

  return 'P3 on T F G H + B, P4 on I J K L + M, each inert outside its own race';
});

/**
 * The one that actually matters to a player: pressing right must move the car to
 * the right OF THE SCREEN. Checking the physics alone is not enough - the lateral
 * axis is world +X, which projects to the LEFT of the view, so a sign error here
 * is invisible in the numbers and obvious the moment you drive.
 */
check('pressing right steers right on screen, in every view', () => {
  const im = new InputManager();
  const model = buildCar(TEAMS[0], TEAMS[0].drivers[0]);
  const results = [];

  for (const [label, key, mode, player] of [
    ['1P right arrow', 'ArrowRight', 1, 0],
    ['1P left arrow', 'ArrowLeft', 1, 0],
    ['2P player1 D', 'd', 2, 0],
    ['2P player1 A', 'a', 2, 0],
    ['2P player2 right arrow', 'ArrowRight', 2, 1],
  ]) {
    im.keyDown(key);
    const input = im.driveInput(player, mode);
    im.keyUp(key);

    const car = new Vehicle({ assist: ASSIST_PRESETS.forgiving });
    car.place(0, 0, 0, 0);
    while (car.speedKmh < 90) car.step(1 / 120, { throttle: 1, brake: 0, steer: 0 }, 1, 0);

    // Where the car is now, as seen from the chase camera at this instant.
    model.group.position.set(car.x, car.y, car.z);
    model.group.rotation.set(0, car.yaw, 0);
    model.group.updateMatrixWorld(true);
    const rig = new CameraRig(16 / 9);
    rig.setView('chase');
    rig.blend = 1;
    for (let i = 0; i < 40; i++) rig.update(model.group, model.anchors, car.speed, 1 / 60);
    rig.camera.updateMatrixWorld(true);

    // Drive on with the key held, then see which way the car went on screen.
    for (let i = 0; i < 150; i++) {
      car.step(1 / 120, { throttle: 0.4, brake: 0, steer: input.steer }, 1, 0);
    }
    const screenX = new THREE.Vector3(car.x, car.y + 0.5, car.z).project(rig.camera).x;
    const wantRight = key === 'ArrowRight' || key === 'd';
    const wentRight = screenX > 0;
    if (wentRight !== wantRight) {
      throw new Error(`${label}: car went ${wentRight ? 'right' : 'left'} on screen, `
        + `expected ${wantRight ? 'right' : 'left'} (screen x ${screenX.toFixed(2)})`);
    }
    results.push(`${label} ${wentRight ? '->' : '<-'}`);
  }
  return results.join(', ');
});

check('camera key is edge-triggered, not repeating', () => {
  const im = new InputManager();

  im.keyDown('shift');
  if (!im.cameraPressed(0, 1)) throw new Error('first press did not register');
  // Still held: must not fire again, however many frames pass.
  for (let f = 0; f < 30; f++) {
    im.endFrame();
    if (im.cameraPressed(0, 1)) throw new Error(`fired again while held, on frame ${f}`);
  }
  im.keyUp('shift');
  im.endFrame();
  im.keyDown('shift');
  if (!im.cameraPressed(0, 1)) throw new Error('did not register after release and re-press');

  // In 2-player mode the keys must not cross over.
  const two = new InputManager();
  two.keyDown('c');
  if (!two.cameraPressed(0, 2)) throw new Error('P1 C did not register');
  if (two.cameraPressed(1, 2)) throw new Error('P1 pressing C moved P2 camera');

  return 'one switch per press, and the two players are independent';
});

/**
 * The whole point of the default setting: it must not spin, no matter how clumsily
 * the car is driven. Checked with a simulated keyboard player - all-or-nothing key
 * presses - at both a quick and a slow reaction time.
 */
check('the default steering setting cannot be spun on a keyboard', () => {
  const notes = [];
  // Including a beginner: throttle pinned, braking far too late, wheel slammed to
  // full lock. That is how the game is actually played, and it must not spin.
  for (const [style, reaction] of [
    ['competent', 0.16], ['competent', 0.32], ['beginner', 0.16], ['beginner', 0.30],
  ]) {
    const r = driveLaps(DEFAULT_STEERING_LEVEL, 2, reaction, style);
    if (r.laps < 2) {
      throw new Error(`${style} only completed ${r.laps} laps at ${reaction}s reaction`);
    }
    if (r.spins > 0) {
      throw new Error(`${style} spun ${r.spins}x at a ${(reaction * 1000).toFixed(0)} ms reaction`);
    }
    // A big momentary slide is fine - that is the limiter catching it. What must
    // never happen is a spin, which is the assertion above.
    if (r.worstSlide > 80) {
      throw new Error(`${style} got ${r.worstSlide.toFixed(0)} degrees sideways at `
        + `${(reaction * 1000).toFixed(0)} ms reaction and did not recover cleanly`);
    }
    notes.push(`${style}/${(reaction * 1000).toFixed(0)}ms ${r.worstSlide.toFixed(0)}deg`);
  }
  return `0 spins - ${notes.join(', ')}`;
});

/**
 * Spinning must stay POSSIBLE but be much harder on the calm settings - deliberately
 * not impossible. Measured by random key-mashing in traffic, which is far worse than
 * anyone could really drive and covers what a tidy simulated driver never does:
 * being shoved by another car, dropping onto the grass at speed, braking and steering
 * hard at once.
 */
/**
 * The marshals must only ever lift a car that is genuinely stuck. They come in
 * quickly now, so a false call-out would teleport a car that was simply driving
 * slowly - which is exactly what happened while this was being built.
 */
check('marshals only recover cars that are actually stuck', () => {
  let calls = 0, suspicious = 0, worst = 0, worstMoved = 0;
  for (const id of ['austria', 'usa', 'canada']) {
    const t2 = new Track(findTrack(id));
    const race = new RaceState(t2, {
      mode: 1, laps: 5, players: [{ driverId: 'verstappen' }],
      onEvent: (e) => {
        if (e.type !== 'recovered') return;
        calls++;
        worst = Math.max(worst, e.speedBefore);
        // Judged on movement, exactly as the rule is: a car can be shoved up to a
        // fair speed in the last instant of a window it spent going nowhere, so the
        // speed reading on its own proves nothing either way.
        const moved = Math.max(e.movedAlongLap, e.movedThroughWorld / 1.5);
        worstMoved = Math.max(worstMoved, moved);
        if (moved > STRANDED_DISTANCE) suspicious++;
      },
    });
    for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, t2);
    let t = 0;
    while (race.phase !== PHASE.FINISHED && t < 900) {
      const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
      race.step(PHYSICS_DT, inputs);
      t += PHYSICS_DT;
    }
    // Deliberately no assertion about finishing order here: a backmarker having a bad
    // race and being lapped is normal, and made this test fail at random.
  }
  if (suspicious > 0) {
    throw new Error(`${suspicious} of ${calls} recoveries lifted a car that had moved `
      + `up to ${worstMoved.toFixed(1)} m, more than the ${STRANDED_DISTANCE} m allowed`);
  }
  return `${calls} recoveries over 3 races, none having moved more than `
    + `${worstMoved.toFixed(1)} m in ${STRANDED_SECONDS} s (fastest snapshot `
    + `${worst.toFixed(0)} km/h)`;
});

check('the calm settings are much harder to spin, but not impossible', () => {
  const runs = 3;
  const count = (level) => {
    let spins = 0;
    for (let run = 0; run < runs; run++) {
      spins += driveLaps(level, 2, 0.16, 'chaos', true).spins;
    }
    return spins;
  };
  const normal = count('normal');
  const sharpest = count('very-sharp');

  if (sharpest === 0) {
    throw new Error('even "Very sharp" never spins - the safety net is stuck on');
  }
  // Comfortably harder, but still something that can happen.
  if (normal > sharpest * 0.6) {
    throw new Error(`"Normal" spun ${normal}x against "Very sharp" ${sharpest}x `
      + '- not enough of a safety net');
  }
  return `normal ${normal} spins vs very-sharp ${sharpest} across ${runs} runs of `
    + 'deliberately terrible driving';
});

/* ---------------------------- profiles ------------------------------ */

/** A stand-in for the browser's storage, so saving can be tested from node. */
function fakeStorage() {
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    _mem: mem,
  };
}

check('profiles can be added, listed and removed', () => {
  const storage = fakeStorage();
  const store = new ProfileStore(storage);
  if (store.list().length !== 0) throw new Error('should start with nobody saved');

  const avi = store.create('Avi');
  const sam = store.create('  Sam  ');          // whitespace tidied away
  if (!avi || !sam) throw new Error('could not create a profile');
  if (sam.name !== 'Sam') throw new Error(`name not tidied: "${sam.name}"`);
  if (store.create('')) throw new Error('an empty name should be refused');

  // Two people with the same name would be impossible to tell apart.
  const second = store.create('Avi');
  if (second.name === avi.name) throw new Error('duplicate names not separated');

  if (store.list().length !== 3) throw new Error('wrong number of profiles');
  store.remove(second.id);
  if (store.list().length !== 2) throw new Error('remove did not work');
  if (store.get(second.id)) throw new Error('removed profile still found');

  return `3 added, 1 removed, duplicate became "${second.name}"`;
});

check('a profile remembers settings and survives a restart', () => {
  const storage = fakeStorage();
  const store = new ProfileStore(storage);
  const avi = store.create('Avi');
  store.rememberSettings(avi.id, { steering: 'calm', driverId: 'norris', laps: 7 });
  store.setLastUsed(0, avi.id);

  // A brand new store reading the same storage is exactly what happens when the
  // game is closed and opened again.
  const reopened = new ProfileStore(storage);
  const same = reopened.list().find((p) => p.name === 'Avi');
  if (!same) throw new Error('profile did not survive the restart');
  if (same.settings.steering !== 'calm' || same.settings.driverId !== 'norris'
      || same.settings.laps !== 7) {
    throw new Error(`settings lost: ${JSON.stringify(same.settings)}`);
  }
  if (reopened.lastUsed(0)?.name !== 'Avi') throw new Error('last-used player lost');

  // And a corrupt save must never stop the game loading.
  storage.setItem('apex-grand-prix.profiles', '{not json at all');
  const recovered = new ProfileStore(storage);
  if (recovered.list().length !== 0) throw new Error('corrupt save not handled');

  return 'settings kept across a restart, corrupt save recovers cleanly';
});

check('best laps only improve, and career totals add up', () => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Avi');

  const first = store.recordRace(p.id, {
    trackId: 'austria', bestLap: 48.5, position: 1, tookFastestLap: true, practice: false,
  });
  if (!first.personalBest) throw new Error('first lap should be a personal best');

  const slower = store.recordRace(p.id, {
    trackId: 'austria', bestLap: 49.9, position: 3, practice: false,
  });
  if (slower.personalBest) throw new Error('a slower lap must not count as a best');
  if (store.bestLap(p.id, 'austria') !== 48.5) throw new Error('best lap was overwritten');

  const faster = store.recordRace(p.id, {
    trackId: 'austria', bestLap: 47.1, position: 5, practice: false,
  });
  if (!faster.personalBest) throw new Error('a faster lap should be a personal best');
  if (faster.previousBest !== 48.5) throw new Error('previous best not reported');

  // A different circuit keeps its own time.
  store.recordRace(p.id, { trackId: 'monaco', bestLap: 61.2, position: 2, practice: false });
  if (store.bestLap(p.id, 'monaco') !== 61.2) throw new Error('per-circuit times mixed up');

  // Practice sets times but is not a race.
  store.recordRace(p.id, { trackId: 'austria', bestLap: 46.0, position: 1, practice: true });

  const c = store.get(p.id).career;
  if (c.races !== 4) throw new Error(`races ${c.races}, expected 4 (practice excluded)`);
  if (c.wins !== 1) throw new Error(`wins ${c.wins}, expected 1`);
  if (c.podiums !== 3) throw new Error(`podiums ${c.podiums}, expected 3`);
  if (c.fastestLaps !== 1) throw new Error(`fastest laps ${c.fastestLaps}, expected 1`);
  if (c.bestFinish !== 1) throw new Error(`best finish ${c.bestFinish}, expected 1`);
  if (c.practiceLaps !== 1) throw new Error('practice lap not counted');
  if (store.bestLap(p.id, 'austria') !== 46.0) throw new Error('practice lap should set a time');

  return `${c.races} races, ${c.wins} win, ${c.podiums} podiums, best lap 46.000`;
});

/* --------------------- the password and the accounts ------------------ */

check('the computer has one password, and it is not stored as itself', () => {
  const storage = fakeStorage();
  const store = new ProfileStore(storage);
  if (store.hasPassword()) throw new Error('a new computer should have no password');
  // Never true before one is set: no password must not mean any password will do.
  if (store.checkPassword('') || store.checkPassword('anything')) {
    throw new Error('checkPassword said yes before a password was ever set');
  }

  if (store.setPassword('abc').ok) throw new Error('a 3-character password was accepted');
  if (!store.setPassword('paddock').ok) throw new Error('a good password was refused');
  if (!store.hasPassword()) throw new Error('the password was not remembered');

  if (!store.checkPassword('paddock')) throw new Error('the right password was rejected');
  if (store.checkPassword('Paddock')) throw new Error('the password is not case-sensitive');
  if (store.checkPassword('paddoc')) throw new Error('a wrong password was accepted');

  // Whatever is written down, it is not the password itself.
  const written = storage.getItem('apex-grand-prix.profiles');
  if (written.includes('paddock')) throw new Error('the password is stored in the clear');

  // Two computers choosing the same password do not get the same stored value, so
  // recognising one tells you nothing about the other.
  const other = new ProfileStore(fakeStorage());
  other.setPassword('paddock');
  if (other.data.security.hash === store.data.security.hash) {
    throw new Error('the same password produced the same stored value on two computers');
  }

  // And it survives closing the game.
  if (!new ProfileStore(storage).checkPassword('paddock')) {
    throw new Error('the password was lost when the game was reopened');
  }
  return 'set once, checked, salted, and kept across a restart';
});

check('the password cannot be taken over, only changed with the old one', () => {
  const store = new ProfileStore(fakeStorage());
  store.setPassword('paddock');

  // Somebody walking up to an unattended game must not be able to set a new one.
  if (store.setPassword('mine').ok) throw new Error('a second password was set over the first');
  if (!store.checkPassword('paddock')) throw new Error('the original password was lost');

  if (store.changePassword('wrong', 'chequered').ok) {
    throw new Error('the password changed without the current one');
  }
  if (store.changePassword('paddock', 'no').ok) {
    throw new Error('a too-short new password was accepted');
  }
  if (store.changePassword('paddock', 'paddock').ok) {
    throw new Error('the password was "changed" to itself');
  }

  if (!store.changePassword('paddock', 'chequered').ok) throw new Error('a proper change failed');
  if (store.checkPassword('paddock')) throw new Error('the old password still works');
  if (!store.checkPassword('chequered')) throw new Error('the new password does not work');
  return 'no takeover, no blind change, old one stops working';
});

check('renaming and deleting an account both need the password', () => {
  const store = new ProfileStore(fakeStorage());
  const avi = store.create('Avi');
  store.create('Sam');
  store.recordRace(avi.id, {
    trackId: 'austria', bestLap: 48.5, position: 1, tookFastestLap: true, practice: false,
  });

  // Before a password exists, neither is possible at all - there is nothing to check
  // against, and a check that always passes is worse than no check.
  if (store.renameProfile(avi.id, 'Avi B', '').ok) throw new Error('renamed with no password set');
  if (store.deleteProfile(avi.id, '').ok) throw new Error('deleted with no password set');
  store.setPassword('paddock');

  /* --- renaming --- */
  if (store.renameProfile(avi.id, 'Avi B', 'wrong').ok) {
    throw new Error('renamed with the wrong password');
  }
  if (store.renameProfile(avi.id, '   ', 'paddock').ok) throw new Error('renamed to nothing');
  if (store.renameProfile(avi.id, 'Sam', 'paddock').ok) {
    throw new Error('two people ended up with the same name');
  }
  if (!store.renameProfile(avi.id, 'Avi B', 'paddock').ok) throw new Error('a proper rename failed');
  if (store.get(avi.id).name !== 'Avi B') throw new Error('the new name was not kept');
  // The whole point of renaming rather than starting again.
  if (store.bestLap(avi.id, 'austria') !== 48.5) throw new Error('renaming lost their best lap');
  if (store.get(avi.id).career.wins !== 1) throw new Error('renaming lost their career record');

  /* --- deleting --- */
  if (store.deleteProfile(avi.id, 'wrong').ok) throw new Error('deleted with the wrong password');
  if (!store.get(avi.id)) throw new Error('a failed delete removed them anyway');
  if (!store.deleteProfile(avi.id, 'paddock').ok) throw new Error('a proper delete failed');
  if (store.get(avi.id)) throw new Error('the account is still there');
  if (store.list().length !== 1) throw new Error('the wrong number of accounts is left');
  return 'wrong password stops both, right password renames without losing records';
});

check('the settings panel opens on the gear and manages the account', () => {
  const store = new ProfileStore(fakeStorage());
  const avi = store.create('Avi');
  Settings.installSettings(store, { currentProfileId: () => avi.id });

  // With no password yet, the panel opens straight onto choosing one.
  Settings.openSettings();
  const boxes = () => modalRoot.countAll((e) => e.classList.contains('name-input'));
  if (!modalRoot.find((e) => e.classList.contains('settings-panel'))) {
    throw new Error('the settings panel did not open');
  }
  if (boxes() !== 2) throw new Error(`expected 2 password boxes, got ${boxes()}`);

  // While it is open, the screen underneath must not also answer the arrow keys.
  const beneath = [new FakeElement('div'), new FakeElement('div')];
  let moved = 0;
  const stopListening = makeSelectable(beneath, { columns: 2, onChoose: () => { moved++; } });
  pressKey('Enter');
  stopListening();
  if (moved) throw new Error('the screen behind the panel reacted to the keyboard');

  // Fill the password in and save it, the way somebody typing would.
  const typed = modalRoot.findAll((e) => e.classList.contains('name-input'));
  typed.forEach((box) => { box.value = 'paddock'; });
  chooseIn(modalRoot, (e) => e.classList.contains('action-card')
    && e.find((c) => c.textContent === 'Save password'));
  if (!store.hasPassword()) throw new Error('the panel did not set the password');

  // Now the three things the settings are for are all offered.
  const titles = modalRoot.findAll((e) => e.classList.contains('card-title'))
    .map((e) => e.textContent);
  for (const wanted of ['Rename account', 'Change password', 'Delete account']) {
    if (!titles.includes(wanted)) throw new Error(`no "${wanted}" in the settings`);
  }

  // Deleting asks for the password, and refuses a wrong one.
  chooseIn(modalRoot, (e) => e.classList.contains('action-card')
    && e.find((c) => c.textContent === 'Delete account'));
  modalRoot.findAll((e) => e.classList.contains('name-input'))
    .forEach((box) => { box.value = 'wrong'; });
  chooseIn(modalRoot, (e) => e.classList.contains('action-card')
    && e.find((c) => c.textContent === 'Delete for good'));
  if (!store.get(avi.id)) throw new Error('a wrong password still deleted the account');
  if (!modalRoot.find((e) => e.classList.contains('panel-error'))) {
    throw new Error('nothing on screen said the password was wrong');
  }

  // The right one goes through.
  modalRoot.findAll((e) => e.classList.contains('name-input'))
    .forEach((box) => { box.value = 'paddock'; });
  chooseIn(modalRoot, (e) => e.classList.contains('action-card')
    && e.find((c) => c.textContent === 'Delete for good'));
  if (store.get(avi.id)) throw new Error('the account was not deleted');

  // Closed again on the way out - a panel left open would silence the keyboard for
  // every screen that comes after it, here and in the game.
  pressKey('Escape');
  if (!modalRoot.classList.contains('hidden')) throw new Error('the panel would not close');
  const after = [new FakeElement('div'), new FakeElement('div')];
  let works = 0;
  const stop = makeSelectable(after, { columns: 2, onChoose: () => { works++; } });
  pressKey('Enter');
  stop();
  if (!works) throw new Error('the keyboard is still silenced after closing the panel');

  return 'password set in the panel, wrong one refused, right one deletes, closes cleanly';
});

check('the who-is-playing screen lists people and can add one', () => {
  const store = new ProfileStore(fakeStorage());
  store.create('Avi');
  store.create('Sam');

  const p = Screens.showProfileSelect(store, 0, 2, []);
  const cards = uiRoot.countAll((e) => e.classList.contains('profile-card'));
  // Two people plus the "Add player" card.
  if (cards !== 3) throw new Error(`expected 3 cards, got ${cards}`);
  const input = uiRoot.find((e) => e.classList.contains('name-input'));
  if (!input) throw new Error('no name box to type into');

  pressKey('Enter');
  return p.then((chosen) => {
    if (!chosen || !chosen.id) throw new Error('no profile came back');
    if (store.lastUsed(0)?.id !== chosen.id) throw new Error('choice not remembered');
    return `2 people listed plus Add player, picked "${chosen.name}"`;
  });
});

check('the second player cannot take the first player\'s profile', () => {
  const store = new ProfileStore(fakeStorage());
  const avi = store.create('Avi');
  store.create('Sam');

  const p = Screens.showProfileSelect(store, 1, 2, [avi.id]);
  const taken = uiRoot.countAll((e) => e.classList.contains('taken'));
  if (taken !== 1) throw new Error(`expected 1 profile marked as playing, got ${taken}`);
  pressKey('Enter');
  return p.then((chosen) => {
    if (chosen.id === avi.id) throw new Error('player 2 took player 1\'s profile');
    return `"${chosen.name}" chosen, "Avi" shown as already playing`;
  });
});

/* --------------------------- menu screens --------------------------- */

check('title screen builds and responds to Enter', () => {
  const p = Screens.showTitle('desktop');
  // 1, 2, 3 and 4 players, Championship mode, the rankings, the awards, and a way
  // back to the device screen.
  const cards = uiRoot.countAll((e) => e.classList.contains('mode-card'));
  if (cards !== 9) throw new Error(`expected 9 mode cards, got ${cards}`);
  const titles = [];
  uiRoot.countAll((e) => {
    if (e.classList.contains('card-title')) titles.push(e.textContent);
    return false;
  });
  for (const wanted of ['1 Player', '4 Players', 'Championship', 'My Driver Card', 'Rankings', 'Awards', 'Change device']) {
    if (!titles.includes(wanted)) throw new Error(`no "${wanted}" card`);
  }
  pressKey('Enter');
  return p.then((mode) => {
    if (mode !== 1) throw new Error(`expected mode 1, got ${mode}`);
  }).then(() => '1 to 4 players, awards and change device; Enter selects 1 Player');
});

check('the awards card opens the awards, not a race', () => {
  const p = Screens.showTitle('desktop');
  chooseCard((e) => e.classList.contains('mode-card')
    && e.children.some((c) => c.textContent === 'Awards'));
  return p.then((mode) => {
    if (mode !== 'awards') throw new Error(`the awards card returned "${mode}"`);
    return 'the awards card is answered separately from a player count';
  });
});

check('every player count can be chosen from the title screen', () => {
  const seen = [];
  // Walk along the row choosing each in turn, the way a player would.
  for (const want of [1, 2, 3, 4]) {
    const p = Screens.showTitle('desktop');
    chooseCard((e) => e.classList.contains('mode-card')
      && e.children.some((c) => c.textContent === (want === 1 ? '1 Player' : `${want} Players`)));
    seen.push(p);
  }
  return Promise.all(seen).then((modes) => {
    for (let i = 0; i < modes.length; i++) {
      if (modes[i] !== i + 1) throw new Error(`card ${i + 1} returned mode ${modes[i]}`);
    }
    return `1, 2, 3 and 4 players all selectable`;
  });
});

check('the awards page lists what somebody has won, with the times', () => {
  const store = new ProfileStore(fakeStorage());
  const avi = store.create('Avi');
  const sam = store.create('Sam');

  // Avi takes two records; Sam takes one off him at the second.
  store.recordRace(avi.id, {
    trackId: 'austria', laps: 3, bestLap: 48.5, position: 1, practice: false,
  });
  store.recordRace(avi.id, {
    trackId: 'monaco', laps: 3, bestLap: 61.0, position: 1, practice: false,
  });
  store.recordRace(sam.id, {
    trackId: 'monaco', laps: 3, bestLap: 59.4, position: 1, practice: false,
  });

  const p2 = Screens.showAwards(store);

  // One card per account to choose between.
  const people = uiRoot.countAll((e) => e.classList.contains('setting-option'));
  if (people !== 2) throw new Error(`expected 2 accounts to pick from, got ${people}`);

  // It opens on Avi (last used), and shows both of his, newest first.
  const shown = uiRoot.countAll((e) => e.classList.contains('award-card'));
  if (shown !== 2) throw new Error(`expected 2 awards on screen, got ${shown}`);

  // The times are on screen, which is the point of the page.
  const times = [];
  uiRoot.countAll((e) => {
    if (e.classList.contains('award-time')) times.push(e.textContent);
    return false;
  });
  if (!times.some((t) => t.includes('48.500'))) {
    throw new Error(`the austria time is missing: ${times.join(', ')}`);
  }
  // Over a minute, so it is shown as minutes and seconds - 61s reads "1:01.000".
  if (!times.some((t) => t.includes('1:01.000'))) {
    throw new Error(`the monaco time is missing: ${times.join(', ')}`);
  }

  // One that still stands and one that has been beaten, marked differently.
  const standing = uiRoot.countAll((e) => e.classList.contains('award-card')
    && e.classList.contains('standing'));
  if (standing !== 1) throw new Error(`expected 1 record still standing, got ${standing}`);

  // And an F1 picture on each one.
  const cars = uiRoot.countAll((e) => e.classList.contains('award-car'));
  if (cars < shown) throw new Error(`${cars} car pictures for ${shown} awards`);

  chooseCard((e) => e.classList.contains('action-card')
    && e.children.some((c) => c.textContent === 'Back'));
  return p2.then(() => `2 accounts, 2 awards with times, 1 still standing`);
});

check('the awards page copes with an account that has won nothing', () => {
  const store = new ProfileStore(fakeStorage());
  store.create('Nobody');
  const p2 = Screens.showAwards(store);
  if (uiRoot.countAll((e) => e.classList.contains('award-card'))) {
    throw new Error('awards were shown for somebody who has none');
  }
  if (!uiRoot.find((e) => e.classList.contains('awards-empty'))) {
    throw new Error('nothing explains why the page is empty');
  }
  chooseCard((e) => e.classList.contains('action-card')
    && e.children.some((c) => c.textContent === 'Back'));
  return p2.then(() => 'says so plainly instead of showing an empty list');
});

/* ------------------------- device and touch ------------------------- */

check('the device screen comes first and offers desktop and mobile', () => {
  const p = Screens.showDeviceSelect('desktop');
  const cards = uiRoot.countAll((e) => e.classList.contains('device-card'));
  if (cards !== 2) throw new Error(`expected 2 device cards, got ${cards}`);
  const titles = [];
  uiRoot.countAll((e) => {
    if (e.classList.contains('card-title')) titles.push(e.textContent);
    return false;
  });
  if (!titles.includes('Desktop') || !titles.includes('Mobile')) {
    throw new Error(`cards are "${titles.join('", "')}"`);
  }
  pressKey('Enter');
  return p.then((device) => {
    if (device !== 'desktop') throw new Error(`expected desktop, got "${device}"`);
    return `two devices offered: ${titles.join(', ')}`;
  });
});

check('the device screen starts on whichever device was suggested', () => {
  const p = Screens.showDeviceSelect('mobile');
  pressKey('Enter');
  return p.then((device) => {
    if (device !== 'mobile') throw new Error(`expected mobile, got "${device}"`);
    return 'a touchscreen starts highlighted on Mobile';
  });
});

check('mobile is one player and can get back to the device screen', () => {
  const p = Screens.showTitle('mobile');
  const cards = uiRoot.countAll((e) => e.classList.contains('mode-card'));
  // Start racing, Championship mode, rankings, awards, and a way back to the device
  // screen.
  if (cards !== 6) throw new Error(`expected 6 cards on mobile, got ${cards}`);
  // No two-player card: one screen, one pair of thumbs.
  let found2 = false;
  uiRoot.countAll((e) => {
    if (e.classList.contains('card-title') && /2 Players/.test(e.textContent)) found2 = true;
    return false;
  });
  if (found2) throw new Error('mobile should not offer two players');

  chooseCard((e) => e.classList.contains('mode-card')
    && e.children.some((c) => c.textContent === 'Change device'));
  return p.then((mode) => {
    if (mode !== 'device') throw new Error(`the change-device card returned "${mode}"`);
    return 'start racing, awards and change device, and no two-player option';
  });
});

/**
 * The touch controls have to produce exactly what the keyboard produces, because the
 * rest of the game cannot tell the difference and must not have to.
 */
check('touch controls read like a keyboard, and combine with one', () => {
  const input = new InputManager();

  // A stand-in for the on-screen controls: the same two methods the real ones expose.
  const stick = { value: null, camera: false };
  input.alternate = {
    read: () => stick.value,
    cameraPressed: () => { const c = stick.camera; stick.camera = false; return c; },
  };

  // Nothing touched: the keyboard still works exactly as before.
  let out = input.driveInput(0, 1);
  if (out.throttle !== 0 || out.steer !== 0) throw new Error('idle input is not neutral');

  // Dragging the stick right must steer right, the same direction D does.
  stick.value = { throttle: 0.8, brake: 0, steer: -0.6 };
  out = input.driveInput(0, 1);
  input.keyDown('d');
  const keyRight = input.driveInput(0, 1);
  input.keyUp('d');
  if (Math.sign(out.steer) !== Math.sign(keyRight.steer)) {
    throw new Error(`stick right steers ${out.steer}, D steers ${keyRight.steer} - opposite ways`);
  }
  if (Math.abs(out.throttle - 0.8) > 1e-9) throw new Error('throttle did not come through');

  // Holding the accelerator button as well must not exceed full throttle.
  stick.value = { throttle: 1, brake: 0, steer: 1.4 };
  out = input.driveInput(0, 1);
  if (out.throttle > 1 || out.steer > 1) throw new Error('touch input was not clamped');

  // The camera button is edge-triggered, exactly like the key.
  stick.camera = true;
  if (!input.cameraPressed(0, 1)) throw new Error('camera button did nothing');
  if (input.cameraPressed(0, 1)) throw new Error('camera button repeated while held');

  // Player 2 never gets the touch controls - mobile is one player.
  stick.value = { throttle: 1, brake: 0, steer: 1 };
  const p2 = input.driveInput(1, 2);
  if (p2.throttle !== 0) throw new Error('touch input leaked into player 2');

  return 'stick and buttons match the keyboard, clamp correctly, and stay with player 1';
});

check('driver select excludes an already-taken driver', () => {
  const p = Screens.showDriverSelect(1, ['verstappen'], 2);
  const taken = uiRoot.countAll((e) => e.classList.contains('taken'));
  const selectable = uiRoot.countAll((e) => e.classList.contains('driver-card'))
    - taken;
  if (taken !== 1) throw new Error(`expected 1 taken driver, got ${taken}`);
  if (selectable !== FIELD - 1) throw new Error(`expected ${FIELD - 1} selectable, got ${selectable}`);
  // Focus starts on the steering row, so step down into the drivers before choosing.
  pressKey('ArrowDown');
  pressKey('Enter');
  return p.then((choice) => {
    if (choice.driverId === 'verstappen') throw new Error('picked a taken driver');
    if (!choice.steering) throw new Error('no steering setting came back');
  }).then(() => '13 selectable, 1 marked taken');
});

/**
 * The steering sensitivity control lives on the driver screen. Choosing a level must
 * set it WITHOUT confirming and starting the race, and the choice must come back
 * with the driver so it can be applied to that player's car.
 */
check('steering sensitivity can be set on the driver screen', () => {
  const p = Screens.showDriverSelect(0, [], 1);

  const optionCount = uiRoot.countAll((e) => e.classList.contains('setting-option')
    && !e.classList.contains('penalty-option'));
  if (optionCount !== STEERING_LEVELS.length) {
    throw new Error(`expected ${STEERING_LEVELS.length} steering options, got ${optionCount}`);
  }
  const chosenCount = () => uiRoot.countAll((e) => e.classList.contains('chosen'));
  if (chosenCount() !== 1) throw new Error(`expected exactly 1 chosen, got ${chosenCount()}`);

  // Move along the steering row and pick a different level. The screen must stay up.
  pressKey('ArrowRight');
  pressKey('Enter');
  if (chosenCount() !== 1) throw new Error('choosing a level left more than one marked');
  const stillOpen = uiRoot.countAll((e) => e.classList.contains('driver-card')) > 0;
  if (!stillOpen) throw new Error('choosing a steering level closed the screen');

  // Now pick a driver, which should confirm.
  pressKey('ArrowDown');
  pressKey('Enter');
  return p.then((choice) => {
    const level = STEERING_LEVELS.find((l) => l.id === choice.steering);
    if (!level) throw new Error(`unknown steering level "${choice.steering}"`);
    // And the levels must actually change the car. Going up the scale the wheel
    // winds on faster while the safety net - stability and rear grip - is withdrawn.
    const calm = playerAssist('very-calm');
    const sharp = playerAssist('very-sharp');
    if (!(sharp.steerRate > calm.steerRate)) throw new Error('steer rate does not increase');
    if (!(sharp.stabilityControl < calm.stabilityControl)) {
      throw new Error('stability does not decrease toward the sharp end');
    }
    if (!(sharp.rearGrip < calm.rearGrip)) {
      throw new Error('rear grip bias does not decrease toward the sharp end');
    }
    // And every level must be monotonic, so the scale reads sensibly.
    for (let i = 1; i < STEERING_LEVELS.length; i++) {
      const a = playerAssist(STEERING_LEVELS[i - 1].id);
      const b = playerAssist(STEERING_LEVELS[i].id);
      if (b.steerRate <= a.steerRate || b.stabilityControl >= a.stabilityControl) {
        throw new Error(`levels out of order at "${STEERING_LEVELS[i].name}"`);
      }
    }
    return `${STEERING_LEVELS.length} levels, picked "${level.name}", `
      + `rate ${calm.steerRate}..${sharp.steerRate}, `
      + `stability ${calm.stabilityControl}..${sharp.stabilityControl}`;
  });
});

check('circuit select offers all 13 circuits and the race lengths', () => {
  const p = Screens.showTrackSelect();
  const thumbs = uiRoot.countAll((e) => e.classList.contains('track-thumb'));
  if (thumbs !== TRACKS.length) {
    throw new Error(`expected ${TRACKS.length} thumbnails, got ${thumbs}`);
  }
  if (TRACKS.length !== 13) throw new Error(`expected 13 circuits, found ${TRACKS.length}`);

  const lengths = uiRoot.countAll((e) => e.classList.contains('setting-option')
    && !e.classList.contains('event-time') && !e.classList.contains('qualifying-option'));
  if (lengths !== RACE_LENGTHS.length) {
    throw new Error(`expected ${RACE_LENGTHS.length} race lengths, got ${lengths}`);
  }
  // Choosing a length must set it without starting the race.
  pressKey('Enter');
  if (uiRoot.countAll((e) => e.classList.contains('track-thumb')) !== TRACKS.length) {
    throw new Error('choosing a race length closed the screen');
  }
  // Step past the length and event-time rows into the circuits, then pick one.
  chooseCard((e) => e.classList.contains('track-card'));
  return p.then((choice) => {
    if (!choice.trackId) throw new Error('no circuit came back');
    if (!RACE_LENGTHS.some((r) => r.laps === choice.laps)) {
      throw new Error(`bad race length ${choice.laps}`);
    }
    return `${thumbs} circuits, ${lengths} lengths, chose ${choice.trackId} over ${choice.laps} laps`;
  });
});

/**
 * Practice: one lap, alone on the circuit, for learning it. The grid code has to
 * cope with a field of one - it previously left a hole in the grid and crashed.
 */
check('practice is one lap with the circuit to yourself', () => {
  const notes = [];
  for (const mode of [1, 2]) {
    const players = mode === 1
      ? [{ driverId: 'verstappen' }]
      : [{ driverId: 'verstappen' }, { driverId: 'leclerc' }];
    const race = new RaceState(track, { mode, laps: 1, players, onEvent: () => {} });

    if (!race.practice) throw new Error('practice flag not set');
    if (race.laps !== 1) throw new Error(`practice is ${race.laps} laps, expected 1`);
    if (race.hasPitStops) throw new Error('practice should have no pit stops');
    for (const car of race.cars) {
      if (car.pitPlan.length) throw new Error('a practice lap planned a pit stop');
    }
    if (race.cars.length !== mode) {
      throw new Error(`${mode}-player practice has ${race.cars.length} cars, expected ${mode}`);
    }
    if (race.cars.some((c) => !c.isPlayer)) throw new Error('practice has AI cars in it');
    if (race.grid.some((c) => !c)) throw new Error('practice grid has a hole in it');

    // And it must actually run to the flag.
    for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);
    let t = 0;
    while (race.phase !== PHASE.FINISHED && t < 400) {
      const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
      race.step(PHYSICS_DT, inputs);
      t += PHYSICS_DT;
    }
    if (race.phase !== PHASE.FINISHED) throw new Error('practice lap never finished');
    if (race.results().length !== mode) throw new Error('results do not match the field');
    notes.push(`${mode}P: ${race.cars.length} car(s), ${race.results()[0].totalTime.toFixed(1)}s`);
  }
  return notes.join(', ');
});

/**
 * The compulsory tyre change (spec addition): 5 laps has no stop, 7 laps stops on
 * lap 6, 10 laps stops on lap 5 - and every car must take it exactly once.
 */
/**
 * The seven figures, checked as what they are: how long each team's crew take over a
 * stop. Written out here in full rather than read off the team data, so quietly
 * editing a number fails loudly.
 */
check('each team takes its own time over a pit stop', () => {
  const asked = {
    mclaren: 3.55, ferrari: 3.50, redbull: 3.08, haas: 3.08,
    alpine: 2.92, mercedes: 2.92, racingbull: 2.50,
    astonmartin: 5.13, williams: 4.86, cadillac: 4.80, audi: 3.90,
  };
  for (const [id, seconds] of Object.entries(asked)) {
    const team = TEAMS.find((t) => t.id === id);
    if (!team) throw new Error(`no team called ${id}`);
    if (Math.abs(stopSecondsFor(team) - seconds) > 1e-9) {
      throw new Error(`${id} takes ${stopSecondsFor(team)}s, expected ${seconds}s`);
    }
  }
  if (TEAMS.some((t) => typeof t.pitStopSeconds !== 'number')) {
    throw new Error('a team has no pit stop time');
  }
  // A team nobody has timed still gets a sensible figure rather than a zero-second
  // stop, which would be a free tyre change.
  if (stopSecondsFor(undefined) !== DEFAULT_STOP_SECONDS || DEFAULT_STOP_SECONDS <= 0) {
    throw new Error('an unknown team gets no sensible stop time');
  }

  const { fastest, slowest } = stopSecondsRange();
  if (fastest !== 2.50 || slowest !== 5.13) {
    throw new Error(`the range is ${fastest}-${slowest}, expected 2.50-5.13`);
  }

  /* --- and the race really does hold each car for its own team's time --- */
  const race = new RaceState(track, {
    mode: 1, laps: 10, players: [{ driverId: 'verstappen' }], onEvent: () => {},
  });
  for (const car of race.cars) {
    const wanted = asked[car.team.id];
    if (Math.abs(car.pitStopSeconds - wanted) > 1e-9) {
      throw new Error(`${car.driver.code} (${car.team.id}) is held ${car.pitStopSeconds}s, `
        + `expected ${wanted}s`);
    }
  }
  return Object.entries(asked)
    .map(([id, sec]) => `${TEAMS.find((t) => t.id === id).short} ${sec.toFixed(2)}s`)
    .join(' · ');
});

/**
 * A stop being quicker has to actually WIN something, or the seven figures are
 * decoration. Two cars held for their own team's time, and the quicker crew gets
 * their car away first by the difference between them.
 */
check('a quicker crew gets the car away sooner', () => {
  const quick = TEAMS.find((t) => t.id === 'racingbull');    // 2.50s
  const slow = TEAMS.find((t) => t.id === 'mclaren');        // 3.55s
  const gap = stopSecondsFor(slow) - stopSecondsFor(quick);
  if (Math.abs(gap - 1.05) > 1e-9) throw new Error(`the spread is ${gap}s, expected 1.05s`);

  // Run the stop itself: hold each car and count down at the fixed timestep.
  const held = (team) => {
    const seconds = stopSecondsFor(team);
    let timer = seconds;
    let steps = 0;
    while (timer > 0) { timer -= PHYSICS_DT; steps++; }
    return steps * PHYSICS_DT;
  };
  const quickHeld = held(quick);
  const slowHeld = held(slow);
  if (slowHeld - quickHeld < 1.0) {
    throw new Error(`the slow crew only cost ${(slowHeld - quickHeld).toFixed(2)}s`);
  }
  return `${stopSecondsFor(quick).toFixed(2)}s against ${stopSecondsFor(slow).toFixed(2)}s: `
    + `${gap.toFixed(2)}s a stop`;
});

/**
 * How MANY stops is a race matter, not a team one: whatever the race asks for, every
 * car in it does the same. Nobody wins a place because the strategy gave them a
 * spare stop.
 */
check('every car in a race makes the same number of pit stops', () => {
  const notes = [];
  for (const option of RACE_LENGTHS) {
    const wanted = stopsForRace(option.laps, option.stops);

    // Asked of the strategy directly, for every team...
    for (const team of TEAMS) {
      const plan = planPitStops(team, option.laps, option.stops);
      if (plan.length !== wanted) {
        throw new Error(`over ${option.laps} laps ${team.short} plans ${plan.length} `
          + `stops, not ${wanted}`);
      }
    }

    // ...and of a real race, where the field is actually built.
    const race = new RaceState(track, {
      mode: 1, laps: option.laps, players: [{ driverId: 'verstappen' }], onEvent: () => {},
    });
    const counts = new Set(race.cars.map((c) => c.pitPlan.length));
    if (counts.size !== 1) {
      throw new Error(`${option.laps} laps: the field plans ${[...counts].sort().join(' and ')} stops`);
    }
    const planned = [...counts][0];
    if (planned !== wanted) {
      throw new Error(`${option.laps} laps: the field plans ${planned}, expected ${wanted}`);
    }
    notes.push(`${option.laps} laps: ${wanted} each`);
  }
  return notes.join(' · ');
});

check('stop laps are legal, in order, and the same for every team', () => {
  /* No race stops more times than it has laps to run between them, the laps are
   * always in order, and no two land on the same lap. */
  for (const laps of [1, 2, 3, 5, 7, 10]) {
    for (const wanted of [0, 1, 2, 3]) {
      for (const team of TEAMS) {
        const plan = planPitStops(team, laps, wanted);
        if (plan.length > maxStops(laps)) throw new Error(`${plan.length} stops in ${laps} laps`);
        if (new Set(plan).size !== plan.length) throw new Error(`two stops on one lap: ${plan}`);
        for (const lap of plan) {
          // Never the opening lap: the pit entry is metres past the start line, and a
          // car booked in on lap one would pit before it had raced anybody.
          if (lap < FIRST_STOP_LAP || lap > laps - 1) {
            throw new Error(`stop on lap ${lap} of ${laps}`);
          }
        }
        if (plan.some((lap, i) => i && lap <= plan[i - 1])) {
          throw new Error(`stops out of order: ${plan}`);
        }
      }
    }
  }

  /* The whole field pits on the same laps. Which team you drive for decides how
   * quick your stop is, never when you take it - so nobody is handed an easier set
   * of laps than anybody else. */
  for (const laps of [3, 5, 7, 10]) {
    for (const wanted of [1, 2, 3]) {
      const plans = new Set(TEAMS.map((t) => planPitStops(t, laps, wanted).join(',')));
      if (plans.size !== 1) {
        throw new Error(`over ${laps} laps the teams pit on different laps: `
          + `${[...plans].join(' / ')}`);
      }
    }
  }

  // And in a real race, every car on the grid has the identical plan.
  const race = new RaceState(track, {
    mode: 1, laps: 10, players: [{ driverId: 'verstappen' }], onEvent: () => {},
  });
  const onGrid = new Set(race.cars.map((c) => c.pitPlan.join(',')));
  if (onGrid.size !== 1) {
    throw new Error(`the grid is on ${onGrid.size} different plans: ${[...onGrid].join(' / ')}`);
  }

  // Reported from the real race lengths, so the message says what actually happens
  // rather than what a made-up stop count would.
  return `every team alike · ${RACE_LENGTHS.filter((o) => !o.practice)
    .map((o) => `${o.laps} laps [${planPitStops(TEAMS[0], o.laps, o.stops).join(',') || 'none'}]`)
    .join(' · ')}`;
});

check('pit stops happen on the right lap, for every car', () => {
  const notes = [];
  for (const option of RACE_LENGTHS) {
    const race = new RaceState(track, {
      mode: 1, laps: option.laps,
      players: [{ driverId: 'verstappen' }],
      onEvent: () => {},
    });
    if (race.laps !== option.laps) throw new Error(`race length not applied`);
    if (race.hasPitStops !== !!option.stops) {
      throw new Error(`${option.laps} laps: hasPitStops is ${race.hasPitStops}`);
    }
    for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

    let t = 0;
    while (race.phase !== PHASE.FINISHED && t < 900) {
      const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
      race.step(PHYSICS_DT, inputs);
      t += PHYSICS_DT;
    }
    if (race.phase !== PHASE.FINISHED) throw new Error(`${option.laps}-lap race never finished`);

    /* Every car makes the stops IT planned - no more, and no fewer unless the flag
     * caught it out. The plan is its team's, so the counts differ across the field,
     * which is the whole change: there is no one number to check against any more. */
    let stillInPits = 0;
    let made = 0;
    for (const car of race.cars) {
      if (car.pitStops > car.pitPlan.length) {
        throw new Error(`${option.laps} laps: ${car.driver.code} made ${car.pitStops} `
          + `stops but planned only ${car.pitPlan.length}`);
      }
      // A car may still be IN the pit lane when the flag falls - the race ends with
      // the winner, and a stop is a big slice of a short race. What must never happen
      // is a car left stuck there with a stop unfinished.
      if (car.pitState) stillInPits++;
      made += car.pitStops;
    }

    if (option.stops) {
      // The leader ran the whole distance, so it should have served its whole plan.
      const leader = race.finishOrder[0] || race.order[0];
      if (leader.pitStops !== leader.pitPlan.length) {
        throw new Error(`${option.laps} laps: the winner ${leader.driver.code} served `
          + `${leader.pitStops} of ${leader.pitPlan.length} planned stops`);
      }
      if (!made) throw new Error(`${option.laps} laps: nobody stopped at all`);
    } else if (made) {
      throw new Error(`${option.laps} laps: ${made} stops in a race with none planned`);
    }

    const planned = race.cars.map((c) => c.pitPlan.length);
    notes.push(`${option.laps} laps: ${Math.min(...planned)}-${Math.max(...planned)} stops planned`
      + (stillInPits ? ` (${stillInPits} still in the lane at the flag)` : ''));
  }
  return notes.join(', ');
});

/**
 * Runs one car up to and through its stop, driving it with whatever `inputs` says,
 * and reports what happened in the lane.
 *
 * @param steerKey the steering command to hold down while in the pit lane
 */
function pitRun(steerKey = 0) {
  const race = new RaceState(track, {
    mode: 1, laps: 3, players: [{ driverId: 'verstappen' }], onEvent: () => {},
  });
  const pit = track.pit;
  const me = race.players[0];
  /* Pin this car to exactly one stop, on a known lap. How many stops a team makes is
   * its own business and is checked elsewhere; what is being measured here is the pit
   * LANE, and a car that rolled a zero-stop strategy would give this nothing to
   * measure at all. */
  me.pitPlan = [2];
  // Everybody is driven by the AI; the human's steering is replaced in the lane only,
  // so the car gets there the same way every time and only the lane differs.
  for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

  /* Two windows, because they answer different questions.
   *
   * `lane` is any moment the car is genuinely between the two white lines, which is
   * where the speed limit and the walls have to hold.
   *
   * `free` is the narrower stretch where the LINE is the driver's: running down the
   * fast lane, before the last few car-lengths into the box where the game takes the
   * steering back so the car always arrives on its mark. Measuring the steering
   * anywhere else would be measuring that hand-over instead. */
  const lane = { topSpeed: 0, samples: 0 };
  const free = { minLateral: Infinity, maxLateral: -Infinity, samples: 0 };
  let atBox = null;
  let t = 0;
  while (race.phase !== PHASE.FINISHED && t < 900) {
    const inputs = race.players.map((p) => {
      const drive = p.ai.update(PHYSICS_DT, race.cars, race);
      // Only inside the lane. On the approach the car is still out on the circuit,
      // where holding a steering key down would simply drive it off the road.
      const inLane = p.pitState && p.pitState !== 'approach';
      return inLane ? { ...drive, steer: steerKey } : drive;
    });
    race.step(PHYSICS_DT, inputs);
    t += PHYSICS_DT;

    const between = me.loc.lateral < -pit.innerEdge && me.loc.lateral > -pit.outerEdge;
    if (me.pitState && me.pitState !== 'stopped' && between) {
      lane.topSpeed = Math.max(lane.topSpeed, me.vehicle.speed);
      lane.samples++;

      /* The stretches where the line really is the driver's, and nothing else is
       * moving the car across the lane: settled in after the entry and not yet
       * being drawn onto the box, or back out in the fast lane after the stop and
       * not yet crossing to the exit. Measuring during either crossing would be
       * measuring the crossing. */
      const toBox = track.deltaS(me.loc.s, track.pitBoxFor(me.index));
      const pastEntry = track.deltaS(pit.entryS, me.loc.s);
      const toExit = track.deltaS(me.loc.s, pit.exitS);
      const settledIn = me.pitState === 'entering' && pastEntry > 45 && toBox > 40;
      const settledOut = me.pitState === 'leaving' && -toBox > 40 && toExit > 60;
      if (settledIn || settledOut) {
        free.minLateral = Math.min(free.minLateral, me.loc.lateral);
        free.maxLateral = Math.max(free.maxLateral, me.loc.lateral);
        free.samples++;
      }
    }
    /* Where the car SITS while the crew work, not where it first came to rest. A car
     * that has queued down the lane can stop a moment short of its mark and is then
     * eased onto it; what matters is that it spends the stop on the mark with the
     * crew around it. */
    if (me.pitState === 'stopped') atBox = { lateral: me.loc.lateral, s: me.loc.s };
  }
  return { race, me, pit, lane, free, atBox };
}

/**
 * The whole point of the rebuilt pit lane: the driver picks the line, and only the
 * line. A stop that could be missed by steering, or a limiter that could be beaten
 * by holding the throttle, would both be new ways to lose a race to a bug.
 */
check('the pit lane can be steered, but not driven faster or missed', () => {
  const { me, pit, lane, free, atBox } = pitRun(0);
  if (!lane.samples) throw new Error('the car never ran down the pit lane');
  if (!free.samples) throw new Error('the car never ran the free part of the fast lane');
  if (!me.hasPitted || me.pitStops !== 1) throw new Error('the stop never happened');
  if (!atBox) throw new Error('the car never came to a stop in its box');

  // Held under the limiter the whole way down the lane, whatever the driver asks of
  // it - the AI here is on full throttle the entire time.
  if (lane.topSpeed > pit.speedLimit + 1) {
    throw new Error(`${lane.topSpeed.toFixed(1)} m/s in the lane, limit ${pit.speedLimit}`);
  }
  // It stopped on its own mark, out in the working lane rather than the fast lane.
  const off = Math.abs(atBox.lateral - pit.boxLateral);
  if (off > 1.5) throw new Error(`stopped ${off.toFixed(2)} m off its box`);

  return `limited to ${lane.topSpeed.toFixed(1)} m/s, stopped ${off.toFixed(2)} m off the mark`;
});

/**
 * The regression this exists for: the pit-lane steering was inverted, so left moved
 * the car right. The sign it depends on is easy to reason about backwards - track
 * `lateral` counts up to the driver's LEFT - so it is pinned down by driving rather
 * than by argument, in the same direction the player's own key means.
 */
check('steering left in the pit lane moves the car left, as it does on the track', () => {
  const input = new InputManager();
  input.keyDown('ArrowLeft');
  const leftCommand = input.driveInput(0, 1).steer;
  input.keyUp('ArrowLeft');
  input.keyDown('ArrowRight');
  const rightCommand = input.driveInput(0, 1).steer;
  if (leftCommand <= 0 || rightCommand >= 0) {
    throw new Error(`unexpected key mapping: left ${leftCommand}, right ${rightCommand}`);
  }
  const pit = track.pit;

  /* Asked of the code that decides the line, rather than of a whole race. Three races
   * with three different steering inputs cannot answer this: cars are shoved about by
   * contact and by queueing for the boxes, which moves them across the lane by metres
   * for reasons that have nothing to do with the key being held. This is the actual
   * contract, and it answers the same every time. */
  const race = new RaceState(track, {
    mode: 1, laps: 3, players: [{ driverId: 'verstappen' }], onEvent: () => {},
  });
  const car = race.players[0];
  car.pitState = 'entering';

  // Far enough from its own box that the line is entirely the driver's.
  const FAR_FROM_BOX = 200;
  const hold = (steer, seconds) => {
    car.pitOffset = 0;
    let aim = 0;
    for (let i = 0; i < seconds * 120; i++) {
      aim = race.pitLine(car, 1 / 120, { steer }, FAR_FROM_BOX);
    }
    return aim;
  };

  const middle = hold(0, 1);
  const left = hold(leftCommand, 1.5);
  const right = hold(rightCommand, 1.5);

  if (Math.abs(middle - pit.lateral) > 0.001) {
    throw new Error(`with nobody steering the car should sit in the middle of the fast `
      + `lane (${middle.toFixed(2)}, expected ${pit.lateral.toFixed(2)})`);
  }
  // On the circuit, holding left takes a car to a HIGHER lateral - see Track.locate.
  // The pit lane has to agree, or the same key means two things in one race.
  if (left <= middle) {
    throw new Error(`holding left aimed at ${left.toFixed(2)}, not left of ${middle.toFixed(2)}`);
  }
  if (right >= middle) {
    throw new Error(`holding right aimed at ${right.toFixed(2)}, not right of ${middle.toFixed(2)}`);
  }
  // And the lane holds them: a steering key must never aim a car out onto the
  // circuit or into the boxes, however long it is held.
  if (left > -pit.innerEdge || right < -pit.fastEdge) {
    throw new Error(`steered out of the fast lane (${right.toFixed(2)}..${left.toFixed(2)})`);
  }

  const moved = left - right;
  if (moved < 1.5) throw new Error(`only ${moved.toFixed(2)} m of steering across the lane`);
  return `${moved.toFixed(1)} m across the fast lane, left to +lateral and right to -lateral`;
});

check('results screen lists all 18 cars with every required stat', () => {
  const p = Screens.showResults(race, track, { canReplay: true });
  const rows = uiRoot.countAll((e) => e.classList.contains('results-row')) - 1; // minus header
  if (rows !== FIELD) throw new Error(`expected ${FIELD} result rows, got ${rows}`);
  for (const cls of ['c-time', 'c-lap', 'c-avg', 'c-top', 'c-ot', 'c-spin']) {
    if (!uiRoot.countAll((e) => e.classList.contains(cls))) {
      throw new Error(`results screen is missing the ${cls} column`);
    }
  }
  pressKey('Enter');
  return p.then((a) => `14 rows, action "${a}"`);
});

/**
 * Regression guard for a misleading result: the race stops the moment the leader
 * crosses the line, so almost everybody is still on their final lap when it does.
 * Comparing lap counters therefore called a car five seconds behind "+1 lap".
 * Being a lap down has to be measured in metres.
 */
check('a car just behind the leader is not shown as a lap down', () => {
  const rows = race.results();
  const leader = rows[0];
  if (leader.lapsDown !== 0) throw new Error('the winner cannot be a lap down');

  const close = rows.filter((r) => r.position > 1
    && r.totalTime - leader.totalTime < track.length / 60);
  if (!close.length) throw new Error('no car finished within a lap of the winner to check');
  for (const r of close) {
    if (r.lapsDown !== 0) {
      throw new Error(`${r.driver.code} finished `
        + `${(r.totalTime - leader.totalTime).toFixed(1)}s behind but reads as `
        + `${r.lapsDown} lap(s) down`);
    }
  }

  // And a car genuinely a lap behind must still be reported as such. Measured on the
  // frozen classification distance, the same figure the display uses - a finished car
  // carries on driving, so its live progress is not comparable with anyone else's.
  const behind = rows.find((r) => r.distance < leader.distance - track.length);
  if (behind && behind.lapsDown < 1) {
    throw new Error(`${behind.driver.code} is over a lap behind but reads as ${behind.lapsDown}`);
  }

  const lapped = rows.filter((r) => r.lapsDown >= 1).length;
  return `${close.length} car(s) within a lap read as on the lead lap, ${lapped} genuinely lapped`;
});

/* ------------------------ prizes and custom drivers ------------------ */

/** Builds a made-up race result: driver ids in finishing order. */
function finishingOrder(order) {
  return order.map((driverId, i) => ({ driverId, position: i + 1 }));
}

/** The 14 driver ids, in team order. */
const ALL_DRIVER_IDS = allEntries().map((e) => e.driver.id);

/**
 * The prices themselves, checked against the numbers as given rather than against
 * whatever the table happens to say. A points table is exactly the kind of thing that
 * gets quietly edited, so the figures are written out here in full.
 */
check('a podium pays by race length: 5, 7, 10 and 20 points', () => {
  const asked = { 3: 5, 5: 7, 7: 10, 10: 20 };
  for (const [laps, points] of Object.entries(asked)) {
    if (podiumPointsFor(Number(laps)) !== points) {
      throw new Error(`a ${laps}-lap podium pays ${podiumPointsFor(Number(laps))}, `
        + `expected ${points}`);
    }
  }
  // Every race length the game actually offers has a price.
  for (const option of RACE_LENGTHS) {
    if (option.practice) continue;
    if (!(option.laps in PODIUM_POINTS_BY_LAPS)) {
      throw new Error(`the ${option.laps}-lap race has no points value`);
    }
  }
  // A length nobody has priced still pays something rather than nothing.
  if (podiumPointsFor(99) <= 0) throw new Error('an unknown length pays nothing at all');

  /* --- and the store hands out those exact numbers --- */
  for (const [laps, points] of Object.entries(asked)) {
    const store = new ProfileStore(fakeStorage());
    const p = store.create('Avi');
    const out = store.recordRace(p.id, {
      trackId: 'austria', laps: Number(laps), bestLap: 50, position: 2, practice: false,
    });
    if (out.prizeGained !== points) {
      throw new Error(`a podium in a ${laps}-lap race paid ${out.prizeGained}, `
        + `expected ${points}`);
    }
    if (store.prizePoints(p.id) !== points) throw new Error('the total did not follow');

    // Off the podium pays nothing however long the race was.
    const missed = store.recordRace(p.id, {
      trackId: 'austria', laps: Number(laps), bestLap: 50, position: 4, practice: false,
    });
    if (missed.prizeGained !== 0) throw new Error(`4th in a ${laps}-lap race paid out`);
  }

  // The longest race is worth four times the shortest, which is the whole point of
  // pricing them differently at all.
  if (podiumPointsFor(10) <= podiumPointsFor(3)) {
    throw new Error('a ten-lap race is not worth more than a three-lap one');
  }
  return '3 laps → 5, 5 → 7, 7 → 10, 10 → 20, and nothing off the podium';
});

/**
 * Track records and the achievements that come with them.
 *
 * The rule worth guarding: an achievement records something that HAPPENED, so it is
 * never taken away. Somebody beating your record later gets their own; yours stays,
 * with the time you set and the day you set it, because you really did hold it.
 */
check('a record time earns an achievement naming the circuit and the time', () => {
  const store = new ProfileStore(fakeStorage());
  const avi = store.create('Avi');

  if (store.trackRecord('austria')) throw new Error('a fresh computer has a record already');

  const first = store.recordRace(avi.id, {
    trackId: 'austria', laps: 3, bestLap: 50.0, position: 1, practice: false,
  });
  if (!first.achievement) throw new Error('the first lap of a circuit set no record');
  if (first.achievement.trackId !== 'austria') {
    throw new Error(`the achievement names ${first.achievement.trackId}`);
  }
  if (first.achievement.time !== 50.0) {
    throw new Error(`it records ${first.achievement.time}s, not the 50s that was done`);
  }
  if (first.achievement.previous !== null) throw new Error('the first record beat somebody');
  if (store.trackRecord('austria').time !== 50.0) throw new Error('the record was not stored');
  if (store.achievements(avi.id).length !== 1) throw new Error('the achievement was not kept');

  // A slower lap changes nothing at all.
  const slower = store.recordRace(avi.id, {
    trackId: 'austria', laps: 3, bestLap: 51.5, position: 1, practice: false,
  });
  if (slower.achievement) throw new Error('a slower lap earned a record');
  if (store.achievements(avi.id).length !== 1) throw new Error('a slower lap added an achievement');
  if (store.trackRecord('austria').time !== 50.0) throw new Error('a slower lap took the record');

  // A different circuit keeps its own record.
  const monaco = store.recordRace(avi.id, {
    trackId: 'monaco', laps: 3, bestLap: 61.2, position: 1, practice: false,
  });
  if (!monaco.achievement) throw new Error('a new circuit set no record');
  if (store.trackRecord('monaco').time !== 61.2) throw new Error('circuits share one record');
  if (store.trackRecord('austria').time !== 50.0) throw new Error('one circuit overwrote another');

  return `records kept per circuit, ${store.achievements(avi.id).length} achievements earned`;
});

/**
 * Records that were already held before achievements existed.
 *
 * Best laps have been saved since the beginning; records and achievements are new.
 * Somebody who has held the fastest lap at a circuit for months must not open the
 * game after the update and be told they have never taken one.
 */
check('records already held before achievements existed are credited', () => {
  const storage = fakeStorage();

  /* A save from before any of this: two people with best laps, no records and no
   * achievements anywhere. Written by hand, because that is exactly what is sitting
   * in somebody's browser right now. */
  const old = {
    version: 1,
    lastUsed: [null, null],
    profiles: [
      {
        id: 'pold1', name: 'Avi', created: 1000,
        settings: { steering: null, driverId: null, laps: null },
        bestLaps: { austria: 48.5, monaco: 61.0 },
        career: { races: 4, wins: 1, podiums: 2, fastestLaps: 1, bestFinish: 1 },
      },
      {
        id: 'pold2', name: 'Sam', created: 2000,
        settings: { steering: null, driverId: null, laps: null },
        bestLaps: { austria: 47.2, italy: 70.4 },
        career: { races: 3, wins: 0, podiums: 1, fastestLaps: 0, bestFinish: 2 },
      },
    ],
  };
  storage.setItem('apex-grand-prix.profiles', JSON.stringify(old));

  const store = new ProfileStore(storage);
  const avi = store.list().find((x) => x.name === 'Avi');
  const sam = store.list().find((x) => x.name === 'Sam');

  // The fastest saved lap at each circuit becomes that circuit's record.
  if (store.trackRecord('austria').time !== 47.2) throw new Error('austria record is wrong');
  if (store.trackRecord('austria').profileId !== sam.id) {
    throw new Error('the wrong person holds austria');
  }
  if (store.trackRecord('monaco').time !== 61.0) throw new Error('monaco was not backfilled');
  if (store.trackRecord('italy').time !== 70.4) throw new Error('italy was not backfilled');

  // And its holder is credited with it.
  const samWon = store.achievements(sam.id);
  const aviWon = store.achievements(avi.id);
  if (samWon.length !== 2) throw new Error(`Sam credited with ${samWon.length}, expected 2`);
  if (aviWon.length !== 1) throw new Error(`Avi credited with ${aviWon.length}, expected 1`);
  if (!aviWon.every((a) => a.trackId === 'monaco')) {
    throw new Error('Avi was credited with a circuit they are not fastest at');
  }
  // Avi's 48.5 at austria is beaten by Sam's 47.2, so it earns nothing - only the
  // standing holder is credited, because that is all the saved data proves.
  if (samWon.some((a) => a.time !== 47.2 && a.time !== 70.4)) {
    throw new Error('a backfilled time does not match the saved best lap');
  }
  // Marked as reconstructed rather than watched happening.
  if (!samWon.every((a) => a.backfilled)) throw new Error('backfilled records are not flagged');

  /* --- and it only ever happens once --- */
  const reopened = new ProfileStore(storage);
  const samAgain = reopened.list().find((x) => x.name === 'Sam');
  if (reopened.achievements(samAgain.id).length !== 2) {
    throw new Error(`reopening credited Sam again: ${reopened.achievements(samAgain.id).length}`);
  }
  const third = new ProfileStore(storage);
  const samThird = third.list().find((x) => x.name === 'Sam');
  if (third.achievements(samThird.id).length !== 2) throw new Error('a third open duplicated them');

  /* --- a record earned normally afterwards still works --- */
  const beaten = third.recordRace(samThird.id, {
    trackId: 'monaco', laps: 3, bestLap: 59.9, position: 1, practice: false,
  });
  if (!beaten.achievement) throw new Error('beating a backfilled record earned nothing');
  if (beaten.achievement.previous?.name !== 'Avi') {
    throw new Error('beating a backfilled record does not name who held it');
  }
  const aviThird = third.list().find((x) => x.name === 'Avi');
  if (third.achievements(aviThird.id).length !== 1) {
    throw new Error('the backfilled achievement was taken away when it was beaten');
  }

  return `Sam credited with 2 standing records, Avi with 1, once only`;
});

check('beating a record leaves the old achievement standing, and pays a new one', () => {
  const storage = fakeStorage();
  const store = new ProfileStore(storage);
  const avi = store.create('Avi');
  const sam = store.create('Sam');

  store.recordRace(avi.id, {
    trackId: 'austria', laps: 3, bestLap: 50.0, position: 1, practice: false,
  });

  /* --- somebody else takes it --- */
  const stolen = store.recordRace(sam.id, {
    trackId: 'austria', laps: 3, bestLap: 48.4, position: 1, practice: false,
  });
  if (!stolen.achievement) throw new Error('beating the record earned nothing');
  if (stolen.achievement.previous?.name !== 'Avi') {
    throw new Error('the new achievement does not say whose record was beaten');
  }
  if (stolen.achievement.previous.own) throw new Error('another persons record is marked as own');

  // Avi keeps theirs, untouched.
  const aviHas = store.achievements(avi.id);
  if (aviHas.length !== 1) throw new Error(`Avi now has ${aviHas.length} achievements`);
  if (aviHas[0].time !== 50.0) throw new Error('the old achievement was rewritten');
  if (store.trackRecord('austria').name !== 'Sam') throw new Error('the record did not change hands');

  /* --- and beating your OWN record pays again --- */
  const again = store.recordRace(sam.id, {
    trackId: 'austria', laps: 3, bestLap: 47.1, position: 1, practice: false,
  });
  if (!again.achievement) throw new Error('beating your own record earned nothing');
  if (!again.achievement.previous?.own) throw new Error('beating yourself is not marked as own');
  if (store.achievements(sam.id).length !== 2) {
    throw new Error(`Sam has ${store.achievements(sam.id).length} achievements, expected 2`);
  }

  // Renaming moves the name on the record board but never rewrites history.
  store.setPassword('paddock');
  store.renameProfile(sam.id, 'Sammy', 'paddock');
  if (store.trackRecord('austria').name !== 'Sammy') throw new Error('the record board kept the old name');
  if (store.achievements(avi.id)[0].time !== 50.0) throw new Error('a rename disturbed an achievement');

  // All of it survives closing the game.
  const reopened = new ProfileStore(storage);
  const sameAvi = reopened.list().find((x) => x.name === 'Avi');
  if (reopened.achievements(sameAvi.id).length !== 1) {
    throw new Error('achievements were lost across a restart');
  }
  if (reopened.trackRecord('austria').time !== 47.1) {
    throw new Error('the record was lost across a restart');
  }

  return 'old holder keeps theirs, the new one is paid, and beating yourself counts too';
});

check('podiums and titles pay prize points, and they survive a restart', () => {
  const storage = fakeStorage();
  const store = new ProfileStore(storage);
  const p = store.create('Avi');

  // Off the podium: nothing.
  let out = store.recordRace(p.id,
    { trackId: 'austria', laps: 3, bestLap: 50, position: 6, practice: false });
  if (out.prizeGained !== 0) throw new Error('4th and back should not pay');

  // On it: paid every time, at this race length's rate.
  const shortRace = podiumPointsFor(3);
  for (const position of [3, 2, 1]) {
    out = store.recordRace(p.id,
      { trackId: 'austria', laps: 3, bestLap: 50, position, practice: false });
    if (out.prizeGained !== shortRace) {
      throw new Error(`P${position} paid ${out.prizeGained}, expected ${shortRace}`);
    }
  }
  if (store.prizePoints(p.id) !== shortRace * 3) {
    throw new Error(`after 3 podiums: ${store.prizePoints(p.id)} points`);
  }

  // Practice pays nothing - there is nobody to finish ahead of.
  store.recordRace(p.id,
    { trackId: 'austria', laps: 1, bestLap: 44, position: 1, practice: true });
  if (store.prizePoints(p.id) !== shortRace * 3) throw new Error('practice paid out');

  // A championship for your team is worth 25; somebody else's is worth nothing.
  const title = store.recordChampionship(p.id, { teamName: 'Ferrari', driverName: 'X', teamChampion: true });
  if (title.prizeGained !== TITLE_POINTS) throw new Error(`title paid ${title.prizeGained}`);
  const other = store.recordChampionship(p.id, { teamName: 'Haas', driverName: 'Y', teamChampion: false });
  if (other.prizeGained !== 0) throw new Error('somebody else winning paid out');

  const expected = shortRace * 3 + TITLE_POINTS;
  if (store.prizePoints(p.id) !== expected) {
    throw new Error(`total ${store.prizePoints(p.id)}, expected ${expected}`);
  }

  // Closing and reopening the game must not lose them.
  const reopened = new ProfileStore(storage);
  const same = reopened.list().find((x) => x.name === 'Avi');
  if (reopened.prizePoints(same.id) !== expected) {
    throw new Error(`points lost across a restart: ${reopened.prizePoints(same.id)}`);
  }
  return `${shortRace} a 3-lap podium, ${TITLE_POINTS} a title, ${expected} banked and kept`;
});

check('100 points buys a custom driver, and spends them', () => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Avi');

  if (store.canMakeCustomDriver(p.id)) throw new Error('offered a driver with no points');
  if (store.makeCustomDriver(p.id, { name: 'Speedy', teamId: 'ferrari' })) {
    throw new Error('made a driver without paying for it');
  }

  store.addPrizePoints(p.id, PRIZE_COST + 12);
  if (!store.canMakeCustomDriver(p.id)) throw new Error('not offered a driver at 100 points');

  const driver = store.makeCustomDriver(p.id, { name: '  Speedy  ', teamId: 'ferrari' });
  if (!driver) throw new Error('could not make the driver');
  if (driver.name !== 'Speedy') throw new Error(`name not tidied: "${driver.name}"`);
  if (driver.teamId !== 'ferrari') throw new Error('team not kept');
  if (store.prizePoints(p.id) !== 12) {
    throw new Error(`${store.prizePoints(p.id)} points left, expected 12`);
  }

  // Only one at a time, however many points are banked.
  store.addPrizePoints(p.id, PRIZE_COST);
  if (store.canMakeCustomDriver(p.id)) throw new Error('offered a second driver');

  // An empty name is refused rather than making a nameless car.
  store.retireCustomDriver(p.id);
  if (store.makeCustomDriver(p.id, { name: '   ', teamId: 'ferrari' })) {
    throw new Error('an empty name was accepted');
  }
  return `cost ${PRIZE_COST}, 12 left over, one driver at a time`;
});

check('a custom driver takes a seat and is never given to a bot', () => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Avi');
  store.addPrizePoints(p.id, PRIZE_COST);
  const custom = store.makeCustomDriver(p.id, { name: 'Blaze', teamId: 'ferrari' });

  const entry = customEntry(custom);
  if (entry.team.id !== 'ferrari') throw new Error('wrong team');
  if (entry.driver.code !== 'BLA') throw new Error(`code is "${entry.driver.code}"`);
  if (!entry.driver.custom) throw new Error('not flagged as custom');

  const race = new RaceState(track, {
    mode: 1,
    laps: 3,
    players: [{ driverId: custom.id, custom }],
    onEvent: () => {},
  });

  // The grid stays at 18 - the custom driver took a seat, it was not added on.
  if (race.cars.length !== FIELD) throw new Error(`${race.cars.length} cars, expected ${FIELD}`);

  const mine = race.players[0];
  if (mine.driver.id !== custom.id) throw new Error('the player is not in their own car');
  if (mine.team.id !== 'ferrari') throw new Error('the player is not at their chosen team');

  // No AI anywhere near it, and no duplicates.
  for (const car of race.cars) {
    if (!car.isPlayer && car.driver.custom) throw new Error(`${car.driver.code} is an AI in a prize car`);
  }
  const ids = race.cars.map((c) => c.driver.id);
  if (new Set(ids).size !== ids.length) throw new Error('the same driver appears twice');

  // Ferrari now runs the custom driver plus one regular, not three cars.
  const ferrari = race.cars.filter((c) => c.team.id === 'ferrari');
  if (ferrari.length !== 2) throw new Error(`Ferrari has ${ferrari.length} cars`);

  return `${FIELD} cars, ${entry.driver.code} at Ferrari alongside `
    + `${ferrari.find((c) => !c.driver.custom).driver.code}, no AI in it`;
});

check('a custom driver scores for its team in a championship', () => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Avi');
  store.addPrizePoints(p.id, PRIZE_COST);
  const custom = store.makeCustomDriver(p.id, { name: 'Blaze', teamId: 'ferrari' });

  const champ = new Championship({ laps: 3 });
  champ.addCustom(custom);

  const entries = champ.entries();
  if (entries.length !== FIELD) throw new Error(`${entries.length} entries, expected ${FIELD}`);
  const ferrari = entries.filter((e) => e.team.id === 'ferrari');
  if (ferrari.length !== 2) throw new Error(`Ferrari fields ${ferrari.length}`);
  if (!ferrari.some((e) => e.driver.id === custom.id)) throw new Error('custom driver not fielded');

  // Win the opening round with it.
  const order = [custom.id, ...ALL_DRIVER_IDS.filter((id) => entries.some((e) => e.driver.id === id))];
  champ.recordRound(champ.nextTrackId, finishingOrder(order.slice(0, FIELD)), custom.id);

  const drivers = champ.standings();
  const top = drivers[0];
  if (top.driver.id !== custom.id) throw new Error(`${top.driver.code} leads, not the custom driver`);
  if (top.points !== 26) throw new Error(`custom driver scored ${top.points}, expected 25 + 1`);

  const teams = champ.teamStandings();
  const ferrariRow = teams.find((t) => t.team.id === 'ferrari');
  if (!ferrariRow.drivers.some((d) => d.driver.id === custom.id)) {
    throw new Error('the team table does not count the custom driver');
  }
  if (ferrariRow.points < 26) throw new Error(`Ferrari on ${ferrariRow.points}`);

  // And it must survive the season being saved and loaded again.
  store.saveChampionship(champ.toJSON());
  const restored = Championship.from(store.championship());
  const restoredTop = restored.standings()[0];
  if (restoredTop.driver.id !== custom.id || restoredTop.points !== 26) {
    throw new Error('the custom driver was lost when the season reloaded');
  }
  return `${top.driver.code} wins round 1 on ${top.points}, Ferrari on ${ferrariRow.points}, kept across a reload`;
});

check('a custom driver lasts exactly one outing', () => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Avi');

  // A single race uses it up.
  store.addPrizePoints(p.id, PRIZE_COST);
  const one = store.makeCustomDriver(p.id, { name: 'Blaze', teamId: 'ferrari' });
  store.useCustomDriver(p.id, 'single');
  if (!store.customDriver(p.id)) throw new Error('gone before the race even ran');
  store.retireCustomDriver(p.id);
  if (store.customDriver(p.id)) throw new Error('still there after its race');
  if (store.canMakeCustomDriver(p.id)) throw new Error('a free replacement was offered');

  // A season keeps it for the whole season.
  store.addPrizePoints(p.id, PRIZE_COST);
  const two = store.makeCustomDriver(p.id, { name: 'Bolt', teamId: 'mclaren' });
  if (two.id === one.id) throw new Error('the second driver reused the first one\'s id');
  store.useCustomDriver(p.id, 'championship', 'season-1');
  const held = store.customDriver(p.id);
  if (held.usedFor !== 'championship' || held.seasonId !== 'season-1') {
    throw new Error('the season it belongs to was not recorded');
  }

  // Still there after a restart, so a season can be picked up again later.
  const reopened = new ProfileStore(store.storage);
  const same = reopened.list().find((x) => x.name === 'Avi');
  if (reopened.customDriver(same.id)?.name !== 'Bolt') {
    throw new Error('the driver did not survive the window closing');
  }
  return 'one race for a single, one whole season for a championship, then gone';
});

check('the prize screen builds a driver, and only shows when one is won', () => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Avi');
  store.addPrizePoints(p.id, PRIZE_COST);

  const screen = Screens.showPrizeScreen(store.get(p.id));
  const teams = uiRoot.countAll((e) => e.classList.contains('prize-team'));
  if (teams !== TEAMS.length) throw new Error(`${teams} teams offered, expected ${TEAMS.length}`);
  const box = uiRoot.find((e) => e.classList.contains('prize-name'));
  if (!box) throw new Error('nowhere to type a name');
  box.value = 'Blaze';

  // Pick a team, then create.
  chooseCard((e) => e.classList.contains('prize-team'));
  chooseCard((e) => e.classList.contains('action-card')
    && e.children.some((c) => c.textContent === 'Create my driver'));

  return screen.then((choice) => {
    if (!choice) throw new Error('the prize screen came back empty');
    if (choice.name !== 'Blaze') throw new Error(`name came back as "${choice.name}"`);
    const made = store.makeCustomDriver(p.id, choice);
    if (!made) throw new Error('the choice could not be turned into a driver');

    // Now it shows up on the driver screen, and nowhere else.
    const withPrize = Screens.showDriverSelect(0, [], 1, store.get(p.id));
    const shown = uiRoot.countAll((e) => e.classList.contains('custom-driver'));
    if (shown !== 1) throw new Error(`${shown} custom cards on the driver screen`);
    pressKey('Escape');

    store.retireCustomDriver(p.id);
    const without = Screens.showDriverSelect(0, [], 1, store.get(p.id));
    const gone = uiRoot.countAll((e) => e.classList.contains('custom-driver'));
    if (gone !== 0) throw new Error('the custom card is still there after it was used');
    pressKey('Escape');

    return Promise.allSettled([withPrize, without]).then(() =>
      `${TEAMS.length} teams offered, "${choice.name}" created, card appears then disappears`);
  });
});

/**
 * The three seconds between the flag and the results, which is where the message and
 * the confetti live.
 */
check('the celebration says the right thing and lasts three seconds', async () => {
  const wanted = {
    podium: 'Congrats, you got on the podium!',
    try: 'Good Try. Keep on racing.',
    champion: 'You are the Champions! Congrats',
  };

  for (const [kind, text] of Object.entries(wanted)) {
    const started = Date.now();
    const p = Screens.showCelebration(kind, { subtitle: 'test' });
    const shown = uiRoot.find((e) => e.classList.contains('celebration-text'));
    if (!shown) throw new Error(`${kind}: nothing on screen`);
    if (shown.textContent !== text) {
      throw new Error(`${kind} says "${shown.textContent}", expected "${text}"`);
    }
    // Confetti for the good news, and none for the consolation.
    const bits = uiRoot.countAll((e) => e.classList.contains('confetti-bit'));
    if (kind === 'try' && bits > 0) throw new Error('confetti on a non-podium finish');
    if (kind !== 'try' && bits < 20) throw new Error(`${kind} only got ${bits} pieces of confetti`);

    await p;
    const waited = (Date.now() - started) / 1000;
    if (waited < CELEBRATION_SECONDS - 0.2 || waited > CELEBRATION_SECONDS + 1.5) {
      throw new Error(`${kind} was on screen for ${waited.toFixed(1)}s`);
    }
  }
  return `all three messages, confetti on the good ones, ${CELEBRATION_SECONDS}s each`;
});

/* =================== new tracks, teams, scenery, times, penalties =================== */

const { PENALTY_TYPES, DEFAULT_PENALTIES, normalisePenalties, TRACK_LIMIT_SECONDS,
  COLLISION_SECONDS, WRONG_WAY_SECONDS } = await import('../src/race/penalties.js');
const { EVENT_TIMES } = await import('../src/data/eventTimes.js');

check('Silverstone is the easiest circuit and Singapore is two above Northampton', () => {
  const silver = TRACKS.find((t) => t.id === 'silverstone');
  const sing = TRACKS.find((t) => t.id === 'singapore');
  const north = TRACKS.find((t) => t.id === 'england');
  const velo = TRACKS.find((t) => t.id === 'italy');
  if (!silver || !sing) throw new Error('a new circuit is missing');
  const levels = TRACKS.map((t) => t.difficulty);
  if (new Set(levels).size !== levels.length) throw new Error('two circuits share a difficulty');
  if (silver.difficulty !== Math.min(...levels)) throw new Error('Silverstone is not the easiest');
  if (silver.difficulty >= north.difficulty) throw new Error('Silverstone is not easier than Northampton');
  if (sing.difficulty !== north.difficulty + 2) {
    throw new Error(`Singapore is ${sing.difficulty}, Northampton ${north.difficulty}`);
  }
  if (sing.difficulty <= velo.difficulty + 2) throw new Error('Singapore is not much harder than Velocita');
  // The menu lists them easiest first.
  for (let i = 1; i < TRACKS.length; i++) {
    if (TRACKS[i].difficulty <= TRACKS[i - 1].difficulty) throw new Error('circuits out of order');
  }
  // And they really drive that way: Silverstone's slowest corner is far quicker.
  const slowest = (def) => Math.min(...new Track(def).racingLine.map((p) => p.v)) * 3.6;
  const sv = slowest(silver), ss = slowest(sing), nv = slowest(north);
  if (!(sv > nv && ss < nv)) throw new Error(`slowest corners ${sv}, ${nv}, ${ss} km/h`);
  return `Silverstone ${silver.difficulty}, Northampton ${north.difficulty}, `
    + `Singapore ${sing.difficulty}; slowest corners ${sv.toFixed(0)} / ${nv.toFixed(0)} / ${ss.toFixed(0)} km/h`;
});

check('Aramco and Williams race with their own drivers, colours and pit times', () => {
  const amr = TEAMS.find((t) => t.id === 'astonmartin');
  const wil = TEAMS.find((t) => t.id === 'williams');
  if (!amr || !wil) throw new Error('a new team is missing');
  if (teamName(amr) !== 'Aramco') throw new Error(`Aston Martin shown as ${teamName(amr)}`);
  const names = (t) => t.drivers.map((d) => d.name).join(', ');
  if (names(amr) !== 'Fernando Alonso, Lance Stroll') throw new Error(names(amr));
  if (names(wil) !== 'Alexander Albon, Carlos Sainz') throw new Error(names(wil));
  if (stopSecondsFor(amr) !== 5.13 || stopSecondsFor(wil) !== 4.86) throw new Error('wrong pit times');
  // Both are in the race, on the grid, with their crew's time on their car.
  const r = new RaceState(track, { mode: 1, laps: 3, players: [{ driverId: 'alonso' }], onEvent() {} });
  for (const id of ['alonso', 'stroll', 'albon', 'sainz']) {
    const car = r.cars.find((c) => c.driver.id === id);
    if (!car) throw new Error(`${id} is not in the race`);
    if (car.pitStopSeconds !== stopSecondsFor(car.team)) throw new Error(`${id} has the wrong crew`);
    if (!car.pitPlan.length) throw new Error(`${id} has no pit stop planned`);
  }
  const p = Screens.showDriverSelect(0, [], 1);
  const shownTeams = uiRoot.countAll((e) => e.classList.contains('team-card'));
  pressKey('Escape');
  p.catch(() => {});
  if (shownTeams !== TEAMS.length) throw new Error(`${shownTeams} teams on the driver screen`);
  return `${r.cars.length} cars, Aramco ${stopSecondsFor(amr)}s, Williams ${stopSecondsFor(wil)}s`;
});

check('Toronto is harder than Monaco, Miami easier than Suzuka', () => {
  const by = (id) => TRACKS.find((t) => t.id === id);
  const tor = by('toronto'), mia = by('miami'), mon = by('monaco'), suz = by('japan');
  if (!tor || !mia) throw new Error('a new circuit is missing');
  if (!(tor.difficulty > mon.difficulty)) throw new Error('Toronto is not harder than Monaco');
  if (tor.difficulty !== Math.max(...TRACKS.map((t) => t.difficulty))) throw new Error('Toronto is not the hardest');
  if (!(mia.difficulty < suz.difficulty)) throw new Error('Miami is not easier than Suzuka');
  // Singapore is still exactly two above Northampton.
  if (by('singapore').difficulty !== by('england').difficulty + 2) throw new Error('Singapore moved');
  const slowest = (def) => Math.min(...new Track(def).racingLine.map((p) => p.v)) * 3.6;
  if (!(slowest(tor) < slowest(mon))) throw new Error('Toronto is not slower than Monaco');
  // Both race: a short headless race finishes with every car classified.
  for (const def of [tor, mia]) {
    const t = new Track(def);
    const r = new RaceState(t, { mode: 1, laps: 3, players: [{ driverId: 'perez' }], onEvent() {} });
    if (r.cars.length !== FIELD) throw new Error(`${def.id}: ${r.cars.length} cars`);
    const slots = t.startingGrid(FIELD);
    if (slots.some((s) => !Number.isFinite(s.x))) throw new Error(`${def.id}: bad grid`);
  }
  return `Miami ${mia.difficulty} < Suzuka ${suz.difficulty}; Monaco ${mon.difficulty} < Toronto ${tor.difficulty}`;
});

check('Cadillac and Audi race with their own drivers, colours and pit times, and no numbers', () => {
  const cad = TEAMS.find((t) => t.id === 'cadillac');
  const audi = TEAMS.find((t) => t.id === 'audi');
  if (!cad || !audi) throw new Error('a new team is missing');
  const names = (t) => t.drivers.map((d) => d.name).join(', ');
  if (names(cad) !== 'Sergio Pérez, Valtteri Bottas') throw new Error(names(cad));
  if (names(audi) !== 'Nico Hülkenberg, Gabriel Bortoleto') throw new Error(names(audi));
  if (stopSecondsFor(cad) !== 4.80 || stopSecondsFor(audi) !== 3.90) throw new Error('wrong pit times');
  // The existing teams are exactly as they were.
  const before = ['mercedes', 'ferrari', 'mclaren', 'redbull', 'racingbull', 'alpine', 'haas',
    'astonmartin', 'williams'];
  if (TEAMS.slice(0, 9).map((t) => t.id).join() !== before.join()) throw new Error('existing teams changed');
  // In the race, with the crew's own time on each car, and a stop to make.
  const r = new RaceState(track, { mode: 1, laps: 3, players: [{ driverId: 'bortoleto' }], onEvent() {} });
  for (const id of ['perez', 'bottas', 'hulkenberg', 'bortoleto']) {
    const car = r.cars.find((c) => c.driver.id === id);
    if (!car) throw new Error(`${id} is not in the race`);
    if (car.pitStopSeconds !== stopSecondsFor(car.team)) throw new Error(`${id} has the wrong crew`);
    if (!car.pitPlan.length) throw new Error(`${id} has no stop planned`);
    if (car.driver.number != null) throw new Error(`${id} has a car number`);
    buildCar(car.team, car.driver, { timeOfDay: 'night' });
  }
  // Distinct liveries from each other and from every other team.
  const colours = TEAMS.map((t) => t.primary.toLowerCase());
  if (new Set(colours).size !== colours.length) throw new Error('two teams share a main colour');
  // On the driver screen: both drivers under their own team, with no "#" number shown.
  const p = Screens.showDriverSelect(0, [], 1);
  const shownTeams = uiRoot.countAll((e) => e.classList.contains('team-card'));
  const numbers = uiRoot.find((e) => e.classList.contains('driver-num') && /PER|BOT|HUL|BOR/.test(e.textContent)
    && e.textContent.includes('#'));
  const codes = uiRoot.countAll((e) => e.classList.contains('driver-num') && /^(PER|BOT|HUL|BOR)$/.test(e.textContent));
  pressKey('Escape');
  p.catch(() => {});
  if (shownTeams !== TEAMS.length) throw new Error(`${shownTeams} teams shown`);
  if (numbers) throw new Error('a car number is shown for a new team');
  if (codes !== 4) throw new Error(`${codes} of the 4 new drivers shown`);
  return `${r.cars.length} cars; Cadillac ${stopSecondsFor(cad)}s, Audi ${stopSecondsFor(audi)}s, no numbers`;
});

check('the driver screen has a Race Penalties checklist, all ticked to start with', () => {
  const store = new ProfileStore(fakeStorage());
  const prof = store.create('Pen');
  const p = Screens.showDriverSelect(0, [], 1, store.get(prof.id));
  const boxes = uiRoot.countAll((e) => e.classList.contains('penalty-option'));
  if (boxes !== 3) throw new Error(`${boxes} penalty options, expected 3`);
  const ticked = () => uiRoot.countAll((e) => e.classList.contains('penalty-option')
    && e.classList.contains('checked'));
  if (ticked() !== 3) throw new Error(`${ticked()} ticked by default, expected all 3`);
  const titles = uiRoot.countAll((e) => e.textContent === 'Race Penalties');
  if (titles !== 1) throw new Error('no "Race Penalties" section');
  // Untick collisions: the screen stays, and only that one changes.
  chooseCard((e) => e.classList.contains('penalty-option')
    && e.children.some((c) => c.children?.some((g) => g.textContent === 'Collision Penalty')));
  if (ticked() !== 2) throw new Error('unticking one did not leave two');
  chooseCard((e) => e.classList.contains('driver-card') && !e.classList.contains('taken'));
  return p.then((choice) => {
    const want = { trackLimits: true, collision: false, violations: true };
    if (JSON.stringify(choice.penalties) !== JSON.stringify(want)) {
      throw new Error(`penalties came back ${JSON.stringify(choice.penalties)}`);
    }
    // Saved with the account, and offered the same way next time.
    store.rememberSettings(prof.id, { penalties: choice.penalties });
    const again = Screens.showDriverSelect(0, [], 1, store.get(prof.id));
    const n = ticked();
    pressKey('Escape');
    again.catch(() => {});
    if (n !== 2) throw new Error('the saved choice was not offered next time');
    return 'unticked collisions came back with the driver, and was remembered';
  });
});

/** A race with one player, set going, for the stewards to watch. */
function stewardsRace(penalties) {
  const r = new RaceState(track, {
    mode: 1, laps: 5, players: [{ driverId: 'verstappen', penalties }], onEvent: (e) => events.push(e),
  });
  const events = [];
  r.phase = PHASE.RACING;
  r.countdown = 0;
  r.events_ = events;
  const me = r.players[0];
  me.started = true;
  return { r, me, events };
}
function placeAt(car, track, s, lateral, speed, backwards = false) {
  const smp = track.sampleAtS(s);
  const heading = Math.atan2(smp.dx, smp.dz) + (backwards ? Math.PI : 0);
  car.vehicle.place(smp.x + smp.nx * lateral, smp.y, smp.z + smp.nz * lateral, heading);
  car.vehicle.u = speed;
  car.vehicle.v = 0;
  car.loc = track.locate(car.vehicle.x, car.vehicle.z);
}

check('track limits: two warnings, then a five-second penalty - only when switched on', () => {
  const run = (penalties) => {
    const { r, me } = stewardsRace(penalties);
    const s = 900;
    for (let i = 0; i < 3; i++) {
      placeAt(me, track, s + i * 100, track.sampleAtS(s).width * 0.5 + 3, 30);
      r.stewards.watch(me, PHYSICS_DT, 10 + i, false);
      placeAt(me, track, s + i * 100 + 5, 0, 30);
      r.stewards.watch(me, PHYSICS_DT, 10 + i, false);
    }
    return me.penalty;
  };
  const on = run({ ...DEFAULT_PENALTIES });
  if (on.seconds !== TRACK_LIMIT_SECONDS) throw new Error(`${on.seconds}s after three strikes`);
  if (on.totalStrikes !== 3) throw new Error(`${on.totalStrikes} strikes counted`);
  const off = run({ ...DEFAULT_PENALTIES, trackLimits: false });
  if (off.seconds !== 0 || off.totalStrikes !== 0) throw new Error('penalised with track limits off');
  // The pit lane is outside the line on purpose and never counts.
  const { r, me } = stewardsRace({ ...DEFAULT_PENALTIES });
  placeAt(me, track, 50, -(track.sampleAtS(50).width * 0.5 + 6), 20);
  r.stewards.watch(me, PHYSICS_DT, 5, true);
  if (me.penalty.totalStrikes) throw new Error('the pit lane counted as track limits');
  return `+${on.seconds}s on the third strike, nothing with it off or in the pits`;
});

check('collision penalty goes to the car that caused it, only when switched on', () => {
  const { r, me } = stewardsRace({ ...DEFAULT_PENALTIES });
  const other = r.cars.find((c) => !c.isPlayer);
  // Running into the back of the car ahead.
  placeAt(me, track, 1000, 0, 60);
  placeAt(other, track, 1004, 0, 40);
  r.stewards.contact(me, other, 12, 20);
  if (me.penalty.seconds !== COLLISION_SECONDS) throw new Error(`${me.penalty.seconds}s for a rear-ending`);
  // The same incident is not penalised twice.
  r.stewards.contact(me, other, 12, 21);
  if (me.penalty.seconds !== COLLISION_SECONDS) throw new Error('one incident penalised twice');

  // Being hit from behind is not your fault.
  const b = stewardsRace({ ...DEFAULT_PENALTIES });
  const ai = b.r.cars.find((c) => !c.isPlayer);
  placeAt(b.me, track, 1004, 0, 40);
  placeAt(ai, track, 1000, 0, 60);
  b.r.stewards.contact(ai, b.me, 12, 20);
  if (b.me.penalty.seconds) throw new Error('penalised for being run into');

  // Switched off, no penalty however clumsy.
  const c = stewardsRace({ ...DEFAULT_PENALTIES, collision: false });
  const ai2 = c.r.cars.find((x) => !x.isPlayer);
  placeAt(c.me, track, 1000, 0, 60);
  placeAt(ai2, track, 1004, 0, 40);
  c.r.stewards.contact(c.me, ai2, 12, 20);
  if (c.me.penalty.seconds) throw new Error('penalised with collisions switched off');

  // And through the real contact code, with the cars actually overlapping.
  const d = stewardsRace({ ...DEFAULT_PENALTIES });
  const ai3 = d.r.cars.find((x) => !x.isPlayer && !x.pitState);
  placeAt(d.me, track, 1500, 0, 70);
  placeAt(ai3, track, 1503.5, 0, 40);
  d.r.resolveCarContacts();
  if (d.me.penalty.seconds !== COLLISION_SECONDS) throw new Error('a real rear-ending went unpunished');
  return `+${COLLISION_SECONDS}s for running into a car, none for being hit or with it off`;
});

check('other violations: driving the wrong way, and cutting the track', () => {
  const { r, me } = stewardsRace({ ...DEFAULT_PENALTIES });
  placeAt(me, track, 1200, 0, 20, true);
  for (let t = 0; t < 3.2; t += PHYSICS_DT) r.stewards.watch(me, PHYSICS_DT, 30 + t, false);
  if (me.penalty.seconds !== WRONG_WAY_SECONDS) throw new Error(`${me.penalty.seconds}s for wrong way`);
  const off = stewardsRace({ ...DEFAULT_PENALTIES, violations: false });
  placeAt(off.me, track, 1200, 0, 20, true);
  for (let t = 0; t < 3.2; t += PHYSICS_DT) off.r.stewards.watch(off.me, PHYSICS_DT, 30 + t, false);
  if (off.me.penalty.seconds) throw new Error('penalised with violations switched off');

  // A cut: off the road, and back on 60 m further round having driven barely 10.
  const cut = stewardsRace({ ...DEFAULT_PENALTIES, trackLimits: false });
  const w = track.sampleAtS(2000).width * 0.5;
  placeAt(cut.me, track, 2000, w + 3, 12);
  cut.r.stewards.watch(cut.me, PHYSICS_DT, 40, false);
  for (let k = 1; k <= 30; k++) {
    placeAt(cut.me, track, 2000 + k * 2, w + 3, 12);
    cut.r.stewards.watch(cut.me, 1 / 30, 40 + k / 30, false);
  }
  placeAt(cut.me, track, 2062, 0, 12);
  cut.r.stewards.watch(cut.me, PHYSICS_DT, 41.2, false);
  if (cut.me.penalty.seconds !== 5) throw new Error(`${cut.me.penalty.seconds}s for cutting the track`);
  return `+${WRONG_WAY_SECONDS}s wrong way, +5s for a cut, nothing with it off`;
});

check('time penalties are added at the flag and change the result', () => {
  const { r, me } = stewardsRace({ ...DEFAULT_PENALTIES });
  me.penalty.seconds = 5;
  me.penalty.list.push({ kind: 'collision', reason: 'test', seconds: 5, time: 1 });
  // The player crosses the line first; the next five cars are each a second behind.
  const order = [me, ...r.cars.filter((c) => c !== me)];
  order.forEach((car, i) => {
    car.finished = true;
    car.finishTime = 100 + i;
    car.finishProgress = 5 * track.length;
    r.finishOrder.push(car);
  });
  r.finishRace();
  const res = r.results();
  const mine = res.find((x) => x.car === me);
  // 100 + 5 = 105 ties with the car that crossed at 105, and a tie keeps road order.
  if (mine.position !== 5) throw new Error(`finished P${mine.position} with 5s added, expected P5`);
  if (mine.totalTime !== 105) throw new Error(`race time ${mine.totalTime}, expected 105`);
  if (mine.penaltySeconds !== 5) throw new Error('the penalty is not on the result');
  // The results screen shows it.
  const p = Screens.showResults(r, track, { canReplay: false });
  const tags = uiRoot.countAll((e) => e.classList.contains('pen-tag'));
  // Leave the screen properly, so it is not still listening to the keys later tests press.
  pressKey('Enter');
  p.catch(() => {});
  if (tags !== 1) throw new Error(`${tags} penalty tags on the results`);
  return 'first on the road, fifth after 5 seconds, and shown on the results';
});

check('a player is never held in the pits, and a car leaving the lane cannot be blocked', () => {
  const r = new RaceState(track, { mode: 1, laps: 3, players: [{ driverId: 'leclerc' }], onEvent() {} });
  r.phase = PHASE.RACING;
  const me = r.players[0];
  const ai = r.cars.find((c) => !c.isPlayer);
  const boxS = track.pitBoxFor(me.index);
  // Crew done, and a car coming down the fast lane right beside the box.
  me.pitState = 'stopped';
  me.pitTimer = 0;
  me.started = true;
  me.loc = track.locate(...(() => { const p = track.pitBoxPointAt(boxS); return [p.x, p.z]; })());
  ai.pitState = 'leaving';
  const lane = track.pitPointAt(boxS - 5);
  ai.vehicle.place(lane.x, lane.y, lane.z, 0);
  ai.loc = track.locate(lane.x, lane.z);
  r.updatePit(me, PHYSICS_DT, { throttle: 1, brake: 0, steer: 0 });
  if (me.pitState !== 'leaving') throw new Error(`player still ${me.pitState} with a car coming`);

  // An AI crew still waits for a gap, but never for long.
  const r2 = new RaceState(track, { mode: 1, laps: 3, players: [{ driverId: 'leclerc' }], onEvent() {} });
  r2.phase = PHASE.RACING;
  const held = r2.cars.find((c) => !c.isPlayer);
  const passing = r2.cars.filter((c) => !c.isPlayer)[1];
  const hb = track.pitBoxFor(held.index);
  held.pitState = 'stopped'; held.pitTimer = 0; held.started = true;
  held.loc = track.locate(track.pitBoxPointAt(hb).x, track.pitBoxPointAt(hb).z);
  passing.pitState = 'leaving';
  const lp = track.pitPointAt(hb - 5);
  passing.vehicle.place(lp.x, lp.y, lp.z, 0);
  passing.loc = track.locate(lp.x, lp.z);
  let waited = 0;
  while (held.pitState === 'stopped' && waited < 20) {
    r2.updatePit(held, 0.1, null);
    waited += 0.1;
  }
  if (waited > 4.6) throw new Error(`an AI car was held ${waited.toFixed(1)}s`);

  // Leaving the lane: a car on the circuit right on top of it does not shove it.
  const r3 = new RaceState(track, { mode: 1, laps: 3, players: [{ driverId: 'leclerc' }], onEvent() {} });
  r3.phase = PHASE.RACING;
  const out = r3.players[0];
  const traffic = r3.cars.find((c) => !c.isPlayer);
  const exitS = track.pit.exitS;
  placeAt(out, track, exitS + 2, -(track.sampleAtS(exitS).width * 0.5 - 2), 20);
  out.pitGhost = 2;
  placeAt(traffic, track, exitS + 3, -(track.sampleAtS(exitS).width * 0.5 - 2.5), 60);
  const before = { x: out.vehicle.x, z: out.vehicle.z };
  r3.resolveCarContacts();
  const moved = Math.hypot(out.vehicle.x - before.x, out.vehicle.z - before.z);
  if (moved > 1e-6) throw new Error(`the rejoining car was shoved ${moved.toFixed(2)} m`);
  return `player released at once, AI waited ${waited.toFixed(1)}s at most, rejoin not blocked`;
});

check('the circuit select offers Day, Evening and Night', () => {
  const p = Screens.showTrackSelect();
  const times = uiRoot.countAll((e) => e.classList.contains('event-time'));
  if (times !== EVENT_TIMES.length || times !== 3) throw new Error(`${times} event times`);
  chooseCard((e) => e.classList.contains('event-time')
    && e.children.some((c) => c.textContent === 'Night'));
  const chosenNight = uiRoot.countAll((e) => e.classList.contains('event-night')
    && e.classList.contains('chosen'));
  if (chosenNight !== 1) throw new Error('choosing Night did not mark it');
  chooseCard((e) => e.classList.contains('track-card'));
  return p.then((choice) => {
    if (choice.eventTime !== 'night') throw new Error(`event time came back ${choice.eventTime}`);
    return `chose ${choice.trackId} at ${choice.eventTime}`;
  });
});

check('every circuit builds at every event time, with no trees on the road', () => new Promise(
  // Heavy (13 circuits x 3 lightings), so it waits until the wall-clock timing tests
  // have had their few seconds rather than blocking them.
  (resolve, reject) => setTimeout(() => { try { resolve(sceneCheck()); } catch (e) { reject(e); } }, 25000)));

function sceneCheck() {
  const notes = [];
  for (const def of TRACKS) {
    const t = new Track(def);
    for (const time of EVENT_TIMES.map((x) => x.id)) {
      const scene = new THREE.Scene();
      const env = buildEnvironment(t, scene, null, time);
      const group = buildTrackMeshes(t, scene, { timeOfDay: time });
      scene.updateMatrixWorld(true);
      if (!env.sun.userData.offset) throw new Error('the light has no offset to follow cars with');
      const named = (n) => { const out = []; group.traverse((o) => { if (o.name === n) out.push(o); }); return out; };
      if (!named('grandstand').length || !named('crowd').length) {
        throw new Error(`${def.id}: no grandstands or spectators`);
      }
      if (time === 'night' && !named('floodlight').length) throw new Error(`${def.id}: no floodlights at night`);
      if (time === 'day' && named('floodlight').length) throw new Error(`${def.id}: floodlights by day`);

      if (time !== 'day') continue;   // the trees and stands are the same at any time
      // Trees: none on the road, the run-off or the pit lane of ANY leg of the lap.
      const m = new THREE.Matrix4(), p = new THREE.Vector3();
      for (const trees of named('tree')) {
        for (let i = 0; i < trees.count; i += 2) {
          trees.getMatrixAt(i, m);
          p.setFromMatrixPosition(m);
          const loc = t.locate(p.x, p.z);
          if (Math.abs(loc.lateral) < loc.width * 0.5 + 6) {
            throw new Error(`${def.id}: a tree ${Math.abs(loc.lateral).toFixed(1)} m from the middle of the road`);
          }
        }
      }
      // Grandstands: every vertex outside the road, the kerbs and the pit lane.
      for (const stand of named('grandstand')) {
        const pos = stand.geometry.attributes.position;
        for (let i = 0; i < pos.count; i += 3) {
          const loc = t.locate(pos.getX(i), pos.getZ(i));
          if (Math.abs(loc.lateral) < loc.width * 0.5 + 1.6) {
            throw new Error(`${def.id}: a grandstand reaches onto the circuit`);
          }
          if (t.inPitLane(loc.s, loc.lateral)) throw new Error(`${def.id}: a grandstand is in the pit lane`);
        }
      }
      notes.push(`${def.id} ${named('crowd')[0].count}`);
    }
  }
  return `${TRACKS.length} circuits x 3 times; spectators: ${notes.slice(0, 4).join(', ')}…`;
}

check('cars stay visible at night', () => {
  const day = buildCar(TEAMS[0], TEAMS[0].drivers[0], { timeOfDay: 'day' });
  const night = buildCar(TEAMS[0], TEAMS[0].drivers[0], { timeOfDay: 'night' });
  const find = (g, n) => { let f = null; g.traverse((o) => { if (o.name === n) f = o; }); return f; };
  if (!find(night.group, 'rear-glow')) throw new Error('no rear light glow at night');
  if (find(day.group, 'rear-glow')) throw new Error('a glow by day');
  if (!(night.body.material.emissiveIntensity > 0)) throw new Error('the livery does not show at night');
  return 'rear light glows and the livery lifts out of the dark';
});

check('penalty switches default to on and survive bad saves', () => {
  if (PENALTY_TYPES.map((p) => p.name).join('|') !== 'Track Limits|Collision Penalty|Other Racing Violations') {
    throw new Error('the three penalties are not the ones asked for');
  }
  const n = normalisePenalties({ collision: false, junk: 1, trackLimits: 'yes' });
  if (n.collision !== false || n.trackLimits !== true || n.violations !== true) {
    throw new Error(JSON.stringify(n));
  }
  if (!Object.values(normalisePenalties(null)).every(Boolean)) throw new Error('defaults not all on');
  return 'all on by default; one switch off stays off';
});


/* --------------------------- championship --------------------------- */

check('a championship scores every race the way the points table says', () => {
  const champ = new Championship({ laps: 3 });
  if (champ.total !== TRACKS.length) throw new Error(`expected ${TRACKS.length} rounds, got ${champ.total}`);
  if (champ.round !== 1 || champ.done !== 0) throw new Error('a new season should start at round 1');
  if (champ.nextTrackId !== TRACKS[0].id) throw new Error('round 1 is not the first circuit');

  // Race 1: the field finishes in the order the drivers are listed, and the winner
  // also sets the fastest lap.
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);

  const rows = champ.standings();
  if (rows[0].points !== 26) throw new Error(`winner scored ${rows[0].points}, expected 25 + 1`);
  if (rows[1].points !== 18) throw new Error(`second scored ${rows[1].points}, expected 18`);
  if (rows[9].points !== 1) throw new Error(`tenth scored ${rows[9].points}, expected 1`);
  if (rows[10].points !== 0) throw new Error('eleventh should score nothing');

  const total = rows.reduce((sum, r) => sum + r.points, 0);
  const expected = POINTS.reduce((a, b) => a + b, 0) + FASTEST_LAP_POINT;
  if (total !== expected) throw new Error(`total points ${total}, expected ${expected}`);

  // The fastest lap point only counts inside the top ten.
  const outside = new Championship({ laps: 3 });
  outside.recordRound(outside.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[13]);
  const backmarker = outside.standings().find((r) => r.driver.id === ALL_DRIVER_IDS[13]);
  if (backmarker.points !== 0) {
    throw new Error(`14th place scored ${backmarker.points} for the fastest lap`);
  }

  return `25-18-15…1 plus 1 for the fastest lap, ${total} points shared out per race`;
});

check('team points are the two drivers added together', () => {
  const champ = new Championship({ laps: 3 });
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), null);

  const drivers = champ.standings();
  for (const row of champ.teamStandings()) {
    const mine = drivers.filter((d) => d.team.id === row.team.id);
    if (mine.length !== 2) throw new Error(`${row.team.id} has ${mine.length} drivers`);
    const sum = mine.reduce((s, d) => s + d.points, 0);
    if (row.points !== sum) {
      throw new Error(`${row.team.id}: table says ${row.points}, drivers add up to ${sum}`);
    }
  }

  const table = champ.teamStandings();
  // Drivers 1 and 2 are the same team, so they must lead on 25 + 18.
  if (table[0].points !== 43) throw new Error(`leaders on ${table[0].points}, expected 43`);
  if (table.length !== TEAMS.length) throw new Error('not every team is listed');
  return `${TEAMS.length} teams, leaders on ${table[0].points} after one race`;
});

check('a level championship is split by who won more races', () => {
  const champ = new Championship({ laps: 3 });
  const [a, b] = ALL_DRIVER_IDS;

  // Two races, reversed: both drivers end on 25 + 18 = 43.
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), null);
  const swapped = [b, a, ...ALL_DRIVER_IDS.slice(2)];
  champ.recordRound(champ.nextTrackId, finishingOrder(swapped), null);

  const rows = champ.standings();
  if (rows[0].points !== rows[1].points) throw new Error('these two should be level on points');
  if (rows[0].wins !== 1 || rows[1].wins !== 1) throw new Error('one win each expected');

  // Now a third race where A wins again: A must move ahead.
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), null);
  const after = champ.standings();
  if (after[0].driver.id !== a) throw new Error('the driver with more wins is not top');

  // Level on points AND on wins goes to whoever has more second places.
  const tie = new Championship({ laps: 3 });
  tie.recordRound(tie.nextTrackId, finishingOrder(ALL_DRIVER_IDS), null);
  const third = ALL_DRIVER_IDS[2];
  // b finishes 2nd twice, third finishes 3rd twice, both without a win: b leads.
  const order2 = [a, b, third, ...ALL_DRIVER_IDS.slice(3)];
  tie.recordRound(tie.nextTrackId, finishingOrder(order2), null);
  const rank = tie.standings();
  if (rank[1].driver.id !== b) throw new Error('countback on second places is wrong');

  return 'points, then wins, then second places - the real countback';
});

check('a season can be closed and picked up again', () => {
  const store = new ProfileStore(fakeStorage());
  const champ = new Championship({ laps: 3 });
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);
  store.saveChampionship(champ.toJSON());

  // Closing and reopening the game is a brand new store over the same storage.
  const reopened = new ProfileStore(store.storage);
  const restored = Championship.from(reopened.championship());
  if (!restored) throw new Error('the saved season did not come back');
  if (restored.laps !== 3) throw new Error(`race length lost: ${restored.laps}`);
  if (restored.done !== 2) throw new Error(`${restored.done} rounds restored, expected 2`);
  if (restored.round !== 3) throw new Error('next round is wrong');
  if (restored.nextTrackId !== TRACKS[2].id) throw new Error('wrong circuit next');

  const before = champ.standings()[0];
  const after = restored.standings()[0];
  if (before.points !== after.points || before.driver.id !== after.driver.id) {
    throw new Error('standings changed across the restart');
  }

  // Rubbish in storage must not stop the game loading.
  if (Championship.from(null)) throw new Error('null should not restore');
  if (Championship.from({ version: 99, rounds: ['austria'] })) {
    throw new Error('a future format should be ignored');
  }

  reopened.clearChampionship();
  if (new ProfileStore(store.storage).championship()) throw new Error('season not cleared');

  return `2 of ${TRACKS.length} races kept across a restart, leader on ${after.points} points`;
});

check('the championship ends with the team on the most points', () => {
  const champ = new Championship({ laps: 3 });
  const winners = allEntries()[0];          // both Mercedes cars, every race

  for (let round = 0; round < TRACKS.length; round++) {
    if (champ.complete) throw new Error(`season ended early, after ${round} rounds`);
    champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);
  }
  if (!champ.complete) throw new Error(`${TRACKS.length} races run but the season is not complete`);
  if (champ.nextTrackId !== null) throw new Error('a finished season still wants another race');

  const team = champ.championTeam();
  const driver = champ.championDriver();
  if (team.team.id !== winners.team.id) throw new Error(`wrong champion: ${team.team.id}`);
  if (driver.driver.id !== ALL_DRIVER_IDS[0]) throw new Error('wrong drivers champion');
  if (team.points !== TRACKS.length * (25 + 1 + 18)) throw new Error(`champion on ${team.points} points`);
  if (!champ.decided()) throw new Error('a finished season must read as decided');

  // Nine different circuits, each raced once.
  const raced = new Set(champ.results.map((r) => r.trackId));
  if (raced.size !== TRACKS.length) {
    throw new Error(`${raced.size} different circuits raced, expected ${TRACKS.length}`);
  }

  return `${teamName(team.team)} champions on ${team.points}, `
    + `${driverName(driver.driver)} takes the drivers' title`;
});

check('the championship screens build and lead from one race to the next', () => {
  const champ = new Championship({ laps: 3 });

  // What are we racing?
  const event = Screens.showEventSelect(null);
  const eventCards = uiRoot.countAll((e) => e.classList.contains('event-card'));
  if (eventCards !== 2) throw new Error(`expected 2 choices, got ${eventCards}`);
  pressKey('Enter');

  // The same screen with a saved season offers a third card to carry on with.
  champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);
  const resume = Screens.showEventSelect(champ);
  const withSaved = uiRoot.countAll((e) => e.classList.contains('event-card'));
  if (withSaved !== 3) throw new Error(`expected 3 choices with a saved season, got ${withSaved}`);
  pressKey('Enter');

  // Season setup: the race lengths, minus practice, plus the nine-race calendar.
  const setup = Screens.showSeasonSetup();
  const calendarItems = uiRoot.countAll((e) => e.classList.contains('calendar-item'));
  if (calendarItems !== TRACKS.length) {
    throw new Error(`calendar shows ${calendarItems} races, expected ${TRACKS.length}`);
  }
  const lengthCards = uiRoot.countAll((e) => e.classList.contains('setting-option')
    && !e.classList.contains('event-time'));
  const expectedLengths = RACE_LENGTHS.filter((r) => !r.practice).length;
  if (lengthCards !== expectedLengths) {
    throw new Error(`${lengthCards} race lengths offered, expected ${expectedLengths}`);
  }
  // Pick the 3-lap season, then walk the highlight along to "Start the season".
  // Choosing a length stays on the screen, which is what lets both happen in turn.
  chooseCard((e) => e.classList.contains('setting-option')
    && e.children.some((c) => c.textContent === '3 laps'));
  chooseCard((e) => e.classList.contains('action-card'));

  // Standings: a row per team and a row per driver, plus the two table headers.
  const standings = Screens.showStandings(champ, {
    justRaced: TRACKS[0].id,
    playerDriverIds: [ALL_DRIVER_IDS[0]],
  });
  const rows = uiRoot.countAll((e) => e.classList.contains('standings-row')) - 2;
  if (rows !== TEAMS.length + FIELD) {
    throw new Error(`${rows} standings rows, expected ${TEAMS.length + FIELD}`);
  }
  if (!uiRoot.countAll((e) => e.classList.contains('s-gain'))) {
    throw new Error('no "+points" markers from the race just run');
  }
  pressKey('Enter');

  return Promise.all([event, resume, setup, standings]).then(([e, r, s, next]) => {
    if (e !== 'season') throw new Error(`first choice was "${e}", expected the championship`);
    if (r !== 'resume') throw new Error(`with a season saved, the first card should resume, got "${r}"`);
    if (s.laps !== 3) throw new Error(`season setup returned ${s.laps} laps, expected 3`);
    if (next !== 'next') throw new Error(`standings returned "${next}", expected the next race`);
    return `event choice "${e}", resume "${r}", ${s.laps}-lap season, then "${next}"`;
  });
});

check('the season is over screen crowns the champions', () => {
  const champ = new Championship({ laps: 3 });
  for (let round = 0; round < TRACKS.length; round++) {
    champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);
  }
  const p = Screens.showStandings(champ, { playerDriverIds: [] });
  const panel = uiRoot.find((e) => e.classList.contains('champion-panel'));
  if (!panel) throw new Error('no champion panel on the final screen');
  const name = uiRoot.find((e) => e.classList.contains('champion-name'));
  if (name.textContent !== teamName(champ.championTeam().team)) {
    throw new Error(`champion shown as "${name.textContent}"`);
  }
  const buttons = uiRoot.countAll((e) => e.classList.contains('action-card'));
  if (buttons !== 1) throw new Error(`${buttons} buttons on the final screen, expected 1`);
  pressKey('Enter');
  return p.then((a) => `"${name.textContent}" crowned, action "${a}"`);
});

check('a finished championship round shows the points on the results screen', () => {
  const champ = new Championship({ laps: 3 });
  const { rows, fastestDriverId } = roundFromRace(race);
  if (rows.length !== FIELD) throw new Error(`${rows.length} finishers, expected ${FIELD}`);
  champ.recordRound(champ.nextTrackId, rows, fastestDriverId);

  const p = Screens.showResults(race, track, { canReplay: true, championship: champ });
  const scored = uiRoot.countAll((e) => e.classList.contains('scored'));
  if (scored !== 10 && scored !== 11) {
    throw new Error(`${scored} cars shown as scoring, expected the top 10`);
  }
  // A championship round cannot be re-run, so "race again" must not be offered.
  const actions = uiRoot.countAll((e) => e.classList.contains('action-card'));
  if (actions !== 2) throw new Error(`${actions} buttons, expected points and replay only`);
  pressKey('Enter');
  return p.then((a) => `top 10 marked with points, action "${a}"`);
});

/* ----------------------------- report ------------------------------ */

/**
 * A screen test that never resolves used to hang the whole run with nothing but a
 * warning from node, which says nothing about which test it was. Time each one out
 * and report it as an ordinary failure instead.
 */
function withTimeout(promise, name, ms = 120000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`timed out after ${ms / 1000}s - the screen never resolved`)), ms);
      promise.then(() => clearTimeout(timer), () => clearTimeout(timer));
    }),
  ]);
}

/* --------------------------- my driver card --------------------------- */

const Card = await import('../src/driverCard.js');
const CardScreens = await import('../src/ui/driverCardScreens.js');
/* Run a few seconds in, after the wall-clock timing checks (see the weekend checks). */
const cardChecksLater = (fn) => new Promise((resolve, reject) => setTimeout(() => {
  try { resolve(fn()); } catch (e) { reject(e); }
}, 10500));

/** A career record put straight onto an account, for the rating checks. */
function careerProfile(career, records = 0) {
  return {
    name: 'T',
    career: { races: 0, wins: 0, podiums: 0, fastestLaps: 0, seasons: 0, titles: 0, ...career },
    achievements: Array.from({ length: records }, () => ({ trackId: 'x', time: 60 })),
  };
}

check('the driver rating is 0-100, starts low and rises with real results', () => cardChecksLater(() => {
  const r = (career, records) => Card.driverRating(careerProfile(career, records)).rating;
  const fresh = r({});
  const oneWin = r({ races: 1, wins: 1, podiums: 1 });
  const midfield = r({ races: 20, wins: 2, podiums: 6, fastestLaps: 2 }, 1);
  const strong = r({ races: 30, wins: 10, podiums: 20, fastestLaps: 8, seasons: 2, titles: 1 }, 4);
  const legend = r({ races: 120, wins: 80, podiums: 110, fastestLaps: 60, seasons: 10, titles: 8 }, 13);
  const lots = r({ races: 60, wins: 0, podiums: 0 });              // racing alone
  if (fresh !== 0) throw new Error(`a new driver is rated ${fresh}`);
  if (oneWin > 25) throw new Error(`one lucky win rates ${oneWin}`);
  if (!(fresh < oneWin && oneWin < midfield && midfield < strong && strong < legend)) {
    throw new Error(`not increasing: ${fresh}, ${oneWin}, ${midfield}, ${strong}, ${legend}`);
  }
  if (legend > 100 || legend < 95) throw new Error(`a perfect career rates ${legend}`);
  if (lots !== 38) throw new Error(`racing alone should be worth 38, got ${lots}`);
  // The weights add up to 100, in the asked-for split.
  const w = Card.RATING_WEIGHTS;
  if (w.races !== 38 || w.wins !== 22 || w.podiums !== 20 || w.championships !== 5 || w.awards !== 15
      || Object.values(w).reduce((a, b) => a + b, 0) !== 100) throw new Error(`weights ${JSON.stringify(w)}`);
  // Each part tops out at exactly its share.
  const parts = Card.driverRating(careerProfile(
    { races: 500, wins: 500, podiums: 500, fastestLaps: 500, titles: 50 }, 50)).parts;
  for (const k of Object.keys(w)) {
    if (Math.abs(parts[k] - w[k]) > 1e-9) throw new Error(`${k} tops out at ${parts[k]}, not ${w[k]}`);
  }
  // Championships count on their own, apart from awards.
  const title = Card.driverRating(careerProfile({ races: 10, titles: 1 })).parts;
  if (!(title.championships > 0) || title.awards !== 0) throw new Error(`a title scored ${JSON.stringify(title)}`);
  const fl = Card.driverRating(careerProfile({ races: 10, fastestLaps: 1 })).parts;
  if (!(fl.awards > 0) || fl.championships !== 0) throw new Error(`a fastest lap scored ${JSON.stringify(fl)}`);
  return `new ${fresh} · one win ${oneWin} · midfield ${midfield} · strong ${strong} · legend ${legend}`;
}));

check('the rating updates from real races and championships', () => cardChecksLater(() => {
  const store = new ProfileStore(fakeStorage());
  const p = store.create('Racer');
  const rating = () => Card.driverRating(store.get(p.id)).rating;
  const steps = [rating()];
  const race = (position, fl = false) => store.recordRace(p.id, {
    trackId: 'silverstone', laps: 3, bestLap: 50, position, fieldSize: 22, tookFastestLap: fl, practice: false,
  });
  race(8); steps.push(rating());
  race(2); steps.push(rating());
  race(1, true); steps.push(rating());
  store.recordChampionship(p.id, { teamName: 'X', driverName: 'Racer', teamChampion: true });
  steps.push(rating());
  for (let i = 1; i < steps.length; i++) {
    if (!(steps[i] > steps[i - 1])) throw new Error(`rating went ${steps.join(' -> ')}`);
  }
  const s = Card.cardStats(store.get(p.id));
  // Awards: the fastest lap and the track record the first lap here set (titles apart).
  if (s.races !== 3 || s.wins !== 1 || s.podiums !== 2 || s.titles !== 1 || s.fastestLaps !== 1
      || s.awards !== s.records + s.fastestLaps) throw new Error(JSON.stringify(s));
  return `rating ${steps.join(' -> ')} after P8, P2, a win with fastest lap, and a title`;
}));

check('a Championship-mode drivers\' title counts as a title for that driver', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  if (!/champ\.weekend\s*\?\s*driver\.driver\.id === players\[i\]\?\.driverId/.test(src)) {
    throw new Error('weekend titles are not judged by driver');
  }
  return 'a weekend season credits the drivers\' champion, an ordinary one the team';
});

check("no two accounts share a racing number; real drivers' numbers are free to take", () => cardChecksLater(() => {
  const store = new ProfileStore(fakeStorage());
  const a = store.create('Ann');
  const b = store.create('Bob');
  const takenA = Card.takenNumbers(store, a.id);
  // Real drivers' numbers do not block anybody.
  if (takenA.size !== 0) throw new Error(`${takenA.size} numbers blocked with no other cards`);
  if (Card.firstFreeNumber(store, a.id) !== 1) throw new Error('#1 is not offered first');
  store.saveDriverCard(a.id, { ...Card.newCard(store, a.id), number: 7 });
  if (!Card.takenNumbers(store, b.id).has(7)) throw new Error("Bob can take Ann's 7");
  if (Card.takenNumbers(store, a.id).has(7)) throw new Error('Ann is blocked from her own number');
  const first = Card.firstFreeNumber(store, b.id);
  if (Card.takenNumbers(store, b.id).has(first)) throw new Error('first free number is taken');
  // The picker refuses Ann's 7 to Bob, and lets him have Hamilton's 44.
  const p = CardScreens.pickNumber(store, b.id, { number: first });
  chooseCard((e) => e.classList.contains('number-tile') && e.textContent === '7');
  const warned = uiRoot.find((e) => e.classList.contains('number-note'))?.textContent || '';
  chooseCard((e) => e.classList.contains('number-tile') && e.textContent === '44');
  return p.then((n) => {
    if (!/taken/.test(warned)) throw new Error(`no warning for 7: "${warned}"`);
    if (n !== 44) throw new Error(`picked ${n}`);
    return "Ann's 7 refused to Bob; Hamilton's 44 accepted";
  });
}));

check('making a card: team, number, country and picture, saved to that account only', () => {
  const store = new ProfileStore(fakeStorage());
  const me = store.create('Maker');
  const other = store.create('Other');
  store.recordRace(me.id, { trackId: 'silverstone', laps: 3, bestLap: 50, position: 1, fieldSize: 22, tookFastestLap: false, practice: false });
  const careerBefore = JSON.stringify(store.get(me.id).career);
  // Run once every other screen check is over: this one waits between screens, and
  // nothing else may open a screen in the meantime.
  return new Promise((resolve) => setTimeout(resolve, 17000)).then(async () => {
  const p = CardScreens.cardHub(store, me.id);
  // Team (Williams), number (27), country (Italy), then Done on the picture.
    const step = () => new Promise((r) => setTimeout(r, 0));
    await step();
    const wName = teamName(TEAMS.find((t) => t.id === 'williams'));
    try { chooseCard((e) => e.classList.contains('card-team') && e.children.some((c) => c.children?.some((d) => d.textContent === wName))); } catch (err) { throw new Error('team: '+err.message); }
    await step();
    try { chooseCard((e) => e.classList.contains('number-tile') && e.textContent === '27'); } catch (err) { throw new Error('number: '+err.message); }
    await step();
    try { chooseCard((e) => e.classList.contains('country-tile') && e.children.some((c) => c.textContent === 'Italy')); } catch (err) { throw new Error('country: '+err.message); }
    await step();
    const swatches = uiRoot.countAll((e) => e.classList.contains('swatch-option'));
    try { chooseCard((e) => e.classList.contains('picture-option') && e.children.some((c) => c.textContent === 'Done')); } catch (err) { throw new Error('picture-done: '+err.message); }
    await step(); await step();
    // The card view is up: its rating and edit buttons.
    const big = uiRoot.find((e) => e.classList.contains('rating-big'))?.textContent;
    const editButtons = uiRoot.countAll((e) => e.classList.contains('action-card'));
    pressKey('Escape');
    await p;
    const card = store.driverCard(me.id);
    if (!card || card.teamId !== 'williams' || card.number !== 27 || card.country !== 'IT') {
      throw new Error(`saved ${JSON.stringify(card)}`);
    }
    if (store.driverCard(other.id)) throw new Error('the other account got a card');
    if (JSON.stringify(store.get(me.id).career) !== careerBefore) throw new Error('the career changed');
    if (big !== String(Card.driverRating(store.get(me.id)).rating)) throw new Error(`card view rating ${big}`);
    if (editButtons !== 5) throw new Error(`${editButtons} buttons on the card view`);
    if (swatches !== SKIN_COUNT + HAIR_COUNT) throw new Error(`${swatches} look swatches`);
    // And it keeps between sessions.
    const reopened = new ProfileStore(store.storage);
    if (reopened.driverCard(me.id)?.number !== 27) throw new Error('not kept after reload');
    return `Williams #27, Italy; rating ${big}; career untouched; other account has no card`;
  });
});
const SKIN_COUNT = Card.SKIN_TONES.length;
const HAIR_COUNT = Card.HAIR_COLOURS.length;

check('editing the card changes the team and look but never the statistics', () => cardChecksLater(() => {
  const store = new ProfileStore(fakeStorage());
  const me = store.create('Editor');
  store.saveDriverCard(me.id, { ...Card.newCard(store, me.id), teamId: 'ferrari', number: 33 });
  for (let i = 0; i < 4; i++) {
    store.recordRace(me.id, { trackId: 'italy', laps: 3, bestLap: 50, position: i + 1, fieldSize: 22, tookFastestLap: false, practice: false });
  }
  const before = Card.driverRating(store.get(me.id)).rating;
  const career = JSON.stringify(store.get(me.id).career);
  store.saveDriverCard(me.id, { teamId: 'mclaren', look: { skin: 3, hair: 0, style: 2 }, country: 'GB' });
  const card = store.driverCard(me.id);
  if (card.teamId !== 'mclaren' || card.number !== 33 || card.look.skin !== 3) throw new Error(JSON.stringify(card));
  if (JSON.stringify(store.get(me.id).career) !== career) throw new Error('stats changed');
  if (Card.driverRating(store.get(me.id)).rating !== before) throw new Error('rating changed');
  // The card itself draws, in every team's colours and with every flag.
  const canvas = document.createElement('canvas');
  for (const team of TEAMS) Card.renderCard(canvas, { profile: store.get(me.id), card: { ...card, teamId: team.id } });
  for (const c of Card.COUNTRIES) Card.drawFlag(canvas.getContext('2d'), c.code, 0, 0, 50, 32);
  if (canvas.width !== Card.CARD_W) throw new Error('card size');
  return `team ${card.teamId}, #${card.number}, rating stays ${before}; drawn for ${TEAMS.length} teams and ${Card.COUNTRIES.length} flags`;
}));

check('an uploaded photo goes on the card exactly as it is: fitted, never cropped or changed', () => cardChecksLater(() => {
  // A context that records what is drawn, so the test can see what happens to the photo.
  const recorder = () => {
    const calls = [];
    const target = { calls, createLinearGradient: () => ({ addColorStop() {} }), measureText: () => ({ width: 10 }) };
    return new Proxy(target, {
      get: (t, k) => (k in t ? t[k] : (...args) => { calls.push([k, ...args]); }),
      set: (t, k, v) => { t[k] = v; return true; },
    });
  };
  const B = Card.PORTRAIT_BOX;
  const team = TEAMS[0];
  const check1 = (iw, ih, photo) => {
    const img = { naturalWidth: iw, naturalHeight: ih, width: iw, height: ih };
    const ctx = recorder();
    Card.drawPortrait(ctx, B.x, B.y, B.w, B.h, team, { photo }, img);
    const draws = ctx.calls.filter((c) => c[0] === 'drawImage');
    if (draws.length !== 1) throw new Error(`${draws.length} drawImage calls for one photo`);
    const [, src, x, y, w, h] = draws[0];
    if (src !== img) throw new Error('something other than the uploaded image was drawn');
    // Nothing painted over it: no fills, strokes or filters after the photo.
    const after = ctx.calls.slice(ctx.calls.indexOf(draws[0]) + 1).filter((c) => /fill|stroke|putImageData/.test(c[0]));
    if (after.length) throw new Error(`drawn over the photo: ${after.map((c) => c[0]).join(',')}`);
    if (Math.abs(w / h - iw / ih) > 1e-9) throw new Error(`stretched: ${w}x${h} for ${iw}x${ih}`);
    return { x, y, w, h };
  };
  const out = [];
  for (const [iw, ih] of [[1200, 1600], [1920, 1080], [500, 500]]) {
    const r = check1(iw, ih, { data: 'x', zoom: 1, dx: 0, dy: 0 });
    // At zoom 1 the whole photo is inside the frame, touching it on one side.
    const inside = r.x >= B.x - 1e-6 && r.y >= B.y - 1e-6 && r.x + r.w <= B.x + B.w + 1e-6 && r.y + r.h <= B.y + B.h + 1e-6;
    const touches = Math.abs(r.w - B.w) < 1e-6 || Math.abs(r.h - B.h) < 1e-6;
    if (!inside || !touches) throw new Error(`${iw}x${ih} not fitted: ${JSON.stringify(r)}`);
    out.push(`${iw}x${ih}->${r.w.toFixed(0)}x${r.h.toFixed(0)}`);
  }
  const z = check1(1200, 1600, { data: 'x', zoom: 2, dx: 0.1, dy: -0.1 });
  const z1 = check1(1200, 1600, { data: 'x', zoom: 1, dx: 0, dy: 0 });
  if (Math.abs(z.w - z1.w * 2) > 1e-6) throw new Error('zoom does not scale the photo');
  if (Math.abs((z.x + z.w / 2) - (z1.x + z1.w / 2) - 0.1 * B.w) > 1e-6) throw new Error('moving does not move it');

  // On the card: the darker band for the name starts below the photo, never across it.
  const store = new ProfileStore(fakeStorage());
  const me = store.create('Photo');
  const card = { ...Card.newCard(store, me.id), photo: { data: 'x', zoom: 1, dx: 0, dy: 0 } };
  const ctx = recorder();
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  Card.renderCard(canvas, { profile: store.get(me.id), card, photoImg: { naturalWidth: 800, naturalHeight: 1000 } });
  const i = ctx.calls.findIndex((c) => c[0] === 'drawImage' && c[1].naturalWidth === 800);
  if (i < 0) throw new Error('the card did not draw the photo');
  const overPhoto = ctx.calls.slice(i + 1).filter((c) => c[0] === 'fillRect'
    && c[2] < B.y + B.h - 0.5 && c[2] + c[4] > B.y && c[1] < B.x + B.w && c[1] + c[3] > B.x);
  if (overPhoto.length) throw new Error(`painted over the photo: ${JSON.stringify(overPhoto[0])}`);

  // The picture screen offers framing only - no shirt, no team kit.
  if (existsSync(new URL('../src/shirtSwap.js', import.meta.url))) throw new Error('the shirt swap is still there');
  return `fitted whole: ${out.join(', ')}; zoom and move work; nothing drawn over it`;
}));

check('the rankings show a card for every account, best first', () => {
  const store = new ProfileStore(fakeStorage());
  const add = (name, career, records = 0) => {
    const p = store.create(name);
    const stored = store.get(p.id);
    Object.assign(stored.career, career);
    stored.achievements = Array.from({ length: records }, (_, i) => ({ trackId: `t${i}`, time: 60 }));
    store.save();
    return p;
  };
  add('Ada', { races: 9, wins: 2, podiums: 5, titles: 0 });
  add('Ben', { races: 4, wins: 1, podiums: 1, titles: 1 });     // a title outranks wins
  add('Cy', { races: 9, wins: 2, podiums: 5, titles: 0 });      // level with Ada
  add('Dee', { races: 0 });
  const p = Screens.showRankings(store);
  const names = uiRoot.findAll((e) => e.classList.contains('ranking-name')).map((e) => e.textContent);
  const places = uiRoot.findAll((e) => e.classList.contains('ranking-place')).map((e) => e.textContent);
  pressKey('Enter');
  return p.then(() => {
    if (names.join(',') !== 'Ben,Ada,Cy,Dee') throw new Error(`order ${names.join(', ')}`);
    if (places.join(',') !== '1st,2nd,2nd,4th') throw new Error(`places ${places.join(', ')}`);
    // And from the title screen.
    const t = Screens.showTitle('desktop');
    chooseCard((e) => e.classList.contains('mode-card')
      && e.children.some((c) => c.textContent === 'Rankings'));
    return t.then((mode) => {
      if (mode !== 'rankings') throw new Error(`the Rankings card returned ${mode}`);
      return `${names.length} cards: ${names.map((n, i) => `${places[i]} ${n}`).join(', ')}`;
    });
  });
});

/* ------------------------- car temperature ------------------------- */

const Temp = await import('../src/race/temperature.js');
/* The race-length checks here would hold up the wall-clock timing checks, so they
 * run a few seconds in, like the weekend ones below. */
const afterTheClockChecks = (fn) => new Promise((resolve, reject) => setTimeout(() => {
  try { resolve(fn()); } catch (e) { reject(e); }
}, 10000));

check('every circuit has its own heat level, as specified', () => {
  const want = {
    'Silverstone': 'low', 'Alpine Ring': 'medium', 'Velocita Park': 'high',
    'Ardennes Forest': 'veryLow', 'Catalan Circuit': 'high', 'Northampton Fields': 'low',
    'Lone Star Circuit': 'veryHigh', 'Singapore': 'extreme', 'Miami': 'extreme',
    'Suzuka Highlands': 'medium', 'Ile Saint Circuit': 'medium', 'Harbour Streets': 'medium',
    'Toronto': 'high',
  };
  for (const t of TRACKS) {
    if (t.heat !== want[t.name]) throw new Error(`${t.name} is ${t.heat}, should be ${want[t.name]}`);
    if (!Temp.HEAT_LEVELS[t.heat]) throw new Error(`${t.name}: unknown heat ${t.heat}`);
  }
  // The circuit select says it too.
  const p = Screens.showTrackSelect();
  const shown = uiRoot.countAll((e) => e.classList.contains('heat-level'));
  chooseCard((e) => e.classList.contains('track-card'));
  return p.then(() => {
    if (shown !== TRACKS.length) throw new Error(`${shown} circuit cards show a heat level`);
    return `${TRACKS.length} circuits, Very Low to Extreme, shown on the circuit cards`;
  });
});

/** Drives a temperature through `seconds` at a fixed throttle and speed. */
function soak(def, seconds, throttle, speed, where = 'track', from = null) {
  const t = Temp.temperatureState(def);
  if (from != null) t.temp = from;
  for (let i = 0; i < seconds * 120; i++) {
    Temp.updateTemperature(t, 1 / 120, speed, { throttle, brake: 0 }, where);
  }
  return t;
}

check('hotter circuits heat the car faster; hard driving heats it, slowing and the pits cool it', () => afterTheClockChecks(() => {
  const byLevel = Temp.HEAT_ORDER.map((h) => soak({ heat: h }, 60, 1, 80).temp);
  for (let i = 1; i < byLevel.length; i++) {
    if (!(byLevel[i] > byLevel[i - 1])) throw new Error(`levels out of order: ${byLevel.map((x) => x.toFixed(0))}`);
  }
  const miami = findTrack('miami');
  const start = Temp.temperatureState(miami).temp;
  if (start < 70 || start > 95) throw new Error(`starts at ${start}°C`);
  const hard = soak(miami, 30, 1, 85).temp;
  const gentle = soak(miami, 30, 0.4, 45).temp;
  if (!(hard > gentle && hard > start)) throw new Error(`hard ${hard}, gentle ${gentle}`);
  // From hot: easing off cools it a little; the lane more; the box faster still.
  const hot = 120;
  const eased = soak(miami, 5, 0.2, 40, 'track', hot).temp;
  const lane = soak(miami, 5, 0.2, 22, 'lane', hot).temp;
  const box = soak(miami, 5, 0, 0, 'box', hot).temp;
  if (!(eased < hot && lane < eased && box < lane)) {
    throw new Error(`after 5s: eased ${eased.toFixed(1)}, lane ${lane.toFixed(1)}, box ${box.toFixed(1)}`);
  }
  // A stop takes heat out but does not reset it.
  const oneSecond = soak(miami, 1, 0, 0, 'box', hot).temp;
  if (hot - oneSecond > 6) throw new Error(`the box took ${(hot - oneSecond).toFixed(1)}°C in one second`);
  return `60s flat out: ${byLevel.map((x) => x.toFixed(0)).join(' < ')}°C; from 120: eased ${eased.toFixed(0)}, `
    + `lane ${lane.toFixed(0)}, box ${box.toFixed(0)} after 5s`;
}));

check('overheating costs power gradually, by stage, and never makes the car undriveable', () => afterTheClockChecks(() => {
  const at = (t) => Temp.powerAt(t);
  if (at(95) !== 1 || at(105) !== 1) throw new Error('normal or warm costs power');
  if (!(at(112) < 1 && at(112) > 0.95)) throw new Error(`hot: ${at(112)}`);
  if (!(at(120) < 0.95 && at(120) > 0.85)) throw new Error(`overheating: ${at(120)}`);
  if (!(at(130) < 0.85)) throw new Error(`critical: ${at(130)}`);
  if (at(200) < Temp.MIN_POWER) throw new Error('below the floor');
  let worst = 0;
  for (let t = 100; t < 145; t += 0.05) worst = Math.max(worst, Math.abs(at(t + 0.05) - at(t)));
  if (worst > 0.003) throw new Error(`a step of ${worst} in power`);
  const stages = [95, 104, 112, 120, 128].map((t) => Temp.stageAt(t).id).join(',');
  if (stages !== 'normal,warm,hot,overheating,critical') throw new Error(stages);
  // And it is real: the same car is slower to 250 and tops out lower when hot.
  const run = (scale) => {
    const v = new Vehicle({ assist: ASSIST_PRESETS.forgiving });
    v.place(0, 0, 0, 0);
    v.powerScale = scale;
    let to250 = null;
    for (let i = 0; i < 120 * 40; i++) {
      v.step(1 / 120, { throttle: 1, brake: 0, steer: 0 }, 1, 0);
      if (to250 == null && v.speedKmh >= 250) to250 = i / 120;
    }
    return { to250, top: v.speedKmh };
  };
  const cool = run(1), critical = run(Temp.powerAt(130));
  if (!(critical.to250 > cool.to250 && critical.top < cool.top - 5)) {
    throw new Error(`cool ${JSON.stringify(cool)}, critical ${JSON.stringify(critical)}`);
  }
  if (critical.top < 200) throw new Error(`a critical car only reaches ${critical.top.toFixed(0)} km/h`);
  return `power 100% to 105°C, ${(at(112) * 100).toFixed(0)}% hot, ${(at(120) * 100).toFixed(0)}% overheating, `
    + `${(at(130) * 100).toFixed(0)}% critical; top speed ${cool.top.toFixed(0)} -> ${critical.top.toFixed(0)} km/h`;
}));

check('every car in a race has its own temperature, and it changes as they drive', () => afterTheClockChecks(() => {
  const t = new Track(findTrack('miami'));
  const race = new RaceState(t, { mode: 1, laps: 3, players: [{ driverId: 'perez' }], onEvent() {} });
  const objects = new Set(race.cars.map((c) => c.temperature));
  if (objects.size !== race.cars.length) throw new Error('cars share a temperature');
  const start = race.cars.map((c) => c.temperature.temp);
  const pilot = new AIDriver(race.players[0], t);
  for (let i = 0; i < 120 * 40; i++) race.step(PHYSICS_DT, [pilot.update(PHYSICS_DT, race.cars, race)]);
  const now = race.cars.map((c) => c.temperature.temp);
  if (!now.every((x, i) => x > start[i])) throw new Error('some car did not warm up');
  const distinct = new Set(now.map((x) => x.toFixed(2))).size;
  if (distinct < race.cars.length / 2) throw new Error(`only ${distinct} different temperatures`);
  // The power the engine gets is the temperature's.
  // (set from the temperature before each step; it moves very little in one step)
  if (race.cars.some((c) => Math.abs(c.vehicle.powerScale - c.temperature.power) > 0.002)) {
    throw new Error('power not applied');
  }
  return `${race.cars.length} engines from ${start[0].toFixed(0)}°C to ${Math.min(...now).toFixed(0)}-${Math.max(...now).toFixed(0)}°C after 40s at Miami`;
}));

check('the AI backs off to cool a hot engine', () => afterTheClockChecks(() => {
  const t = new Track(findTrack('miami'));
  const race = new RaceState(t, { mode: 1, laps: 3, players: [{ driverId: 'perez' }], onEvent() {} });
  for (let i = 0; i < 120 * 12; i++) race.step(PHYSICS_DT, [{ throttle: 0, brake: 1, steer: 0 }]);
  // Same car, same moment: once cool, once overheating.
  const car = race.cars.find((c) => !c.isPlayer && c.vehicle.speed > 40);
  const ask = (temp) => {
    car.temperature.temp = temp;
    const ai = new AIDriver(car, t);
    let sum = 0;
    for (let i = 0; i < 30; i++) sum += ai.update(PHYSICS_DT, race.cars, race).throttle;
    return sum / 30;
  };
  const cool = ask(90), hot = ask(126);
  if (!(hot < cool)) throw new Error(`throttle ${cool.toFixed(2)} cool, ${hot.toFixed(2)} hot`);
  // Over a race the hottest AI engines are held below Critical.
  const r2 = new RaceState(t, { mode: 1, laps: 3, players: [{ driverId: 'perez' }], onEvent() {} });
  const pilot = new AIDriver(r2.players[0], t);
  let critical = 0;
  for (let i = 0; i < 120 * 150; i++) {
    r2.step(PHYSICS_DT, [pilot.update(PHYSICS_DT, r2.cars, r2)]);
    for (const c of r2.cars) if (!c.isPlayer && c.temperature.stage === 'critical') critical++;
  }
  const peak = Math.max(...r2.cars.filter((c) => !c.isPlayer).map((c) => c.temperature.peak));
  if (critical > 0) throw new Error(`AI cars spent ${(critical / 120).toFixed(1)} car-seconds critical`);
  return `throttle ${cool.toFixed(2)} cool vs ${hot.toFixed(2)} at 126°C; AI peak at Miami ${peak.toFixed(0)}°C`;
}));

check('the HUD shows the engine temperature with its stage', () => {
  const race = new RaceState(track, { mode: 1, laps: 3, players: [{ driverId: 'perez' }], onEvent() {} });
  const car = race.players[0];
  const read = (temp) => {
    car.temperature.temp = temp;
    const drawn = [];
    const ctx = stubContext2D();
    const fills = [];
    ctx.fillText = (text) => drawn.push(String(text));
    const hud = new Hud(track);
    hud.draw(ctx, { x: 0, y: 0, w: 1600, h: 900 }, { car, race, cameraView: 'chase' });
    return drawn;
  };
  const cool = read(85), hot = read(127);
  if (!cool.includes('ENGINE TEMP') || !cool.includes('85°C') || !cool.includes('NORMAL')) {
    throw new Error(`cool reads ${cool.filter((x) => /°C|TEMP|NORMAL/.test(x)).join(', ')}`);
  }
  if (!hot.includes('127°C')) throw new Error('hot reading missing');
  return 'ENGINE TEMP, the reading in °C and the stage, drawn every frame';
});

/* ------------------------- championship weekends ------------------------- */

const { SESSIONS } = await import('../src/race/raceState.js');
const Weekend = await import('../src/ui/weekendScreens.js');

/** Runs a session with the computer driving every car, the player's too. */
function runSessionHeadless(trackId, duration, kind = 'qualifying', { finishEarlyAt = null } = {}) {
  const t = new Track(findTrack(trackId));
  const events = [];
  const session = { ...SESSIONS.find((x) => x.kind === kind), duration };
  const race = new RaceState(t, {
    mode: 1, laps: 3, players: [{ driverId: 'perez' }], session,
    onEvent: (e) => events.push(e.type),
  });
  const pilot = new AIDriver(race.players[0], t);
  let parkedAt = null;
  for (let i = 0; i < 120 * 900 && race.phase !== PHASE.FINISHED; i++) {
    if (finishEarlyAt != null && parkedAt == null && race.time >= finishEarlyAt) {
      race.parkPlayers();
      const v = race.players[0].vehicle;
      parkedAt = { x: v.x, z: v.z };
    }
    race.step(PHYSICS_DT, [pilot.update(PHYSICS_DT, race.cars, race)]);
  }
  return { race, rows: race.sessionResults(), events, track: t, parkedAt };
}

/* The weekend checks simulate whole sessions, which would hold up the wall-clock
 * timing checks above, so they all run a few seconds in - in this order, each one
 * finishing its screen before the next opens. */
const afterTimingChecks = (fn) => new Promise((resolve, reject) => setTimeout(() => {
  try { resolve(fn()); } catch (e) { reject(e); }
}, 11000));

let qualifyingCache = null;
const qualifyingRun = () => (qualifyingCache ||= runSessionHeadless('silverstone', 70));

check('a qualifying session ranks every driver by their fastest lap', () => afterTimingChecks(() => {
  const { race, rows, events } = qualifyingRun();
  if (race.phase !== PHASE.FINISHED) throw new Error('the session never ended');
  if (!events.includes('sessionFlag') || !events.includes('sessionFinished')) {
    throw new Error(`events: ${[...new Set(events)].join(', ')}`);
  }
  if (rows.length !== FIELD) throw new Error(`${rows.length} drivers classified`);
  const timed = rows.filter((r) => r.bestLap != null);
  if (timed.length !== FIELD) throw new Error(`${FIELD - timed.length} drivers set no time`);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].bestLap < rows[i - 1].bestLap) throw new Error('not sorted fastest first');
    if (rows[i].position !== i + 1) throw new Error('positions out of step');
  }
  // Every lap time is a real lap the car drove - its best is one of its recorded laps.
  for (const r of rows) {
    if (!r.car.lapTimes.includes(r.bestLap)) throw new Error(`${r.driver.code}: best lap not a real lap`);
  }
  const pole = Math.min(...rows.map((r) => r.bestLap));
  if (rows[0].bestLap !== pole) throw new Error('pole is not the fastest lap');
  return `${rows.length} drivers timed; pole ${rows[0].driver.code} ${rows[0].bestLap.toFixed(3)}, `
    + `last ${rows[rows.length - 1].driver.code} +${rows[rows.length - 1].gap.toFixed(3)}`;
}));

check('the race grid is exactly the qualifying order', () => afterTimingChecks(() => {
  const { rows, track: t } = qualifyingRun();
  const slots = t.startingGrid(FIELD);
  for (const order of [rows.map((r) => r.driver.id), rows.map((r) => r.driver.id).reverse()]) {
    const race = new RaceState(t, {
      mode: 1, laps: 3, players: [{ driverId: 'perez' }], gridOrder: order, onEvent() {},
    });
    race.grid.forEach((car, i) => {
      if (car.driver.id !== order[i]) throw new Error(`grid slot ${i + 1} is ${car.driver.code}`);
      if (car.gridPosition !== i + 1) throw new Error(`${car.driver.code} lists P${car.gridPosition}`);
      const d = Math.hypot(car.vehicle.x - slots[i].x, car.vehicle.z - slots[i].z);
      if (d > 0.01) throw new Error(`${car.driver.code} is ${d.toFixed(2)}m from grid slot ${i + 1}`);
    });
  }
  return `pole ${rows[0].driver.code} on slot 1 ... ${rows[FIELD - 1].driver.code} on slot ${FIELD}; `
    + 'a reversed order is followed too';
}));

check('a qualifying lap that breaks track limits is deleted, not timed', () => afterTimingChecks(() => {
  const t = new Track(findTrack('austria'));
  const events = [];
  const session = { ...SESSIONS.find((x) => x.kind === 'qualifying'), duration: 150 };
  const race = new RaceState(t, {
    mode: 1, laps: 3, players: [{ driverId: 'perez', penalties: { trackLimits: true } }], session,
    onEvent: (e) => { if (e.car?.isPlayer) events.push(e.type); },
  });
  const me = race.players[0];
  const pilot = new AIDriver(me, t);
  let pushedWide = false, wideLap = -1;
  for (let i = 0; i < 120 * 400 && race.phase !== PHASE.FINISHED; i++) {
    // Halfway round the first flying lap, put the car well off the circuit at speed.
    if (!pushedWide && me.started && me.lapsCompleted === 1 && race.time - me.lapStart > 12
        && me.vehicle.speed > 20 && !me.pitState) {
      const smp = me.loc.sample;
      const off = smp.width * 0.5 + 4;
      me.vehicle.x = smp.x + smp.nx * off;
      me.vehicle.z = smp.z + smp.nz * off;
      pushedWide = true;
      wideLap = me.lapsCompleted;
    }
    race.step(PHYSICS_DT, [pilot.update(PHYSICS_DT, race.cars, race)]);
  }
  if (!pushedWide) throw new Error('never got a flying lap to spoil');
  if (!events.includes('lapInvalidated')) throw new Error(`no lapInvalidated; events ${events.join(',')}`);
  if (!events.includes('lapDeleted')) throw new Error('the spoiled lap was never deleted');
  if (!(me.deletedLaps >= 1)) throw new Error(`deletedLaps ${me.deletedLaps}`);
  const spoiled = me.lapTimes[wideLap];
  if (spoiled == null) throw new Error('the spoiled lap never finished');
  const valid = me.validLaps || [];
  if (valid.length + me.deletedLaps !== me.lapTimes.length) {
    throw new Error(`${me.lapTimes.length} laps = ${valid.length} valid + ${me.deletedLaps} deleted?`);
  }
  if (me.bestLap != null && me.bestLap !== Math.min(...valid)) throw new Error('best lap is not the fastest valid one');
  if (valid.length === 0 && me.bestLap != null) throw new Error('a time was kept with no valid lap');
  const row = race.sessionResults().find((r) => r.car === me);
  if (row.bestLap !== me.bestLap) throw new Error('the timing sheet shows a deleted time');
  // An ordinary race never deletes laps: it has stewards for that.
  const plain = new RaceState(t, { mode: 1, laps: 3, players: [{ driverId: 'perez' }], onEvent() {} });
  plain.players[0].lapInvalid = true;
  if (plain.session) throw new Error('a plain race thinks it is a session');
  return `lap ${wideLap + 1} (${spoiled.toFixed(3)}) deleted; best kept `
    + `${me.bestLap == null ? 'none' : me.bestLap.toFixed(3)} from ${valid.length} valid lap(s)`;
}));

check('single-race qualifying: the track screen offers it and the grid follows it', () => afterTimingChecks(() => {
  // The option on the circuit screen, chosen with the keys like everything else.
  const nameIs = (text) => (e) => e.classList.contains('qualifying-option')
    && e.children[0]?.textContent === text;
  let result = null;
  Screens.showTrackSelect([]).then((r) => { result = r; }, () => {});
  const options = uiRoot.findAll((e) => e.classList.contains('qualifying-option'));
  if (options.length !== 2) throw new Error(`${options.length} qualifying options`);
  if (!options[0].classList.contains('chosen')) throw new Error('qualifying should start off');
  chooseCard(nameIs('Qualifying first'));
  if (!options[1].classList.contains('chosen') || options[0].classList.contains('chosen')) {
    throw new Error('choosing "Qualifying first" did not stick');
  }
  chooseCard((e) => e.classList.contains('track-card'));
  return Promise.resolve().then(() => {
    if (!result) throw new Error('the circuit screen never answered');
    if (result.qualifying !== true) throw new Error(`answered ${JSON.stringify(result)}`);
    // Put the remembered choice back, so later screens start as they always have.
    Screens.showTrackSelect([]).catch(() => {});
    if (!uiRoot.findAll((e) => e.classList.contains('qualifying-option'))[1].classList.contains('chosen')) {
      throw new Error('the choice was not remembered');
    }
    chooseCard(nameIs('Straight to the race'));
    pressKey('Escape');

    // The session screens stand on their own without a championship.
    const { rows, track: tq } = qualifyingRun();
    Weekend.showSessionResults(rows, tq, { ...SESSIONS.find((x) => x.kind === 'qualifying') }, null,
      { nextLabel: 'the starting grid' }).catch(() => {});
    if (uiRoot.findAll((n) => /Round \d/.test(n.textContent)).length) {
      throw new Error('a single race calls itself a round');
    }
    const backToMenu = (e) => e.children?.some((c) => c.textContent === 'Back to menu');
    if (!uiRoot.find(backToMenu)) throw new Error('no way back to the menu');
    chooseCard(backToMenu);
    Weekend.showStartingGrid(rows, tq, null, { laps: 5 }).catch(() => {});
    if (!uiRoot.findAll((n) => /5 laps · set by qualifying/.test(n.textContent)).length) {
      throw new Error('the grid screen does not show the race length');
    }
    chooseCard(backToMenu);
    // And the race itself: a 2-player race takes the grid exactly as qualified.
    const order = rows.map((r) => r.driver.id);
    const players = [{ driverId: order[3] }, { driverId: order[7] }];
    const race = new RaceState(tq, { mode: 2, laps: 5, players, gridOrder: order, onEvent() {} });
    race.grid.forEach((car, i) => {
      if (car.driver.id !== order[i]) throw new Error(`slot ${i + 1} is ${car.driver.code}, not ${order[i]}`);
    });
    const p = race.players.map((c) => c.gridPosition);
    if (p[0] !== 4 || p[1] !== 8) throw new Error(`players start P${p[0]} and P${p[1]}, qualified P4 and P8`);
    return `option remembered; players qualified P4/P8 start P${p[0]}/P${p[1]}; screens work without a season`;
  });
}));

check('ending practice early parks the player and the field runs to the flag', () => afterTimingChecks(() => {
  const { race, rows, parkedAt } = runSessionHeadless('austria', 60, 'practice', { finishEarlyAt: 20 });
  if (race.phase !== PHASE.FINISHED) throw new Error('the session never ended');
  const me = race.players[0];
  const moved = Math.hypot(me.vehicle.x - parkedAt.x, me.vehicle.z - parkedAt.z);
  if (moved > 0.01) throw new Error(`the parked car moved ${moved.toFixed(2)}m`);
  if (race.time < 60) throw new Error(`the session ended at ${race.time.toFixed(0)}s, before the clock`);
  const timedAI = rows.filter((r) => !r.car.isPlayer && r.bestLap != null).length;
  if (timedAI !== FIELD - 1) throw new Error(`${timedAI} AI drivers set a time`);
  return `player parked at 20s; the other ${timedAI} drove on to ${race.time.toFixed(0)}s`;
}));

check('Championship mode keeps its season apart from an ordinary season', () => afterTimingChecks(() => {
  const store = new ProfileStore(fakeStorage());
  const weekend = new Championship({ laps: 3, weekend: true, practiceMinutes: 4, eventTime: 'night' });
  const season = new Championship({ laps: 5 });
  store.saveWeekendChampionship(weekend.toJSON());
  store.saveChampionship(season.toJSON());
  const back = Championship.from(store.weekendChampionship());
  if (!back.weekend || back.practiceMinutes !== 4 || back.eventTime !== 'night' || back.laps !== 3) {
    throw new Error(`weekend season came back as ${JSON.stringify(back.toJSON()).slice(0, 120)}`);
  }
  if (Championship.from(store.championship()).weekend) throw new Error('the ordinary season became a weekend one');
  if (back.total !== TRACKS.length) throw new Error(`${back.total} rounds, not ${TRACKS.length}`);
  store.clearWeekendChampionship();
  if (store.weekendChampionship() || !store.championship()) throw new Error('clearing one cleared the wrong one');
  return `weekend season (${back.total} rounds, ${back.practiceMinutes}-minute practice) saved separately`;
}));

check('the session results show position, driver, team and lap, with Continue and Restart', () => afterTimingChecks(() => {
  const { rows, track: t } = qualifyingRun();
  const champ = new Championship({ weekend: true });
  const q = { ...SESSIONS[4], duration: 70 };
  const p = Weekend.showSessionResults(rows, t, q, champ, { nextLabel: 'the starting grid' });
  const lines = uiRoot.countAll((e) => e.classList.contains('results-row') && !e.classList.contains('head'));
  const poles = uiRoot.countAll((e) => e.classList.contains('pole'));
  const headRow = uiRoot.find((e) => e.classList.contains('results-row') && e.classList.contains('head'));
  const heads = headRow.children.map((c) => c.textContent);
  chooseCard((e) => e.classList.contains('action-card')
    && e.children.some((c) => c.textContent === 'Restart Q'));
  return p.then((choice) => {
    if (lines !== FIELD) throw new Error(`${lines} rows`);
    if (poles !== 1) throw new Error(`${poles} pole rows`);
    for (const h of ['Pos', 'Driver', 'Team', 'Fastest lap']) {
      if (!heads.includes(h)) throw new Error(`no ${h} column (${heads.join(', ')})`);
    }
    if (choice !== 'restart') throw new Error(`Restart returned ${choice}`);
    return `${lines} rows, pole marked, columns ${heads.join(' / ')}; Restart works`;
  });
}));

check('the starting grid screen shows the whole grid in qualifying order', () => afterTimingChecks(() => {
  const { rows, track: t } = qualifyingRun();
  const champ = new Championship({ weekend: true });
  const p = Weekend.showStartingGrid(rows, t, champ);
  const slots = [];
  uiRoot.countAll((e) => {
    if (e.classList.contains('grid-pos')) slots.push(e.textContent);
    return false;
  });
  const names = [];
  uiRoot.countAll((e) => {
    if (e.classList.contains('grid-name')) names.push(e.textContent);
    return false;
  });
  pressKey('Enter');
  return p.then((choice) => {
    if (slots.length !== FIELD) throw new Error(`${slots.length} grid slots`);
    if (slots[0] !== 'P1' || slots[FIELD - 1] !== `P${FIELD}`) throw new Error('slots out of order');
    if (!names[0].startsWith(driverName(rows[0].driver))) throw new Error(`pole shows ${names[0]}`);
    if (choice !== 'start') throw new Error(`the start button returned ${choice}`);
    return `${slots.length} slots, ${names[0]} on pole; Start race works`;
  });
}));

check('the Championship setup offers race length, practice length and time of day', () => afterTimingChecks(() => {
  const p = Weekend.showWeekendSetup(null, null);
  const options = uiRoot.countAll((e) => e.classList.contains('setting-option'));
  const expected = RACE_LENGTHS.filter((r) => !r.practice).length
    + Weekend.PRACTICE_LENGTHS.length + EVENT_TIMES.length;
  chooseCard((e) => e.classList.contains('setting-option')
    && e.children.some((c) => c.textContent === '4 minutes'));
  chooseCard((e) => e.classList.contains('event-time')
    && e.children.some((c) => c.textContent === 'Evening'));
  chooseCard((e) => e.classList.contains('wide-action'));
  return p.then((choice) => {
    if (options !== expected) throw new Error(`${options} options, expected ${expected}`);
    if (choice.practiceMinutes !== 4 || choice.eventTime !== 'evening' || !choice.laps) {
      throw new Error(JSON.stringify(choice));
    }
    return `${options} options; chose ${choice.laps} laps, ${choice.practiceMinutes}-minute practice, ${choice.eventTime}`;
  });
}));

check('a saved Championship can be continued from the setup screen', () => afterTimingChecks(() => {
  const saved = new Championship({ weekend: true });
  const p = Weekend.showWeekendSetup(saved, null);
  pressKey('Enter');
  return p.then((choice) => {
    if (!choice.resume) throw new Error(JSON.stringify(choice));
    return 'Continue is first and resumes the saved season';
  });
}));

/** A finished weekend season with made-up but complete results, for the screens. */
function finishedWeekendSeason() {
  const champ = new Championship({ weekend: true, laps: 3 });
  const ids = allEntries().map((e) => e.driver.id);
  let r = 0;
  while (!champ.complete) {
    // Rotate the order so the points are spread, with Bottas winning most.
    const order = [...ids.slice(r % ids.length), ...ids.slice(0, r % ids.length)];
    if (r % 2 === 0) order.unshift(...order.splice(order.indexOf('bottas'), 1));
    champ.recordRound(champ.nextTrackId, order.map((driverId, i) => ({ driverId, position: i + 1 })), order[0]);
    r++;
  }
  return champ;
}

check("the final standings crown the World Drivers' Champion and list every driver's points", () => afterTimingChecks(() => {
  const champ = finishedWeekendSeason();
  const top = champ.standings()[0];
  const p = Screens.showStandings(champ, { playerDriverIds: ['perez'] });
  const texts = [];
  uiRoot.countAll((e) => { if (e.textContent && !e.children?.length) texts.push(e.textContent); return false; });
  const driverTable = uiRoot.find((e) => e.classList.contains('standings-table')
    && e.classList.contains('drivers'));
  const driverRows = driverTable.children.filter((e) => e.classList.contains('standings-row')).length;
  pressKey('Enter');
  return p.then((choice) => {
    if (!texts.includes("WORLD DRIVERS' CHAMPION")) throw new Error('no world champion label');
    if (!texts.includes(driverName(top.driver))) throw new Error('champion not named');
    if (!texts.some((t) => t.includes(teamName(top.team)) && t.includes(`${top.points} points`))) {
      throw new Error('champion team and points not shown');
    }
    if (driverRows !== FIELD) throw new Error(`${driverRows} drivers in the final table`);
    if (choice !== 'quit') throw new Error(choice);
    return `${driverName(top.driver)} (${teamName(top.team)}) champion on ${top.points}; ${driverRows} drivers listed`;
  });
}));

check('between weekends the standings move on to the next weekend by themselves', () => afterTimingChecks(() => {
  const champ = new Championship({ weekend: true });
  const ids = allEntries().map((e) => e.driver.id);
  champ.recordRound(champ.nextTrackId, ids.map((driverId, i) => ({ driverId, position: i + 1 })), ids[0]);
  const started = Date.now();
  const p = Screens.showStandings(champ, { autoAdvance: 1 });
  return p.then((choice) => {
    if (choice !== 'next') throw new Error(`moved on with ${choice}`);
    return `moved on to round ${champ.round} after ${((Date.now() - started) / 1000).toFixed(1)}s`;
  });
}));

check('the HUD shows the session clock and best laps during a session', () => afterTimingChecks(() => {
  const { race } = runSessionHeadless('silverstone', 0.5, 'practice');
  const live = new RaceState(track, {
    mode: 1, laps: 3, players: [{ driverId: 'perez' }],
    session: { ...SESSIONS[0], duration: 125 }, onEvent() {},
  });
  for (let i = 0; i < 240; i++) live.step(PHYSICS_DT, [{ throttle: 1, brake: 0, steer: 0 }]);
  const drawn = [];
  const ctx = stubContext2D();
  ctx.fillText = (text) => drawn.push(String(text));
  new Hud(track).draw(ctx, { x: 0, y: 0, w: 1600, h: 900 }, { car: live.players[0], race: live, cameraView: 'chase' });
  if (!drawn.includes('PRACTICE 1')) throw new Error('no session name');
  if (!drawn.includes('2:03')) throw new Error(`no clock (${drawn.filter((t) => /:/.test(t)).join(', ')})`);
  if (!drawn.includes('NO TIME')) throw new Error('leaderboard not showing lap times');
  if (drawn.includes('/ 3')) throw new Error('a lap total is shown in a session');
  return `session clock 2:03, timing-screen leaderboard; flag shown at the end: ${race.flagOut}`;
}));

const settled = await Promise.all(results.map(async (r) => {
  if (r.ok && r.detail instanceof Promise) {
    try {
      r.detail = await withTimeout(r.detail, r.name);
    } catch (e) { r.ok = false; r.detail = e.message; }
  }
  return r;
}));

console.log('');
let failed = 0;
for (const r of settled) {
  if (!r.ok) failed++;
  console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);
  console.log(`        ${r.detail}`);
}
console.log(`\n  ${settled.length - failed}/${settled.length} passed\n`);
process.exit(failed ? 1 : 0);
