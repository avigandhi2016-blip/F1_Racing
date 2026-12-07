/**
 * Turns a Track (pure geometry) into three.js meshes: road surface, kerbs, run-off,
 * barriers, start/finish line, rubbered-in racing line, grass, trees, grandstands,
 * and the floodlights for an evening or night race.
 *
 * Everything is generated in code - no downloaded models or textures - and packed
 * into a handful of meshes so a lap costs only a few draw calls (spec section 13).
 */
import * as THREE from '../../vendor/three.module.js';
import { mergeParts } from '../render/carModel.js';
import { TEAMS } from '../data/teams.js';

/* ---------------------------- textures ---------------------------- */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, ctx: c.getContext('2d') };
}

/**
 * Asphalt strip. The V axis runs across the full track width, so the white edge
 * lines stay glued to the edges even where the track narrows.
 */
function asphaltTexture() {
  const W = 256, H = 256;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#3a3d42';
  ctx.fillRect(0, 0, W, H);

  // Aggregate speckle.
  const img = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);

  // Faint darker patches, like resurfacing seams.
  ctx.globalAlpha = 0.10;
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? '#22252a' : '#4c5057';
    ctx.beginPath();
    ctx.ellipse(Math.random() * W, Math.random() * H, 12 + Math.random() * 46, 6 + Math.random() * 20, Math.random() * 3, 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // White edge lines: V is across the track, so these sit at both edges.
  ctx.fillStyle = '#e8ecef';
  const lineW = Math.round(H * 0.035);
  const inset = Math.round(H * 0.022);
  ctx.fillRect(0, inset, W, lineW);
  ctx.fillRect(0, H - inset - lineW, W, lineW);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function grassTexture() {
  const W = 128, H = 128;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#3f6b34';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    const g = 40 + Math.random() * 70;
    ctx.fillStyle = `rgb(${Math.round(g * 0.55)},${Math.round(g)},${Math.round(g * 0.45)})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1.6, 1.6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(240, 240);
  return tex;
}

/* ------------------------- geometry helpers ------------------------ */

/**
 * Caps a lateral offset so it cannot fold through the inside of a corner.
 *
 * Offsetting a curve inward by more than its radius turns it inside out: the
 * offset points cross past the centre of the arc and the strip folds back over the
 * track, throwing huge inverted triangles across the circuit. Anything wider than
 * the tightest hairpin radius has to be clamped.
 */
function safeOffset(sample, offset) {
  const k = sample.k;
  if (!k) return offset;
  // Positive curvature turns right, and positive lateral is right, so the inside of
  // the corner is the side the curvature points to.
  const inside = k > 0 ? 1 : -1;
  if (Math.sign(offset) !== inside) return offset;
  const maxInward = 0.85 / Math.abs(k);
  return Math.sign(offset) * Math.min(Math.abs(offset), maxInward);
}

/**
 * Builds a ribbon following the track: for each centreline sample, one vertex at
 * `from(sample)` and one at `to(sample)` (both lateral offsets in metres).
 */
function ribbon(track, fromOffset, toOffset, lift, uvRepeat, colorFn, liftOuter) {
  const samples = track.samples;
  const n = samples.length;
  const pos = [], uv = [], col = [], idx = [];
  const useColor = !!colorFn;
  const liftAt = (l, s, i) => (typeof l === 'function' ? l(s, i) : l);
  // Which way each quad runs across the track, so it can be wound to face upward.
  const spans = [];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const a = safeOffset(s, fromOffset(s, i));
    const b = safeOffset(s, toOffset(s, i));
    spans.push(b - a);
    const yA = liftAt(lift, s, i);
    // A separate outer height lets a strip slope away from the track.
    const yB = liftOuter === undefined ? yA : liftAt(liftOuter, s, i);
    pos.push(s.x + s.nx * a, s.y + yA, s.z + s.nz * a);
    pos.push(s.x + s.nx * b, s.y + yB, s.z + s.nz * b);
    const u = (i / n) * uvRepeat;
    uv.push(u, 0, u, 1);
    if (useColor) {
      const c = colorFn(s, i);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
  }
  /* Wind every quad so it faces UP.
   *
   * This is not cosmetic. A strip running left-to-right across the centreline comes
   * out with the opposite orientation to one running right-to-left, and a surface
   * wound the wrong way is invisible from above - back-face culled. That is what made
   * the road disappear and left the whole circuit looking like grass, while the kerbs
   * on one side of the track rendered perfectly.                                    */
  for (let i = 0; i < n; i++) {
    const v = i * 2;
    if (spans[i] >= 0) idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    else idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (useColor) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The pit lane: a paved strip between the kerb and the (pushed-out) barrier along
 * the first straight, with a garage wall behind it and a marked box per team.
 */
function buildPitLane(track, group) {
  const pit = track.pit;
  const samples = track.samples;
  const n = samples.length;

  // Only the stretch the pit lane actually covers gets a surface.
  const covers = (s) => track.pitStretchCovers(s.s);
  const fade = (s) => (covers(s) ? 1 : 0);

  const laneGeo = ribbon(
    track,
    (s) => -pit.innerEdge * fade(s) - (1 - fade(s)) * (s.width * 0.5 + 1.6),
    (s) => -pit.outerEdge * fade(s) - (1 - fade(s)) * (s.width * 0.5 + 1.6),
    -0.03,
    1
  );
  const lane = new THREE.Mesh(laneGeo, new THREE.MeshStandardMaterial({
    color: 0x53565c, roughness: 0.9,
  }));
  lane.name = 'pit-lane';
  lane.receiveShadow = true;
  group.add(lane);

  /* Two white lines: one hard against the pit wall, and one marking where the fast
   * lane ends and the boxes begin. Both collapse to zero width outside the pit
   * stretch, so neither runs a stray white line all the way around the circuit. */
  const paintLine = (edge, name) => {
    const geo = ribbon(
      track,
      (s) => -edge - (covers(s) ? 0.2 : 0),
      (s) => -edge - (covers(s) ? 0.5 : 0),
      -0.02,
      1
    );
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe8ecef }));
    mesh.name = name;
    group.add(mesh);
  };
  paintLine(pit.innerEdge, 'pit-line');
  paintLine(pit.fastEdge, 'pit-fast-lane-line');

  /* The pit wall, low enough to see over from the fast lane. It stops short of both
   * ends of the lane, which is how cars get in and out - see Track.pitWallCovers. */
  const wallPos = [], wallIdx = [], wallCol = [];
  let w = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i], s2 = samples[(i + 1) % n];
    if (!track.pitWallCovers(s.s) || !track.pitWallCovers(s2.s)) continue;
    const off = -pit.innerEdge;
    for (const smp of [s, s2]) {
      const bx = smp.x + smp.nx * off, bz = smp.z + smp.nz * off;
      wallPos.push(bx, smp.y, bz, bx, smp.y + 1.05, bz);
      wallCol.push(0.30, 0.32, 0.36, 0.80, 0.82, 0.85);
    }
    wallIdx.push(w, w + 1, w + 2, w + 1, w + 3, w + 2);
    w += 4;
  }
  if (wallIdx.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
    geo.setIndex(wallIdx);
    geo.computeVertexNormals();
    const wall = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.85, side: THREE.DoubleSide,
    }));
    wall.name = 'pit-wall';
    wall.castShadow = true;
    group.add(wall);
  }

  // Garage wall behind the pits.
  const garagePos = [], garageIdx = [], garageCol = [];
  let g = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i], s2 = samples[(i + 1) % n];
    if (!covers(s) || !covers(s2)) continue;
    const off = -(pit.outerEdge + 1.0);
    for (const smp of [s, s2]) {
      const bx = smp.x + smp.nx * off, bz = smp.z + smp.nz * off;
      garagePos.push(bx, smp.y, bz, bx, smp.y + 3.4, bz);
      const light = Math.floor(smp.s / 12) % 2 === 0;
      const c = light ? [0.72, 0.74, 0.77] : [0.55, 0.57, 0.60];
      garageCol.push(c[0] * 0.6, c[1] * 0.6, c[2] * 0.6, c[0], c[1], c[2]);
    }
    garageIdx.push(g, g + 1, g + 2, g + 1, g + 3, g + 2);
    g += 4;
  }
  if (garageIdx.length) {
    const garageGeo = new THREE.BufferGeometry();
    garageGeo.setAttribute('position', new THREE.Float32BufferAttribute(garagePos, 3));
    garageGeo.setAttribute('color', new THREE.Float32BufferAttribute(garageCol, 3));
    garageGeo.setIndex(garageIdx);
    garageGeo.computeVertexNormals();
    const garages = new THREE.Mesh(garageGeo, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.8, side: THREE.DoubleSide,
    }));
    garages.name = 'pit-garages';
    group.add(garages);
  }

  // One marked box per car, out in the working lane in front of the garages.
  const boxes = pit.boxCount ?? 24;
  const boxLength = Math.max(4, Math.min(7, pit.boxSpacing - 0.6));
  for (let i = 0; i < boxes; i++) {
    const spot = track.pitBoxPointAt(track.pitBoxFor(i));
    const marker = new THREE.Mesh(
      new THREE.PlaneGeometry(4.0, boxLength),
      new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.45 })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.rotation.z = -Math.atan2(spot.sample.dx, spot.sample.dz);
    marker.position.set(spot.x, spot.y + 0.02, spot.z);
    marker.name = 'pit-box';
    group.add(marker);
  }

  /* --- the crew, waiting at every box ---
   * Instanced: 24 boxes with a crew each is 120 people, which would be far too many
   * separate objects to draw. As instances it costs two draw calls in total. */
  const spots = [
    [-1.9, 1.6], [1.9, 1.6], [-1.9, -1.6], [1.9, -1.6], [0, 3.4],
  ];
  const count = boxes * spots.length;
  const torsos = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(0.22, 0.75, 4, 8),
    new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.9 }),
    count
  );
  const heads = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.16, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.5 }),
    count
  );
  torsos.name = 'pit-crew';
  heads.name = 'pit-crew';
  torsos.castShadow = true;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const axis = new THREE.Vector3(0, 1, 0);
  let k = 0;
  for (let b = 0; b < boxes; b++) {
    const spot = track.pitBoxPointAt(track.pitBoxFor(b));
    const smp = spot.sample;
    const heading = Math.atan2(smp.dx, smp.dz);
    for (const [across, along] of spots) {
      const px = spot.x + smp.nx * across + smp.dx * along;
      const pz = spot.z + smp.nz * across + smp.dz * along;
      q.setFromAxisAngle(axis, heading + (across > 0 ? -Math.PI / 2 : Math.PI / 2));
      m.compose(new THREE.Vector3(px, spot.y + 0.95, pz), q, one);
      torsos.setMatrixAt(k, m);
      m.compose(new THREE.Vector3(px, spot.y + 1.55, pz), q, one);
      heads.setMatrixAt(k, m);
      k++;
    }
  }
  group.add(torsos, heads);
}

/** Terrain grid resolution and reach, in metres. Exported so tests can rebuild it. */
export const TERRAIN_STEP = 7;
export const TERRAIN_MARGIN = 260;

/** The terrain grid's origin and dimensions for a given track. */
export function terrainGrid(track) {
  const b = track.bounds;
  const minX = b.minX - TERRAIN_MARGIN, maxX = b.maxX + TERRAIN_MARGIN;
  const minZ = b.minZ - TERRAIN_MARGIN, maxZ = b.maxZ + TERRAIN_MARGIN;
  return {
    minX, minZ,
    cols: Math.ceil((maxX - minX) / TERRAIN_STEP) + 1,
    rows: Math.ceil((maxZ - minZ) / TERRAIN_STEP) + 1,
  };
}

/**
 * A smooth ground-height field for the landscape around a circuit.
 *
 * Taking each point's height from the single NEAREST piece of track does not work:
 * these circuits double back on themselves with tens of metres of elevation between
 * the legs, so neighbouring points snap to different legs, and the terrain spikes up
 * and buries the road. Instead every point is an inverse-distance weighted average of
 * many track samples. Close to the road the nearest samples dominate, so it tracks
 * the road height exactly; far away it eases into a gentle average of the whole
 * circuit. It is smooth everywhere by construction.
 *
 * Exported so tests can assert the terrain never rises above the road.
 */
export function terrainHeightField(track) {
  const samples = track.samples;
  const stride = Math.max(1, Math.round(samples.length / 380));
  const pts = [];
  for (let i = 0; i < samples.length; i += stride) {
    pts.push({
      x: samples[i].x, z: samples[i].z, y: samples[i].y,
      hw: samples[i].width * 0.5, grade: Math.abs(samples[i].grade),
    });
  }

  const NEAR = 45;    // within this, follow the local road height exactly
  const FAR = 200;    // beyond this, use the broad average

  return function heightAt(x, z) {
    let wsum = 0, hsum = 0, nearest = Infinity, nearestY = 0, nearestHw = 8, nearestGrade = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dx = x - p.x, dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < nearest) {
        nearest = d2; nearestY = p.y; nearestHw = p.hw; nearestGrade = p.grade;
      }
      // The +25 keeps the weight finite right on top of a sample.
      const w = 1 / (d2 + 25);
      wsum += w;
      hsum += w * p.y;
    }
    const broad = hsum / wsum;
    const dist = Math.sqrt(nearest);

    // Blend from the exact local height to the broad average. Close in, the local
    // height must win outright: a plain average of the whole circuit sits well above
    // the low-lying parts of it, which lifted the landscape up over the main straight.
    let t = (dist - NEAR) / (FAR - NEAR);
    t = t <= 0 ? 0 : (t >= 1 ? 1 : t * t * (3 - 2 * t));
    const base = nearestY * (1 - t) + broad * t;

    // Sits just under the road beside the track, then sinks away into the landscape.
    //
    // The clearance near the road is grade-aware, and that matters: the terrain is a
    // grid, and on a 7% climb the grid vertex one step uphill sits most of a metre
    // higher than the road beside it, so a flat clearance lets the interpolated
    // surface ride up over the asphalt between vertices.
    const headroom = 0.80 + nearestGrade * TERRAIN_STEP * 2.2;
    const beyond = dist - nearestHw;
    const drop = beyond < 8 ? headroom : headroom + Math.min(30, (beyond - 8) * 0.12);
    return base - drop;
  };
}

/** The terrain mesh itself: a plain grid sampled from the height field above. */
function buildTerrain(track, scenery) {
  const STEP = TERRAIN_STEP;
  const MARGIN = TERRAIN_MARGIN;

  const { minX, minZ, cols, rows } = terrainGrid(track);
  const heightAt = terrainHeightField(track);
  const pos = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = minX + c * STEP;
      const z = minZ + r * STEP;
      pos[i * 3] = x;
      pos[i * 3 + 1] = heightAt(x, z);
      pos[i * 3 + 2] = z;
      uv[i * 2] = c * 0.5;
      uv[i * 2 + 1] = r * 0.5;
    }
  }

  const idx = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, bb = a + 1, cc = a + cols, d = cc + 1;
      idx.push(a, cc, bb, bb, cc, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // The UVs above already advance half a tile per grid step, so the texture must not
  // repeat again on top of that.
  const grass = grassTexture();
  grass.repeat.set(1, 1);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    map: grass,
    color: scenery.grass || '#3f6b34',
    roughness: 1,
  }));
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  return mesh;
}

/* ---------------------------- the build --------------------------- */

const KERB_CURVATURE = 0.0055; // above this the corner gets a kerb
const KERB_WIDTH = 1.6;
const RUNOFF_WIDTH = 9;

export function buildTrackMeshes(track, scene, options = {}) {
  // 'day' | 'evening' | 'night': see data/eventTimes.js.
  const timeOfDay = options.timeOfDay || 'day';
  const group = new THREE.Group();
  const def = track.def;
  const scenery = def.scenery || {};
  const samples = track.samples;
  const n = samples.length;

  /* --- road --- */
  const roadTex = asphaltTexture();
  const roadGeo = ribbon(
    track,
    (s) => -s.width * 0.5,
    (s) => s.width * 0.5,
    0.02,
    Math.round(track.length / 14)
  );
  const road = new THREE.Mesh(
    roadGeo,
    new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.92, metalness: 0.0 })
  );
  road.name = 'road';
  road.receiveShadow = true;
  group.add(road);

  /* --- rubbered-in racing line: subtle dark band where the cars run --- */
  const lineGeo = ribbon(
    track,
    (s, i) => track.racingLine[i % n].offset - 1.5,
    (s, i) => track.racingLine[i % n].offset + 1.5,
    0.03,
    1
  );
  const rubber = new THREE.Mesh(
    lineGeo,
    new THREE.MeshBasicMaterial({ color: 0x1c1e21, transparent: true, opacity: 0.28, depthWrite: false })
  );
  rubber.name = 'racing-line';
  group.add(rubber);

  /* --- kerbs, only where the track actually bends --- */
  const kerbColor = (s, i) => {
    // ~1 m red/white blocks along the length.
    const block = Math.floor(s.s / 1.1) % 2 === 0;
    return block ? { r: 0.82, g: 0.10, b: 0.14 } : { r: 0.93, g: 0.93, b: 0.93 };
  };
  const kerbFade = (s) => Math.min(1, Math.max(0, (Math.abs(s.k) - KERB_CURVATURE * 0.5) / KERB_CURVATURE));
  for (const side of [-1, 1]) {
    const geo = ribbon(
      track,
      (s) => side * s.width * 0.5,
      (s) => side * (s.width * 0.5 + KERB_WIDTH * kerbFade(s)),
      (s) => 0.02 + 0.05 * kerbFade(s),
      1,
      kerbColor
    );
    const kerb = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 })
    );
    kerb.name = 'kerb';
    group.add(kerb);
  }

  /* --- run-off: paved-looking apron then grass, so leaving the road reads clearly --- */
  for (const side of [-1, 1]) {
    const geo = ribbon(
      track,
      (s) => side * (s.width * 0.5 + KERB_WIDTH),
      (s) => side * (s.width * 0.5 + KERB_WIDTH + RUNOFF_WIDTH),
      -0.06,
      1
    );
    const apron = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ color: 0x6f7360, roughness: 1.0 })
    );
    apron.name = 'runoff';
    group.add(apron);
  }

  /* --- pit lane --- */
  if (track.pit) buildPitLane(track, group);

  /* --- terrain --- */
  group.add(buildTerrain(track, scenery));

  /* --- barriers --- */
  const barrierOffset = def.barrierOffset ?? (KERB_WIDTH + RUNOFF_WIDTH + 1.5);
  const barrierHeight = 1.15;
  for (const side of [-1, 1]) {
    const pos = [], idx = [], col = [];
    for (let i = 0; i <= n; i++) {
      const s = samples[i % n];
      // Per-sample, because the barrier is pushed out to make room for the pit lane.
      const off = side * (s.width * 0.5 + (s.barrier ?? barrierOffset));
      const bx = s.x + s.nx * off, bz = s.z + s.nz * off;
      pos.push(bx, s.y - 0.1, bz);
      pos.push(bx, s.y + barrierHeight, bz);
      // Alternating red/white advertising-free barrier panels.
      const white = Math.floor(s.s / 9) % 2 === 0;
      const c = white ? [0.86, 0.87, 0.88] : [0.66, 0.14, 0.17];
      col.push(c[0] * 0.55, c[1] * 0.55, c[2] * 0.55, c[0], c[1], c[2]);
    }
    for (let i = 0; i < n; i++) {
      const v = i * 2;
      // Faces point inward toward the track for the -1 side, outward for +1.
      if (side < 0) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      else idx.push(v + 2, v + 1, v, v + 2, v + 3, v + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const wall = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.6, side: THREE.DoubleSide,
    }));
    wall.name = 'barrier';
    group.add(wall);
  }

  /* --- start / finish line --- */
  {
    const smp = track.sampleAtS(track.startLineS);
    const w = smp.width;
    const stripe = new THREE.Group();
    const squares = 14;
    for (let i = 0; i < squares; i++) {
      const g = new THREE.PlaneGeometry(w / squares, 1.2);
      const m = new THREE.MeshStandardMaterial({ color: i % 2 ? 0x101216 : 0xf2f4f6, roughness: 0.8 });
      const q = new THREE.Mesh(g, m);
      q.rotation.x = -Math.PI / 2;
      const lat = -w * 0.5 + (i + 0.5) * (w / squares);
      q.position.set(smp.x + smp.nx * lat, smp.y + 0.05, smp.z + smp.nz * lat);
      q.rotation.z = -Math.atan2(smp.dx, smp.dz);
      q.name = 'start-stripe';
      stripe.add(q);
    }
    group.add(stripe);

    // Grid box outlines so the standing start looks like a grid.
    const slots = track.startingGrid(TEAMS.length * 2);
    for (const slot of slots) {
      const g = new THREE.PlaneGeometry(2.4, 5.0);
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.20, depthWrite: false });
      const q = new THREE.Mesh(g, m);
      q.rotation.x = -Math.PI / 2;
      q.rotation.z = -slot.heading;
      q.position.set(slot.x, slot.y + 0.045, slot.z);
      q.name = 'grid-box';
      group.add(q);
    }

    // Start gantry over the line.
    const gantry = new THREE.Group();
    const postGeo = new THREE.BoxGeometry(0.5, 7.5, 0.5);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.6 });
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(postGeo, postMat);
      const lat = side * (w * 0.5 + 2.5);
      p.position.set(smp.x + smp.nx * lat, smp.y + 3.75, smp.z + smp.nz * lat);
      gantry.add(p);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w + 6, 1.1, 0.7), postMat);
    beam.position.set(smp.x, smp.y + 7.0, smp.z);
    beam.rotation.y = Math.atan2(smp.dx, smp.dz);
    gantry.add(beam);
    group.add(gantry);
    group.userData.gantryPos = new THREE.Vector3(smp.x, smp.y + 6.4, smp.z);
    group.userData.gantryHeading = Math.atan2(smp.dx, smp.dz);
  }

  /* --- ground --- */
  {
    const size = Math.max(
      track.bounds.maxX - track.bounds.minX,
      track.bounds.maxZ - track.bounds.minZ
    ) * 3 + 800;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({ map: grassTexture(), color: scenery.grass || '#3f6b34', roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(
      (track.bounds.minX + track.bounds.maxX) / 2,
      // Below where the terrain bottoms out, so it only fills the far horizon and
      // never pokes up through the terrain grid.
      track.bounds.minY - 30,
      (track.bounds.minZ + track.bounds.maxZ) / 2
    );
    ground.name = 'distant-ground';
    ground.receiveShadow = true;
    group.add(ground);
  }

  /* --- grandstands around the pits --- */
  const keepOut = buildGrandstands(track, group, timeOfDay);
  // The pit buildings and the lane itself are no place for a tree either.
  if (track.pit) {
    const pit = track.pit;
    keepOut.push((x, z) => {
      const loc = track.locate(x, z);
      return track.pitStretchCovers(loc.s) && loc.lateral < 0
        && -loc.lateral < pit.outerEdge + 12;
    });
  }

  /* --- trees, dotted outside the barriers ---
   *
   * Placed by picking a point on the lap and stepping out sideways from it. On a
   * circuit that doubles back on itself, stepping out from one leg can land squarely
   * on another - which is how trees used to end up growing in the middle of the road.
   * So every spot is checked against the WHOLE circuit, not just the leg it was
   * measured from, and against the grandstands and pit buildings, before a tree goes
   * there. A spot that fails is simply tried again somewhere else. */
  if (scenery.trees !== false) {
    const count = 340;
    const heightAt = terrainHeightField(track);
    const spots = [];
    for (let attempt = 0; attempt < count * 6 && spots.length < count; attempt++) {
      const s = samples[Math.floor(Math.random() * n)];
      const side = Math.random() > 0.5 ? 1 : -1;
      const off = side * (s.width * 0.5 + barrierOffset + 8 + Math.random() * 70);
      const along = (Math.random() - 0.5) * 30;
      const x = s.x + s.nx * off + s.dx * along;
      const z = s.z + s.nz * off + s.dz * along;
      if (!clearOfCircuit(track, x, z, 7)) continue;
      if (keepOut.some((k) => k(x, z))) continue;
      spots.push({ x, z });
    }
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 2.2, 5);
    const crownGeo = new THREE.ConeGeometry(2.3, 6.5, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
    const crownMat = new THREE.MeshStandardMaterial({ color: scenery.hills || '#33562b', roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, spots.length));
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, Math.max(1, spots.length));
    trunks.count = crowns.count = spots.length;
    trunks.name = 'tree'; crowns.name = 'tree';
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    spots.forEach(({ x, z }, i) => {
      // Stood on the ground where it grows, not at the height of the road it was
      // measured from.
      const ground = heightAt(x, z);
      const sc = 0.7 + Math.random() * 0.9;
      scl.set(sc, sc * (0.8 + Math.random() * 0.6), sc);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 7);
      m.compose(new THREE.Vector3(x, ground + 1.1 * scl.y, z), q, scl);
      trunks.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, ground + (2.2 + 3.25) * scl.y, z), q, scl);
      crowns.setMatrixAt(i, m);
    });
    group.add(trunks, crowns);
  }

  /* --- floodlights, for the evening and the night --- */
  if (timeOfDay !== 'day') buildFloodlights(track, group, timeOfDay, keepOut);

  scene.add(group);
  return group;
}

/* ---------------------------- placement ---------------------------- */

/**
 * Is this point at least `margin` metres clear of the barrier, everywhere on the
 * circuit? Asks the track which piece of road is nearest - whichever leg of the lap
 * that turns out to be - and measures from that.
 */
function clearOfCircuit(track, x, z, margin) {
  const loc = track.locate(x, z);
  const barrier = loc.sample.barrier ?? track.def.barrierOffset ?? 12.1;
  if (Math.abs(loc.lateral) < loc.width * 0.5 + barrier + margin) return false;
  // locate measures from the nearest SAMPLE, which near the inside of a hairpin can
  // be the wrong one; a straight-line check against a sparse set of samples covers it.
  const S = track.samples;
  const reach = loc.width * 0.5 + barrier + margin;
  for (let i = 0; i < S.length; i += 4) {
    const dx = S[i].x - x, dz = S[i].z - z;
    if (dx * dx + dz * dz < reach * reach) return false;
  }
  return true;
}

/* --------------------------- grandstands --------------------------- */

/** Shirt colours for the crowd: every team's colours, plus plenty of everyday ones. */
function crowdPalette() {
  const out = ['#d8d8d8', '#202428', '#c03030', '#2a5ab0', '#e8c020', '#f0f0f0', '#3a7a3a'];
  for (const t of TEAMS) out.push(t.primary, t.primary, t.secondary);
  return out.map((c) => new THREE.Color(c));
}

/**
 * Covered grandstands around the pits: a long run of them facing the pit straight
 * from across the circuit, and two raised stands behind the garages, so the crowd
 * look down on the pit lane the way they do at a real Grand Prix.
 *
 * Every stand is set back behind the barrier and checked against the whole circuit
 * before it is built, so none can sit on the road, the pit lane or the pit exit. The
 * stands are scenery: nothing drives into them, so they cannot block anything.
 *
 * Built into ONE merged mesh for the structures and ONE instanced mesh for the
 * spectators, so a grandstand full of people costs two draw calls in total.
 *
 * @returns predicates (x, z) => true for the ground each stand covers, so trees and
 *          floodlight towers keep off it
 */
function buildGrandstands(track, group, timeOfDay) {
  const def = track.def;
  const pit = track.pit;
  const L = track.length;
  const parts = [];
  const people = [];
  const keepOut = [];
  const palette = crowdPalette();

  const TIERS = 9;
  const TIER_DEPTH = 1.9;
  const TIER_RISE = 0.85;
  const LENGTH = 40;

  /**
   * One stand, centred at `s` along the lap on side `side` (+1 = +lateral, the side
   * away from the pits; -1 = the pit side). `front` is how far from the centreline
   * its front row starts, `lift` how high the first tier sits off the ground.
   */
  const stand = (s, side, front, lift) => {
    const smp = track.sampleAtS(s);
    const depth = TIERS * TIER_DEPTH + 1.5;

    // Clear of every bit of road, all the way round its footprint - not only the
    // straight it faces, but any other leg of the circuit that passes behind it.
    for (let a = -LENGTH / 2; a <= LENGTH / 2; a += 10) {
      for (let d = 0; d <= depth; d += depth / 3) {
        const smpA = track.sampleAtS(s + a);
        const lat = side * (front + d);
        const x = smpA.x + smpA.nx * lat, z = smpA.z + smpA.nz * lat;
        const loc = track.locate(x, z);
        const barrier = loc.sample.barrier ?? def.barrierOffset ?? 12.1;
        // Within the barrier of the leg it faces is fine only for that leg, and only
        // because `front` already starts behind it; anything else rules it out.
        const facing = Math.abs(track.deltaS(loc.s, s + a)) < 30;
        const limit = loc.width * 0.5 + barrier + (facing ? 0.5 : 4);
        if (Math.abs(loc.lateral) < limit) return false;
        if (pit && track.inPitLane(loc.s, loc.lateral)) return false;
      }
    }

    /* Local frame: +X runs away from the track, +Y up, +Z along it. */
    const out = new THREE.Vector3(smp.nx * side, 0, smp.nz * side);
    const up = new THREE.Vector3(0, 1, 0);
    const along = new THREE.Vector3().crossVectors(out, up);
    const base = new THREE.Matrix4().makeBasis(out, up, along)
      .setPosition(smp.x + smp.nx * side * front, smp.y, smp.z + smp.nz * side * front);
    const box = (w, h, d, x, y, z, color) => {
      const m = new THREE.Matrix4().makeTranslation(x, y, z).premultiply(base);
      parts.push({ geo: new THREE.BoxGeometry(w, h, d), color, matrix: m });
    };

    // The understructure the tiers stand on, then the tiers themselves.
    if (lift > 0) box(depth, lift, LENGTH, depth / 2, lift / 2, 0, '#5d6268');
    for (let t = 0; t < TIERS; t++) {
      const top = lift + (t + 1) * TIER_RISE;
      box(TIER_DEPTH, TIER_RISE, LENGTH, t * TIER_DEPTH + TIER_DEPTH / 2,
        top - TIER_RISE / 2, 0, t % 2 ? '#8a9096' : '#7c8288');
      // A row of seats along the front edge of each tier.
      box(0.5, 0.42, LENGTH - 0.6, t * TIER_DEPTH + 0.55, top + 0.21, 0,
        side > 0 ? '#2d4f8a' : '#7a2a2a');
    }
    const height = lift + TIERS * TIER_RISE;
    // Back wall and the two ends.
    box(0.4, height + 4.4, LENGTH, depth, (height + 4.4) / 2, 0, '#6a7076');
    for (const e of [-1, 1]) {
      box(depth, height + 1.2, 0.4, depth / 2, (height + 1.2) / 2, e * LENGTH / 2, '#6a7076');
    }
    // Front: an advertising hoarding along the bottom, and a catch fence above it.
    box(0.3, Math.max(1.2, lift + 1.0), LENGTH, -0.4, Math.max(0.6, (lift + 1.0) / 2), 0, '#e8ecef');
    box(0.08, 2.6, LENGTH, -0.9, Math.max(1.2, lift + 1.0) + 1.3, 0, '#3a3e44');
    // The roof, cantilevered out over the front rows, on columns at the back.
    const roofY = height + 4.4;
    box(depth + 2.5, 0.35, LENGTH + 1.5, depth / 2 - 1.0, roofY, 0, '#dfe3e6');
    for (let z = -LENGTH / 2; z <= LENGTH / 2 + 0.01; z += LENGTH / 4) {
      box(0.35, roofY, 0.35, depth - 0.2, roofY / 2, z, '#4a4f55');
    }
    // A strip of lights under the front edge of the roof, lit after dark.
    box(0.3, 0.12, LENGTH, -0.8, roofY - 0.25, 0,
      timeOfDay === 'day' ? '#9aa0a6' : '#fff6d8');

    // The crowd: most seats taken, every shirt a different colour.
    for (let t = 0; t < TIERS; t++) {
      const top = lift + (t + 1) * TIER_RISE;
      for (let z = -LENGTH / 2 + 0.6; z < LENGTH / 2 - 0.4; z += 0.68) {
        if (Math.random() < 0.13) continue;
        const local = new THREE.Vector3(
          t * TIER_DEPTH + 0.95 + (Math.random() - 0.5) * 0.2, top + 0.5,
          z + (Math.random() - 0.5) * 0.15);
        people.push({
          pos: local.applyMatrix4(base),
          color: palette[Math.floor(Math.random() * palette.length)],
          stand: Math.random() < 0.3,        // some on their feet
          yaw: Math.atan2(-out.x, -out.z),   // facing the track
        });
      }
    }

    // Keep trees and towers off the ground it stands on.
    const cx = smp.x + smp.nx * side * (front + depth / 2);
    const cz = smp.z + smp.nz * side * (front + depth / 2);
    const r = Math.hypot(LENGTH / 2, depth / 2) + 6;
    keepOut.push((x, z) => (x - cx) * (x - cx) + (z - cz) * (z - cz) < r * r);
    return true;
  };

  /* Across from the pits: a run of stands down the whole pit straight. The barrier
   * is drawn pushed out along the pit stretch on both sides, so each stand starts
   * behind the furthest the barrier reaches over its own length. */
  const barrierNear = (s) => {
    let most = def.barrierOffset ?? 12.1;
    for (let a = -LENGTH / 2 - 5; a <= LENGTH / 2 + 5; a += 5) {
      most = Math.max(most, track.sampleAtS(s + a).barrier ?? most);
    }
    return most;
  };
  const fromS = pit ? pit.entryS : 0;
  const run = pit ? track.deltaS(pit.entryS, pit.exitS) : 200;
  const count = Math.max(2, Math.min(6, Math.floor(run / (LENGTH + 6))));
  for (let k = 0; k < count; k++) {
    const s = track.wrapS(fromS + run * ((k + 0.5) / count));
    stand(s, 1, track.sampleAtS(s).width * 0.5 + barrierNear(s) + 4, 0);
  }

  /* Behind the garages: raised, so the crowd can see over them into the pit lane. */
  if (pit) {
    for (const f of [0.3, 0.7]) {
      const s = track.wrapS(pit.entryS + run * f);
      const smp = track.sampleAtS(s);
      const back = Math.max(pit.outerEdge + 3.5, smp.width * 0.5 + barrierNear(s) + 2.5);
      stand(s, -1, back, 4.2);
    }
  }

  if (parts.length) {
    const mesh = new THREE.Mesh(mergeParts(parts), new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.85,
    }));
    mesh.name = 'grandstand';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  if (people.length) {
    const bodyGeo = new THREE.BoxGeometry(0.42, 0.62, 0.3);
    const headGeo = new THREE.SphereGeometry(0.13, 6, 5);
    const bodies = new THREE.InstancedMesh(bodyGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.9 }), people.length);
    const heads = new THREE.InstancedMesh(headGeo,
      new THREE.MeshStandardMaterial({ color: 0xc89a7a, roughness: 0.8 }), people.length);
    bodies.name = 'crowd'; heads.name = 'crowd';
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const yAxis = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    people.forEach((person, i) => {
      q.setFromAxisAngle(yAxis, person.yaw);
      const rise = person.stand ? 0.35 : 0;
      p.copy(person.pos); p.y += rise;
      m.compose(p, q, one);
      bodies.setMatrixAt(i, m);
      bodies.setColorAt(i, person.color);
      p.y += 0.46;
      m.compose(p, q, one);
      heads.setMatrixAt(i, m);
    });
    bodies.instanceColor.needsUpdate = true;
    group.add(bodies, heads);
  }

  return keepOut;
}

/* --------------------------- floodlights --------------------------- */

/**
 * Light towers all the way round the circuit, lit for an evening or a night race.
 *
 * Real lights are expensive - every one is paid for by every pixel of every surface -
 * so the towers carry glowing lamp heads, and the light they throw is drawn as soft
 * pools on the road beneath them. The actual illumination of the circuit comes from
 * the floodlight key light in buildEnvironment, which is what lights the cars too.
 */
function buildFloodlights(track, group, timeOfDay, keepOut) {
  const spacing = 70;
  const towers = [];
  let side = 1;
  for (let s = 0; s < track.length; s += spacing) {
    const smp = track.sampleAtS(s);
    side = -side;
    const barrier = smp.barrier ?? track.def.barrierOffset ?? 12.1;
    const off = smp.width * 0.5 + barrier + 3;
    const x = smp.x + smp.nx * side * off, z = smp.z + smp.nz * side * off;
    if (!clearOfCircuit(track, x, z, 1.5)) continue;
    if (keepOut.some((k) => k(x, z))) continue;
    if (track.pit && track.inPitLane(s, side * off)) continue;
    towers.push({ x, z, y: smp.y, smp, side, off });
  }
  if (!towers.length) return;

  const HEIGHT = 17;
  const poles = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.22, 0.32, HEIGHT, 6),
    new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.7 }),
    towers.length);
  const lampColor = timeOfDay === 'night' ? 0xfff8e8 : 0xffe2b0;
  const heads = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.2, 1.1, 0.5),
    new THREE.MeshBasicMaterial({ color: lampColor }),
    towers.length);
  const pools = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 24),
    new THREE.MeshBasicMaterial({
      color: timeOfDay === 'night' ? 0xfff4dc : 0xffd9a0,
      transparent: true,
      opacity: timeOfDay === 'night' ? 0.16 : 0.06,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
    towers.length);
  poles.name = heads.name = pools.name = 'floodlight';

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  towers.forEach((t, i) => {
    const heading = Math.atan2(t.smp.dx, t.smp.dz);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    m.compose(new THREE.Vector3(t.x, t.y + HEIGHT / 2 - 1, t.z), q, one);
    poles.setMatrixAt(i, m);
    // The lamp head leans out over the road, facing it.
    const lean = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading)), t.side * 0.5);
    m.compose(new THREE.Vector3(t.x - t.smp.nx * t.side * 1.2, t.y + HEIGHT - 0.6,
      t.z - t.smp.nz * t.side * 1.2), lean.multiply(q), one);
    heads.setMatrixAt(i, m);
    // The pool of light it throws, on the near half of the road.
    const lat = t.side * Math.max(0, t.smp.width * 0.25);
    const r = Math.max(9, t.smp.width * 0.9);
    m.compose(new THREE.Vector3(t.smp.x + t.smp.nx * lat, t.smp.y + 0.08,
      t.smp.z + t.smp.nz * lat), flat, new THREE.Vector3(r, r, r));
    pools.setMatrixAt(i, m);
  });
  group.add(poles, heads, pools);
}

/** A graded sky dome - much less flat than a single background colour. */
function buildSkyDome(topColor, horizonColor, glowColor = null) {
  const { c, ctx } = makeCanvas(4, 128);
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.00, topColor);
  grad.addColorStop(0.55, horizonColor);
  if (glowColor) grad.addColorStop(0.50, horizonColor);
  grad.addColorStop(1.00, glowColor || horizonColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2200, 24, 16),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  dome.renderOrder = -1;
  return dome;
}

/**
 * The lighting recipe for each event time. `sunOffset` is where the main light sits
 * relative to the car it is following (see Game.aimSunAt): high overhead at midday,
 * low on the horizon at sunset - which is what makes the long shadows - and straight
 * down from above at night, where it stands in for the floodlights.
 */
const LIGHTING = {
  evening: {
    sky: '#f2a060', skyTop: '#3c3f7a', glow: '#ff8a3a',
    fog: '#e8946a', fogNear: 420, fogFar: 1900,
    hemiSky: 0xffb486, hemiGround: 0x3a2e24, hemi: 0.62,
    sunColor: 0xffa458, sunIntensity: 2.0,
    sunOffset: [520, 120, 210],
    sunDisc: 0xffc070,
  },
  night: {
    sky: '#141a2e', skyTop: '#03050c', glow: null,
    fog: '#0c1120', fogNear: 260, fogFar: 1500,
    hemiSky: 0x8a9ab8, hemiGround: 0x2a2e38, hemi: 0.75,
    sunColor: 0xeef2ff, sunIntensity: 1.65,
    sunOffset: [60, 420, 40],
    stars: true,
  },
};

/** Sky, fog and lighting to match a track's scenery block and the event time. */
export function buildEnvironment(track, scene, renderer, timeOfDay = 'day') {
  const scenery = track.def.scenery || {};
  const recipe = LIGHTING[timeOfDay];

  if (!recipe) {
    // Day: the circuit's own sky, exactly as it has always been.
    const sky = new THREE.Color(scenery.sky || '#8fc4e8');
    scene.background = sky;
    scene.fog = new THREE.Fog(sky, 500, 2100);
    scene.add(buildSkyDome(scenery.skyTop || '#3f7fc4', scenery.sky || '#8fc4e8'));
    const hemi = new THREE.HemisphereLight(sky.getHex(), 0x4a5a3a, 0.85);
    scene.add(hemi);
    const sun = makeSun(0xfff4e0, 2.1, [220, 380, 140]);
    scene.add(sun, sun.target);
    return { sun, hemi };
  }

  const sky = new THREE.Color(recipe.sky);
  scene.background = sky;
  scene.fog = new THREE.Fog(new THREE.Color(recipe.fog), recipe.fogNear, recipe.fogFar);
  scene.add(buildSkyDome(recipe.skyTop, recipe.sky, recipe.glow));

  const hemi = new THREE.HemisphereLight(recipe.hemiSky, recipe.hemiGround, recipe.hemi);
  scene.add(hemi);
  const sun = makeSun(recipe.sunColor, recipe.sunIntensity, recipe.sunOffset);
  scene.add(sun, sun.target);

  const cx = (track.bounds.minX + track.bounds.maxX) / 2;
  const cz = (track.bounds.minZ + track.bounds.maxZ) / 2;

  if (recipe.sunDisc) {
    // The sun itself, sitting low on the horizon in the direction the light comes from.
    const [ox, oy, oz] = recipe.sunOffset;
    const dir = new THREE.Vector3(ox, oy, oz).normalize();
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(90, 32),
      new THREE.MeshBasicMaterial({ color: recipe.sunDisc, fog: false, depthWrite: false })
    );
    disc.position.set(cx + dir.x * 2000, dir.y * 2000, cz + dir.z * 2000);
    disc.lookAt(cx, 0, cz);
    disc.renderOrder = -1;
    disc.name = 'sun-disc';
    scene.add(disc);
  }

  if (recipe.stars) {
    const count = 900;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // Upper hemisphere only, nothing below the horizon.
      const a = Math.random() * Math.PI * 2;
      const e = 0.12 + Math.random() * 1.4;
      pos[i * 3] = cx + Math.cos(a) * Math.cos(e) * 2000;
      pos[i * 3 + 1] = Math.sin(e) * 2000;
      pos[i * 3 + 2] = cz + Math.sin(a) * Math.cos(e) * 2000;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const stars = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xffffff, size: 2.2, sizeAttenuation: false, fog: false, depthWrite: false,
    }));
    stars.name = 'stars';
    stars.renderOrder = -1;
    scene.add(stars);
  }

  return { sun, hemi };
}

/** The main shadow-casting light. Its offset from the car it follows is kept on it. */
function makeSun(color, intensity, offset) {
  const sun = new THREE.DirectionalLight(color, intensity);
  sun.position.set(offset[0], offset[1], offset[2]);
  sun.userData.offset = offset;
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const span = 140;
  sun.shadow.camera.left = -span;
  sun.shadow.camera.right = span;
  sun.shadow.camera.top = span;
  sun.shadow.camera.bottom = -span;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 1400;
  sun.shadow.bias = -0.0007;
  return sun;
}
