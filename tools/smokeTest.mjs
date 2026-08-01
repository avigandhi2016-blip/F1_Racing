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

/**
 * Steps the highlight along with the arrow keys until it lands on a particular card,
 * then presses Enter.
 *
 * Screens that mix a settings row with a grid of cards do not start focused on the
 * grid, and where the highlight starts depends on the remembered setting - so a test
 * that hard-codes "press down once" is testing the setting, not the screen.
 */
function chooseCard(pred, { key = 'ArrowRight', max = 30 } = {}) {
  for (let i = 0; i < max; i++) {
    const card = uiRoot.find((e) => pred(e) && e.classList.contains('focused'));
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
const { CameraRig, VIEWS } = await import('../src/render/cameras.js');
const { Hud } = await import('../src/ui/hud.js');
const { RaceState, PHASE, PHYSICS_DT, STRANDED_SECONDS, STRANDED_DISTANCE } =
  await import('../src/race/raceState.js');
const { AIDriver } = await import('../src/ai/aiDriver.js');
const { ReplayManager, REPLAY_DURATION } = await import('../src/replay/replayManager.js');
const Screens = await import('../src/ui/screens.js');
const { InputManager } = await import('../src/input.js');
const { Vehicle, ASSIST_PRESETS, STEERING_LEVELS, playerAssist, DEFAULT_STEERING_LEVEL } =
  await import('../src/physics/vehicle.js');
const { computeViewports, isSideBySide, dividers, fitStage, stageScale, stageSize, STAGE_W, STAGE_H } =
  await import('../src/ui/layout.js');
const { RACE_LENGTHS } = await import('../src/race/raceState.js');
const { driveLaps } = await import('./keyboardDriver.mjs');
const { ProfileStore, ordinal, PRIZE_COST, PODIUM_POINTS, TITLE_POINTS } =
  await import('../src/profiles.js');
const { customEntry, fieldWithCustoms } = await import('../src/data/teams.js');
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

/**
 * The whole game is 640x360 and is scaled to fit. This is the check that it really is
 * fixed: the internal size must never move, the scale must be the same in both
 * directions so nothing is stretched, and the result must always fit on screen.
 */
check('the game is always 640x360 and scales without stretching', () => {
  const windows = [
    [1920, 1080], [1366, 768], [1280, 720],     // exactly 16:9
    [1440, 900], [1024, 768], [800, 600],       // taller than 16:9
    [2560, 1080], [1348, 480],                  // wider than 16:9
    [640, 360], [320, 180],                     // exact size, and smaller
    [500, 300], [1365, 767],                    // awkward numbers
  ];
  const notes = [];

  for (const [w, h] of windows) {
    const fit = fitStage(null, { w, h });

    // The internal resolution never moves.
    const stage = stageSize();
    if (stage.w !== 640 || stage.h !== 360) {
      throw new Error(`the stage became ${stage.w}x${stage.h}`);
    }

    // One scale for both axes is what stops it stretching.
    const aspect = fit.width / fit.height;
    if (Math.abs(aspect - 640 / 360) > 1e-9) {
      throw new Error(`${w}x${h}: drawn at ${aspect.toFixed(4)}, not 16:9`);
    }

    // It has to fit, and it has to be the biggest that fits.
    if (fit.width > w + 1e-9 || fit.height > h + 1e-9) {
      throw new Error(`${w}x${h}: overflows at ${fit.width}x${fit.height}`);
    }
    const fitsWidth = Math.abs(fit.width - w) < 1e-6;
    const fitsHeight = Math.abs(fit.height - h) < 1e-6;
    if (!fitsWidth && !fitsHeight) {
      throw new Error(`${w}x${h}: only ${fit.width.toFixed(0)}x${fit.height.toFixed(0)} `
        + '- could have been bigger');
    }

    // Centred, with the leftover space split evenly.
    if (fit.left < 0 || fit.top < 0) throw new Error(`${w}x${h}: positioned off screen`);
    if (Math.abs((w - fit.width) / 2 - fit.left) > 1) throw new Error(`${w}x${h}: not centred`);
    if (Math.abs((h - fit.height) / 2 - fit.top) > 1) throw new Error(`${w}x${h}: not centred`);

    // A bigger window scales up; a smaller one scales down. Never distorted either way.
    if (stageScale() !== fit.scale) throw new Error('the reported scale disagrees');
    notes.push(`${w}x${h} at ${fit.scale.toFixed(2)}x`);
  }

  // And the scale really is what a mouse position has to be divided by.
  fitStage(null, { w: 1280, h: 720 });
  if (Math.abs(stageScale() - 2) > 1e-9) throw new Error('1280x720 should be exactly 2x');
  return notes.slice(0, 6).join(', ') + `, ... ${windows.length} window sizes`;
});

/**
 * Who sits where. The array computeViewports returns is in PLAYER order, so this is
 * the check that player 4 really does get the top left quarter and not somebody
 * else's.
 */
check('three and four players get the panes they were promised', () => {
  const W = STAGE_W, H = STAGE_H;
  const mid = { x: W / 2, y: H / 2 };

  /* --- four quarters --- */
  const quads = computeViewports(4, W, H);
  if (quads.length !== 4) throw new Error(`${quads.length} quarters`);
  const corner = (vp) => `${vp.y < mid.y ? 'top' : 'bottom'} ${vp.x < mid.x ? 'left' : 'right'}`;
  const wanted = ['top right', 'bottom right', 'bottom left', 'top left'];
  quads.forEach((vp, i) => {
    if (corner(vp) !== wanted[i]) {
      throw new Error(`player ${i + 1} got the ${corner(vp)} quarter, expected ${wanted[i]}`);
    }
    // Quarters, so each is half the stage each way, give or take an odd pixel.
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

  /* --- both tile the stage exactly, with no gap and no overlap --- */
  for (const [count, panes] of [[3, cols], [4, quads]]) {
    const area = panes.reduce((sum, p) => sum + p.w * p.h, 0);
    if (area !== W * H) throw new Error(`${count} panes cover ${area} of ${W * H}`);
    for (let i = 0; i < panes.length; i++) {
      const a = panes[i];
      if (a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H) {
        throw new Error(`${count}P: a pane leaves the stage`);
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

  return `4P quarters ${quads[0].w}x${quads[0].h} each, 3P columns `
    + `${cols.map((c) => c.w).join('/')} wide, all tiling exactly`;
});

check('the two panes tile the 640x360 stage exactly', () => {
  const panes = computeViewports(2, STAGE_W, STAGE_H);
  const area = panes.reduce((sum, p) => sum + p.w * p.h, 0);
  if (area !== STAGE_W * STAGE_H) {
    throw new Error(`panes cover ${area} of ${STAGE_W * STAGE_H}`);
  }
  if (panes[0].y !== 0 || panes[1].y !== panes[0].h) throw new Error('panes are not stacked');
  if (isSideBySide(panes)) throw new Error('player 2 should be underneath, not beside');
  for (const p of panes) {
    if (p.x + p.w > STAGE_W || p.y + p.h > STAGE_H) throw new Error('a pane leaves the stage');
  }
  return `player 1 ${panes[0].w}x${panes[0].h} on top, player 2 ${panes[1].w}x${panes[1].h} below`;
});

check('every HUD element stays inside the stage, split screen and all', () => {
  const hud = new Hud(track);
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const note = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
  };
  const tracking = stubContext2D();
  for (const m of ['fillText', 'strokeText']) tracking[m] = (t, x, y) => note(x, y);
  tracking.fillRect = (x, y, w, h) => { note(x, y); note(x + w, y + h); };
  tracking.arc = (x, y, r) => { note(x - r, y - r); note(x + r, y + r); };
  tracking.roundRect = (x, y, w, h) => { note(x, y); note(x + w, y + h); };

  // Full screen, the split screen, and the shorter box a phone's controls leave.
  const panes = [
    ...computeViewports(1, STAGE_W, STAGE_H),
    ...computeViewports(2, STAGE_W, STAGE_H),
    ...computeViewports(3, STAGE_W, STAGE_H),
    ...computeViewports(4, STAGE_W, STAGE_H),
    { x: 0, y: 0, w: STAGE_W, h: 291 },   // the box a phone's controls leave
  ];
  const notes = [];
  for (const vp of panes) {
    bounds.minX = bounds.minY = Infinity; bounds.maxX = bounds.maxY = -Infinity;
    hud.addMessage('Overtake on LEC', 3, { tone: 'good' });
    hud.addMessage('HAM got past', 3, { tone: 'bad' });
    hud.draw(tracking, vp, {
      car: race.players[0], race, cameraView: 'chase', isReplay: false, label: 'P1',
    });
    const slack = 2;
    if (bounds.minX < -slack || bounds.minY < -slack
        || bounds.maxX > vp.w + slack || bounds.maxY > vp.h + slack) {
      throw new Error(`pane ${vp.w}x${vp.h}: HUD spans `
        + `${bounds.minX.toFixed(0)}..${bounds.maxX.toFixed(0)} x `
        + `${bounds.minY.toFixed(0)}..${bounds.maxY.toFixed(0)}`);
    }
    notes.push(`${vp.w}x${vp.h} ok`);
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
  // 1, 2, 3 and 4 players, and a way back to the device screen.
  const cards = uiRoot.countAll((e) => e.classList.contains('mode-card'));
  if (cards !== 5) throw new Error(`expected 5 mode cards, got ${cards}`);
  pressKey('Enter');
  return p.then((mode) => {
    if (mode !== 1) throw new Error(`expected mode 1, got ${mode}`);
  }).then(() => '1 to 4 players plus change device; Enter selects 1 Player');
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
  if (cards !== 2) throw new Error(`expected 2 cards on mobile, got ${cards}`);
  // No two-player card: one screen, one pair of thumbs.
  let found2 = false;
  uiRoot.countAll((e) => {
    if (e.classList.contains('card-title') && /2 Players/.test(e.textContent)) found2 = true;
    return false;
  });
  if (found2) throw new Error('mobile should not offer two players');

  pressKey('ArrowRight');
  pressKey('Enter');
  return p.then((mode) => {
    if (mode !== 'device') throw new Error(`second card returned "${mode}", expected device`);
    return 'start racing plus change device, and no two-player option';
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
    let stillInPits = 0;
    for (const car of race.cars) {
      if (car.pitStops !== expected) {
        throw new Error(`${option.laps} laps: ${car.driver.code} made ${car.pitStops} `
          + `stops, expected ${expected}`);
      }
      // A car may still be IN the pit lane when the flag falls - the race ends with
      // the winner, and in a 3-lap race the stop is a big slice of the distance. What
      // must never happen is a car left stuck there with the stop unfinished, and
      // pitStops above already proves the stop itself completed.
      if (car.pitState) stillInPits++;
    }
    notes.push(`${option.laps} laps: ${expected} stop each`
      + (stillInPits ? ` (${stillInPits} still in the lane at the flag)` : ''));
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

check('podiums and titles pay prize points, and they survive a restart', () => {
  const storage = fakeStorage();
  const store = new ProfileStore(storage);
  const p = store.create('Avi');

  // Off the podium: nothing.
  let out = store.recordRace(p.id, { trackId: 'austria', bestLap: 50, position: 6, practice: false });
  if (out.prizeGained !== 0) throw new Error('4th and back should not pay');

  // On it: 5 points, every time.
  for (const position of [3, 2, 1]) {
    out = store.recordRace(p.id, { trackId: 'austria', bestLap: 50, position, practice: false });
    if (out.prizeGained !== PODIUM_POINTS) {
      throw new Error(`P${position} paid ${out.prizeGained}, expected ${PODIUM_POINTS}`);
    }
  }
  if (store.prizePoints(p.id) !== PODIUM_POINTS * 3) {
    throw new Error(`after 3 podiums: ${store.prizePoints(p.id)} points`);
  }

  // Practice pays nothing - there is nobody to finish ahead of.
  store.recordRace(p.id, { trackId: 'austria', bestLap: 44, position: 1, practice: true });
  if (store.prizePoints(p.id) !== PODIUM_POINTS * 3) throw new Error('practice paid out');

  // A championship for your team is worth 25; somebody else's is worth nothing.
  const title = store.recordChampionship(p.id, { teamName: 'Ferrari', driverName: 'X', teamChampion: true });
  if (title.prizeGained !== TITLE_POINTS) throw new Error(`title paid ${title.prizeGained}`);
  const other = store.recordChampionship(p.id, { teamName: 'Haas', driverName: 'Y', teamChampion: false });
  if (other.prizeGained !== 0) throw new Error('somebody else winning paid out');

  const expected = PODIUM_POINTS * 3 + TITLE_POINTS;
  if (store.prizePoints(p.id) !== expected) {
    throw new Error(`total ${store.prizePoints(p.id)}, expected ${expected}`);
  }

  // Closing and reopening the game must not lose them.
  const reopened = new ProfileStore(storage);
  const same = reopened.list().find((x) => x.name === 'Avi');
  if (reopened.prizePoints(same.id) !== expected) {
    throw new Error(`points lost across a restart: ${reopened.prizePoints(same.id)}`);
  }
  return `${PODIUM_POINTS} a podium, ${TITLE_POINTS} a title, ${expected} banked and kept`;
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

  // The grid stays at 14 - the custom driver took a seat, it was not added on.
  if (race.cars.length !== 14) throw new Error(`${race.cars.length} cars, expected 14`);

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

  return `14 cars, ${entry.driver.code} at Ferrari alongside `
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
  if (entries.length !== 14) throw new Error(`${entries.length} entries, expected 14`);
  const ferrari = entries.filter((e) => e.team.id === 'ferrari');
  if (ferrari.length !== 2) throw new Error(`Ferrari fields ${ferrari.length}`);
  if (!ferrari.some((e) => e.driver.id === custom.id)) throw new Error('custom driver not fielded');

  // Win the opening round with it.
  const order = [custom.id, ...ALL_DRIVER_IDS.filter((id) => entries.some((e) => e.driver.id === id))];
  champ.recordRound(champ.nextTrackId, finishingOrder(order.slice(0, 14)), custom.id);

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

/* --------------------------- championship --------------------------- */

check('a championship scores every race the way the points table says', () => {
  const champ = new Championship({ laps: 3 });
  if (champ.total !== 9) throw new Error(`expected 9 rounds, got ${champ.total}`);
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

  return `2 of 9 races kept across a restart, leader on ${after.points} points`;
});

check('the championship ends with the team on the most points', () => {
  const champ = new Championship({ laps: 3 });
  const winners = allEntries()[0];          // both Mercedes cars, every race

  for (let round = 0; round < 9; round++) {
    if (champ.complete) throw new Error(`season ended early, after ${round} rounds`);
    champ.recordRound(champ.nextTrackId, finishingOrder(ALL_DRIVER_IDS), ALL_DRIVER_IDS[0]);
  }
  if (!champ.complete) throw new Error('9 races run but the season is not complete');
  if (champ.nextTrackId !== null) throw new Error('a finished season still wants another race');

  const team = champ.championTeam();
  const driver = champ.championDriver();
  if (team.team.id !== winners.team.id) throw new Error(`wrong champion: ${team.team.id}`);
  if (driver.driver.id !== ALL_DRIVER_IDS[0]) throw new Error('wrong drivers champion');
  if (team.points !== 9 * (25 + 1 + 18)) throw new Error(`champion on ${team.points} points`);
  if (!champ.decided()) throw new Error('a finished season must read as decided');

  // Nine different circuits, each raced once.
  const raced = new Set(champ.results.map((r) => r.trackId));
  if (raced.size !== 9) throw new Error(`${raced.size} different circuits raced, expected 9`);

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
  if (calendarItems !== 9) throw new Error(`calendar shows ${calendarItems} races, expected 9`);
  const lengthCards = uiRoot.countAll((e) => e.classList.contains('setting-option'));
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
  if (rows !== TEAMS.length + 14) {
    throw new Error(`${rows} standings rows, expected ${TEAMS.length + 14}`);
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
  for (let round = 0; round < 9; round++) {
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
  if (rows.length !== 14) throw new Error(`${rows.length} finishers, expected 14`);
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
function withTimeout(promise, name, ms = 20000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`timed out after ${ms / 1000}s - the screen never resolved`)), ms);
      promise.then(() => clearTimeout(timer), () => clearTimeout(timer));
    }),
  ]);
}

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
