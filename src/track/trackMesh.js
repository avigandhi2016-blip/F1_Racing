/**
 * Turns a Track (pure geometry) into three.js meshes: road surface, kerbs, run-off,
 * barriers, start/finish line, rubbered-in racing line, grass, trees, grandstands.
 *
 * Everything is generated in code - no downloaded models or textures - and packed
 * into a handful of meshes so a lap costs only a few draw calls (spec section 13).
 */
import * as THREE from '../../vendor/three.module.js';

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

  // A white line down the middle of the lane, and the boxes themselves.
  // Collapses to zero width outside the pit stretch, so it does not run a stray
  // white line all the way around the circuit.
  const lineGeo = ribbon(
    track,
    (s) => -pit.innerEdge - (covers(s) ? 0.2 : 0),
    (s) => -pit.innerEdge - (covers(s) ? 0.5 : 0),
    -0.02,
    1
  );
  const pitLine = new THREE.Mesh(lineGeo, new THREE.MeshBasicMaterial({ color: 0xe8ecef }));
  pitLine.name = 'pit-line';
  group.add(pitLine);

  // Garage wall behind the pits.
  const wallPos = [], wallIdx = [], wallCol = [];
  let v = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i], s2 = samples[(i + 1) % n];
    if (!covers(s) || !covers(s2)) continue;
    const off = -(pit.outerEdge + 1.0);
    for (const smp of [s, s2]) {
      const bx = smp.x + smp.nx * off, bz = smp.z + smp.nz * off;
      wallPos.push(bx, smp.y, bz, bx, smp.y + 3.4, bz);
      const light = Math.floor(smp.s / 12) % 2 === 0;
      const c = light ? [0.72, 0.74, 0.77] : [0.55, 0.57, 0.60];
      wallCol.push(c[0] * 0.6, c[1] * 0.6, c[2] * 0.6, c[0], c[1], c[2]);
    }
    wallIdx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    v += 4;
  }
  if (wallIdx.length) {
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
    wallGeo.setIndex(wallIdx);
    wallGeo.computeVertexNormals();
    const wall = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.8, side: THREE.DoubleSide,
    }));
    wall.name = 'pit-garages';
    group.add(wall);
  }

  // One marked box per car, spread along the lane.
  for (let i = 0; i < 14; i++) {
    const spot = track.pitPointAt(track.pitBoxFor(i));
    const marker = new THREE.Mesh(
      new THREE.PlaneGeometry(4.0, 7),
      new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.45 })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.rotation.z = -Math.atan2(spot.sample.dx, spot.sample.dz);
    marker.position.set(spot.x, spot.y + 0.02, spot.z);
    marker.name = 'pit-box';
    group.add(marker);
  }

  /* --- the crew, waiting at every box ---
   * Instanced: 14 boxes with a crew each is 70 people, which would be far too many
   * separate objects to draw. As instances it costs two draw calls in total. */
  const spots = [
    [-1.9, 1.6], [1.9, 1.6], [-1.9, -1.6], [1.9, -1.6], [0, 3.4],
  ];
  const count = 14 * spots.length;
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
  for (let b = 0; b < 14; b++) {
    const spot = track.pitPointAt(track.pitBoxFor(b));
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

export function buildTrackMeshes(track, scene) {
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
    const slots = track.startingGrid(14);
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

  /* --- trees, dotted outside the barriers --- */
  if (scenery.trees !== false) {
    const count = 340;
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 2.2, 5);
    const crownGeo = new THREE.ConeGeometry(2.3, 6.5, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
    const crownMat = new THREE.MeshStandardMaterial({ color: scenery.hills || '#33562b', roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
    trunks.name = 'tree'; crowns.name = 'tree';
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const s = samples[Math.floor(Math.random() * n)];
      const side = Math.random() > 0.5 ? 1 : -1;
      const off = side * (s.width * 0.5 + barrierOffset + 8 + Math.random() * 70);
      const along = (Math.random() - 0.5) * 30;
      const x = s.x + s.nx * off + s.dx * along;
      const z = s.z + s.nz * off + s.dz * along;
      const sc = 0.7 + Math.random() * 0.9;
      scl.set(sc, sc * (0.8 + Math.random() * 0.6), sc);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 7);
      m.compose(new THREE.Vector3(x, s.y + 1.1 * scl.y, z), q, scl);
      trunks.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, s.y + (2.2 + 3.25) * scl.y, z), q, scl);
      crowns.setMatrixAt(i, m);
    }
    group.add(trunks, crowns);
  }

  /* --- grandstands along the main straight --- */
  {
    const smp = track.sampleAtS(track.startLineS);
    const standMat = new THREE.MeshStandardMaterial({ color: 0x7d8288, roughness: 0.8 });
    const crowdMat = new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 1 });
    for (let k = 0; k < 4; k++) {
      const s = track.sampleAtS(track.startLineS + 40 - k * 60);
      const side = -1;
      const off = side * (s.width * 0.5 + barrierOffset + 9);
      // Rotating by the track heading maps local X across the track and local Z
      // along it, so the 50 m span must be the Z dimension. Built the other way
      // round, a grandstand becomes a 50 m wall reaching out across the road.
      const base = new THREE.Mesh(new THREE.BoxGeometry(16, 8, 50), standMat);
      base.name = 'grandstand';
      base.position.set(s.x + s.nx * off, s.y + 4, s.z + s.nz * off);
      base.rotation.y = Math.atan2(s.dx, s.dz);
      group.add(base);
      const crowd = new THREE.Mesh(new THREE.BoxGeometry(14, 1.2, 48), crowdMat);
      crowd.name = 'crowd';
      crowd.position.set(s.x + s.nx * off, s.y + 8.4, s.z + s.nz * off);
      crowd.rotation.y = base.rotation.y;
      group.add(crowd);
    }
  }

  scene.add(group);
  return group;
}

/** A graded sky dome - much less flat than a single background colour. */
function buildSkyDome(topColor, horizonColor) {
  const { c, ctx } = makeCanvas(4, 128);
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.00, topColor);
  grad.addColorStop(0.55, horizonColor);
  grad.addColorStop(1.00, horizonColor);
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

/** Sky, fog and lighting to match a track's scenery block. */
export function buildEnvironment(track, scene, renderer) {
  const scenery = track.def.scenery || {};
  const sky = new THREE.Color(scenery.sky || '#8fc4e8');
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 500, 2100);
  scene.add(buildSkyDome(scenery.skyTop || '#3f7fc4', scenery.sky || '#8fc4e8'));

  const hemi = new THREE.HemisphereLight(sky.getHex(), 0x4a5a3a, 0.85);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff4e0, 2.1);
  sun.position.set(300, 500, 180);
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
  scene.add(sun);
  scene.add(sun.target);

  return { sun, hemi };
}
