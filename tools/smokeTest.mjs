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
}

const uiRoot = new FakeElement('div');
const listeners = new Map();

globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  getElementById: (id) => (id === 'ui' ? uiRoot : new FakeElement('div')),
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
const { CameraRig, VIEWS } = await import('../src/render/cameras.js');
const { Hud } = await import('../src/ui/hud.js');
const { RaceState, PHASE, PHYSICS_DT } = await import('../src/race/raceState.js');
const { AIDriver } = await import('../src/ai/aiDriver.js');
const { ReplayManager, REPLAY_DURATION } = await import('../src/replay/replayManager.js');
const Screens = await import('../src/ui/screens.js');
const { InputManager } = await import('../src/input.js');
const { Vehicle, ASSIST_PRESETS, STEERING_LEVELS, playerAssist, DEFAULT_STEERING_LEVEL } =
  await import('../src/physics/vehicle.js');
const { computeViewports, isSideBySide } = await import('../src/ui/layout.js');
const { RACE_LENGTHS } = await import('../src/race/raceState.js');
const { driveLaps } = await import('./keyboardDriver.mjs');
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
  return `14 cars, ${Math.round(tris / 14)} triangles each`;
});

check('badges and portraits draw', () => {
  for (const team of TEAMS) {
    teamBadgeCanvas(team, 96);
    for (const d of team.drivers) driverPortraitCanvas(team, d, 128);
  }
  return `${TEAMS.length} badges, 14 portraits`;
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

check('camera rig cycles all four views', () => {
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
  if (seen.size !== 4) throw new Error(`only saw ${seen.size} views`);
  return [...seen].join(', ');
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
  let calls = 0, suspicious = 0, worst = 0;
  for (const id of ['austria', 'usa', 'canada']) {
    const t2 = new Track(findTrack(id));
    const race = new RaceState(t2, {
      mode: 1, laps: 5, players: [{ driverId: 'verstappen' }],
      onEvent: (e) => {
        if (e.type !== 'recovered') return;
        calls++;
        worst = Math.max(worst, e.speedBefore);
        // Anything still carrying speed was not stuck.
        if (e.speedBefore > 25) suspicious++;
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
    throw new Error(`${suspicious} of ${calls} recoveries lifted a car still doing `
      + `over 25 km/h (fastest ${worst.toFixed(0)} km/h)`);
  }
  return `${calls} recoveries over 3 races, none above ${worst.toFixed(0)} km/h`;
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

/* --------------------------- menu screens --------------------------- */

check('title screen builds and responds to Enter', () => {
  const p = Screens.showTitle();
  const cards = uiRoot.countAll((e) => e.classList.contains('mode-card'));
  if (cards !== 2) throw new Error(`expected 2 mode cards, got ${cards}`);
  pressKey('Enter');
  return p.then((mode) => {
    if (mode !== 1) throw new Error(`expected mode 1, got ${mode}`);
  }).then(() => '2 modes, Enter selects 1 Player');
});

check('driver select excludes an already-taken driver', () => {
  const p = Screens.showDriverSelect(1, ['verstappen'], 2);
  const taken = uiRoot.countAll((e) => e.classList.contains('taken'));
  const selectable = uiRoot.countAll((e) => e.classList.contains('driver-card'))
    - taken;
  if (taken !== 1) throw new Error(`expected 1 taken driver, got ${taken}`);
  if (selectable !== 13) throw new Error(`expected 13 selectable, got ${selectable}`);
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

  const optionCount = uiRoot.countAll((e) => e.classList.contains('setting-option'));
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

check('circuit select offers all 9 circuits and the race lengths', () => {
  const p = Screens.showTrackSelect();
  const thumbs = uiRoot.countAll((e) => e.classList.contains('track-thumb'));
  if (thumbs !== TRACKS.length) {
    throw new Error(`expected ${TRACKS.length} thumbnails, got ${thumbs}`);
  }
  if (TRACKS.length !== 9) throw new Error(`spec asks for 9 circuits, found ${TRACKS.length}`);

  const lengths = uiRoot.countAll((e) => e.classList.contains('setting-option'));
  if (lengths !== RACE_LENGTHS.length) {
    throw new Error(`expected ${RACE_LENGTHS.length} race lengths, got ${lengths}`);
  }
  // Choosing a length must set it without starting the race.
  pressKey('Enter');
  if (uiRoot.countAll((e) => e.classList.contains('track-thumb')) !== TRACKS.length) {
    throw new Error('choosing a race length closed the screen');
  }
  // Step past the length row into the circuits, then pick one.
  pressKey('ArrowDown');
  pressKey('Enter');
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
    if (race.pitLap !== null) throw new Error('practice should have no pit stop');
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
check('pit stops happen on the right lap, for every car', () => {
  const notes = [];
  for (const option of RACE_LENGTHS) {
    const race = new RaceState(track, {
      mode: 1, laps: option.laps,
      players: [{ driverId: 'verstappen' }],
      onEvent: () => {},
    });
    if (race.laps !== option.laps) throw new Error(`race length not applied`);
    if (race.pitLap !== option.pitLap) {
      throw new Error(`${option.laps} laps: pit lap is ${race.pitLap}, expected ${option.pitLap}`);
    }
    for (const car of race.cars) if (!car.ai) car.ai = new AIDriver(car, track);

    let t = 0;
    while (race.phase !== PHASE.FINISHED && t < 900) {
      const inputs = race.players.map((p) => p.ai.update(PHYSICS_DT, race.cars, race));
      race.step(PHYSICS_DT, inputs);
      t += PHYSICS_DT;
    }
    if (race.phase !== PHASE.FINISHED) throw new Error(`${option.laps}-lap race never finished`);

    const expected = option.pitLap === null ? 0 : 1;
    for (const car of race.cars) {
      if (car.pitStops !== expected) {
        throw new Error(`${option.laps} laps: ${car.driver.code} made ${car.pitStops} `
          + `stops, expected ${expected}`);
      }
      // Nobody may be left stuck in the pit lane at the end.
      if (car.pitState) throw new Error(`${car.driver.code} never left the pits`);
    }
    notes.push(`${option.laps} laps: ${expected} stop each`);
  }
  return notes.join(', ');
});

check('results screen lists all 14 cars with every required stat', () => {
  const p = Screens.showResults(race, track, { canReplay: true });
  const rows = uiRoot.countAll((e) => e.classList.contains('results-row')) - 1; // minus header
  if (rows !== 14) throw new Error(`expected 14 result rows, got ${rows}`);
  for (const cls of ['c-time', 'c-lap', 'c-avg', 'c-top', 'c-ot', 'c-spin']) {
    if (!uiRoot.countAll((e) => e.classList.contains(cls))) {
      throw new Error(`results screen is missing the ${cls} column`);
    }
  }
  pressKey('Enter');
  return p.then((a) => `14 rows, action "${a}"`);
});

/* ----------------------------- report ------------------------------ */

const settled = await Promise.all(results.map(async (r) => {
  if (r.ok && r.detail instanceof Promise) {
    try { r.detail = await r.detail; } catch (e) { r.ok = false; r.detail = e.message; }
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
