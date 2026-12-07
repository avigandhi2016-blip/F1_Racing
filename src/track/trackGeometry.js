/**
 * Track geometry builder (Product Spec section 4).
 *
 * A circuit is authored as a chain of segments - straights and arcs - which is how
 * real circuits are described. From that we build:
 *   - a uniformly sampled centreline (position, tangent, lateral normal, curvature)
 *   - elevation
 *   - a minimum-curvature racing line spline for the AI
 *   - a speed profile along that line (grip + braking limited)
 *   - checkpoints for lap validation
 *   - a spatial hash so "which surface am I on?" is O(1) per car per frame
 *
 * Authoring rules for a segment list:
 *   straight: { s: <length m>, g?: <grade, rise/run> }
 *   arc:      { r: <radius m>, a: <angle deg, + turns RIGHT / - turns LEFT>,
 *               g?: <grade>, w?: <width m>, fix?: <true to protect from the solver> }
 * Arc angles must sum to +360 for a clockwise lap or -360 for an anticlockwise one.
 * Anything short of the loop closing exactly is fixed by solveClosure below.
 */

const DEG = Math.PI / 180;

/** Sample spacing along the centreline, in metres. */
const SAMPLE_STEP = 2.0;

/* ------------------------------------------------------------------ *
 * 1. Integrate the segment chain into a raw polyline
 * ------------------------------------------------------------------ */

function integrateSegments(segments, defaultWidth) {
  const pts = [];
  let x = 0, z = 0, y = 0, heading = 0; // heading 0 = +Z
  let width = defaultWidth;

  const push = () => pts.push({ x, y, z, width });
  push();

  for (const seg of segments) {
    const grade = seg.g || 0;
    if (seg.w) width = seg.w;

    if (seg.s !== undefined) {
      // Straight: step along in ~2 m pieces so elevation and width interpolate.
      const n = Math.max(1, Math.round(seg.s / SAMPLE_STEP));
      const step = seg.s / n;
      for (let i = 0; i < n; i++) {
        x += Math.sin(heading) * step;
        z += Math.cos(heading) * step;
        y += grade * step;
        push();
      }
    } else {
      // Arc: rotate the heading while stepping along the arc length.
      const angle = seg.a * DEG;
      const arcLen = Math.abs(angle) * seg.r;
      const n = Math.max(2, Math.round(arcLen / SAMPLE_STEP));
      const dAngle = angle / n;
      const step = arcLen / n;
      for (let i = 0; i < n; i++) {
        heading += dAngle;
        x += Math.sin(heading) * step;
        z += Math.cos(heading) * step;
        y += grade * step;
        push();
      }
    }
  }
  return pts;
}

/* ------------------------------------------------------------------ *
 * 1b. Closure solver
 * ------------------------------------------------------------------ */

/** Solves a symmetric 3x3 system by Gaussian elimination. Null if singular. */
function solve3x3(M, rhs) {
  const a = [
    [M[0][0], M[0][1], M[0][2], rhs[0]],
    [M[1][0], M[1][1], M[1][2], rhs[1]],
    [M[2][0], M[2][1], M[2][2], rhs[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      for (let c = col; c < 4; c++) a[r][c] -= f * a[col][c];
    }
  }
  return [a[0][3] / a[0][0], a[1][3] / a[1][1], a[2][3] / a[2][2]];
}

/**
 * Adjust straight lengths and corner radii so the lap closes on itself exactly.
 *
 * Where the lap ends up is a LINEAR function of both:
 *   - a straight contributes  length * (sin h, cos h)
 *   - an arc contributes      radius * (a fixed vector set by its angle and entry
 *     heading), because scaling the radius scales the arc uniformly
 * and headings depend only on corner ANGLES, which the solver never touches. So
 * closing the loop is one exact least-squares problem. It is solved for the
 * smallest weighted set of changes that does the job: straights move readily,
 * radii resist (they carry the character of the corner), and any segment marked
 * `fix: true` is never touched at all.
 *
 * Grades are separately balanced so the lap returns to its starting height.
 *
 * Returns { segments, report } where report describes what had to change.
 */
export function solveClosure(segments) {
  const segs = segments.map((s) => ({ ...s }));
  const original = segments.map((s) => ({ ...s }));

  /**
   * Walk the loop, recording how the end point moves per unit of each parameter.
   *   straight length: (sin h, cos h)
   *   corner radius:   (arc displacement) / r, since scaling r scales the arc
   *   corner angle:    opening a corner by d0 rotates EVERYTHING after it about the
   *                    corner's start, so the end point sweeps perpendicular to the
   *                    line from that corner to the finish. Exact, and the reason a
   *                    tiny angle change can close a lap that lengths alone cannot.
   */
  const measure = () => {
    let heading = 0, x = 0, z = 0;
    const params = [];
    const pivots = [];
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (seg.s !== undefined) {
        const ux = Math.sin(heading), uz = Math.cos(heading);
        params.push({ i, kind: 's', value: seg.s, ux, uz });
        x += ux * seg.s;
        z += uz * seg.s;
      } else {
        // Must match integrateSegments exactly, or the solver chases a phantom error.
        const angle = seg.a * DEG;
        const arcLen = Math.abs(angle) * seg.r;
        const n = Math.max(2, Math.round(arcLen / SAMPLE_STEP));
        const dA = angle / n, step = arcLen / n;
        let ax = 0, az = 0;
        for (let k = 0; k < n; k++) {
          heading += dA;
          ax += Math.sin(heading) * step;
          az += Math.cos(heading) * step;
        }
        params.push({ i, kind: 'r', value: seg.r, ux: ax / seg.r, uz: az / seg.r });
        // Angle parameter, with the pivot recorded so its derivative can be filled
        // in once the finishing point is known.
        params.push({ i, kind: 'a', value: seg.a, pivotX: x, pivotZ: z });
        pivots.push(params[params.length - 1]);
        x += ax; z += az;
      }
    }
    // Rotating the remainder about the pivot sweeps the end point perpendicular to
    // the vector from pivot to end. DEG converts to "per degree of angle".
    for (const p of pivots) {
      p.ux = (z - p.pivotZ) * DEG;
      p.uz = -(x - p.pivotX) * DEG;
    }
    return { errX: x, errZ: z, params };
  };

  const before = measure();
  const locked = new Set();
  // How readily each kind of parameter gives way, and how far it may travel.
  // Angles are very stiff: they are the character of the circuit, and are only
  // leaned on when lengths and radii cannot close the lap by themselves.
  const stiffness = { s: 1.0, r: 0.18, a: 0.012 };
  const bounds = { s: [0.3, 3.0], r: [0.65, 1.5], a: [0.82, 1.18] };
  const key = { s: 's', r: 'r', a: 'a' };

  for (let iter = 0; iter < 40; iter++) {
    const { errX, errZ, params } = measure();
    if (Math.hypot(errX, errZ) < 1e-7) break;

    const free = params.filter((p) => !locked.has(`${p.i}${p.kind}`) && !original[p.i].fix);
    if (!free.length) break;

    /* Weighted minimum-norm solution of  A dp = -e  with THREE rows: the two
     * position errors, and a third holding the sum of the corner angles fixed. That
     * third row matters - the angles must still add up to a full 360 degree lap, or
     * the circuit stops being a closed loop at all. */
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const p of free) {
      const w = Math.abs(p.value) * stiffness[p.kind];
      const row = [p.ux, p.uz, p.kind === 'a' ? 1 : 0];
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) M[a][b] += w * row[a] * row[b];
      }
    }
    const rhs = [-errX, -errZ, 0];
    const lambda = solve3x3(M, rhs);
    if (!lambda) break;   // degenerate - nothing left to push on

    for (const p of free) {
      const w = Math.abs(p.value) * stiffness[p.kind];
      const row = [p.ux, p.uz, p.kind === 'a' ? 1 : 0];
      const step = w * (row[0] * lambda[0] + row[1] * lambda[1] + row[2] * lambda[2]);
      const base = original[p.i][key[p.kind]];
      const [lo, hi] = bounds[p.kind];
      let next = p.value + step;
      // Clamp against the ORIGINAL authored value, not the current one, so
      // repeated iterations cannot compound into a runaway stretch. Angles are
      // clamped on magnitude so a corner can never flip direction.
      const min = base >= 0 ? base * lo : base * hi;
      const max = base >= 0 ? base * hi : base * lo;
      if (next < min) { next = min; locked.add(`${p.i}${p.kind}`); }
      if (next > max) { next = max; locked.add(`${p.i}${p.kind}`); }
      segs[p.i][key[p.kind]] = next;
    }
    // Keep iterating: rotating the remainder of the lap is only linear for small
    // steps, so a few passes are needed to converge.
  }

  // Balance elevation: the sum of grade * length over the lap must be zero.
  let riseErr = 0, sumL2 = 0;
  const lengthOf = (seg) => (seg.s !== undefined ? seg.s : Math.abs(seg.a) * DEG * seg.r);
  for (const seg of segs) {
    const L = lengthOf(seg);
    riseErr += (seg.g || 0) * L;
    if (seg.g) sumL2 += L * L;
  }
  if (sumL2 > 0 && Math.abs(riseErr) > 1e-9) {
    for (const seg of segs) {
      if (!seg.g) continue;
      seg.g -= (riseErr * lengthOf(seg)) / sumL2;
    }
  }

  const after = measure();
  const changes = before.params.map((p, j) => ({
    index: p.i,
    kind: p.kind,
    from: p.value,
    to: after.params[j].value,
  }));
  const worst = (kind) =>
    changes.filter((c) => c.kind === kind)
      .reduce((m, c) => Math.max(m, Math.abs(c.to / c.from - 1)), 0);
  return {
    segments: segs,
    report: {
      errorBefore: Math.hypot(before.errX, before.errZ),
      errorAfter: Math.hypot(after.errX, after.errZ),
      maxStretch: worst('s'),
      maxRadiusChange: worst('r'),
      changes,
    },
  };
}

/**
 * Absorb any residual closure error with a correction that is linear in distance
 * travelled - a tiny uniform shear rather than a kink. Because start and end
 * tangents are already parallel (total turn = 360 degrees), they stay parallel.
 */
function closeLoop(pts) {
  const first = pts[0];
  const last = pts[pts.length - 1];
  const ex = last.x - first.x;
  const ey = last.y - first.y;
  const ez = last.z - first.z;
  const n = pts.length - 1;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts[i].x -= ex * t;
    pts[i].y -= ey * t;
    pts[i].z -= ez * t;
  }
  pts.pop(); // last point is now identical to the first
  return pts;
}

/**
 * Authoring aid: how far the raw loop misses its own start, and the net turn.
 * Used by tools/checkTracks.mjs to keep the closure correction negligible.
 */
export function measureClosure(def, segments = def.segments) {
  const pts = integrateSegments(segments, def.width ?? 15);
  const a = pts[0], b = pts[pts.length - 1];
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }
  const netTurn = segments.reduce((sum, s) => sum + (s.a || 0), 0);
  return {
    error: Math.hypot(b.x - a.x, b.z - a.z),
    errorY: b.y - a.y,
    length: len,
    netTurn,
  };
}

/* ------------------------------------------------------------------ *
 * 2. Resample to uniform arclength and derive tangents / curvature
 * ------------------------------------------------------------------ */

function resample(pts, step) {
  // Cumulative length of the closed polyline.
  const n = pts.length;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    cum[i + 1] = cum[i] + Math.hypot(b.x - a.x, b.z - a.z);
  }
  const total = cum[n];
  const count = Math.max(16, Math.round(total / step));
  const actualStep = total / count;

  const out = [];
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const target = i * actualStep;
    while (seg < n - 1 && cum[seg + 1] < target) seg++;
    const a = pts[seg], b = pts[(seg + 1) % n];
    const segLen = cum[seg + 1] - cum[seg] || 1e-9;
    const f = (target - cum[seg]) / segLen;
    out.push({
      s: target,
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      z: a.z + (b.z - a.z) * f,
      width: a.width + (b.width - a.width) * f,
    });
  }
  return { samples: out, length: total, step: actualStep };
}

/** Light smoothing pass (closed loop) to remove authoring stair-steps. */
/**
 * Is a point of the lap inside a stretch that may wrap past the start line?
 * Both ends are already wrapped into 0..length.
 */
function spanCovers(s, from, to) {
  return from < to ? (s >= from && s <= to) : (s >= from || s <= to);
}

function smoothClosed(samples, key, passes, strength = 0.25) {
  const n = samples.length;
  for (let p = 0; p < passes; p++) {
    const src = samples.map((s) => s[key]);
    for (let i = 0; i < n; i++) {
      const prev = src[(i - 1 + n) % n];
      const next = src[(i + 1) % n];
      samples[i][key] = src[i] + strength * (0.5 * (prev + next) - src[i]);
    }
  }
}

function computeFrames(samples) {
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const a = samples[(i - 1 + n) % n];
    const b = samples[(i + 1) % n];
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1e-9;
    dx /= len; dz /= len;
    const s = samples[i];
    s.dx = dx; s.dz = dz;               // forward tangent (xz)
    s.nx = dz; s.nz = -dx;              // right-hand lateral normal (xz)
    // Vertical slope of the road at this point.
    s.grade = (b.y - a.y) / (Math.hypot(b.x - a.x, b.z - a.z) || 1e-9);
  }
  // Signed curvature from the change in tangent direction over arclength.
  for (let i = 0; i < n; i++) {
    const a = samples[(i - 1 + n) % n];
    const b = samples[(i + 1) % n];
    let dTheta = Math.atan2(b.dx, b.dz) - Math.atan2(a.dx, a.dz);
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    const ds = b.s - a.s;
    const arc = ds > 0 ? ds : ds + samples.length * (samples[1].s - samples[0].s);
    samples[i].k = dTheta / (arc || 1e-9); // +ve = turning left
  }
  // Curvature is noisy at 2 m spacing; a couple of passes make it usable for AI.
  smoothClosed(samples, 'k', 6, 0.5);
}

/* ------------------------------------------------------------------ *
 * 3. Minimum-curvature racing line
 * ------------------------------------------------------------------ */

/**
 * Relaxation sweeps that push the line toward minimum curvature.
 *
 * Note this is NOT "move each node to the midpoint of its neighbours" - that is the
 * second-order Laplacian, it minimises LENGTH, and the shortest closed path inside a
 * circuit hugs the inside kerb of every corner all the way in and out, which is the
 * opposite of a racing line. Minimising curvature means descending the fourth-order
 * (biharmonic) energy sum|P(j-1) - 2P(j) + P(j+1)|^2, whose gradient is the 5-point
 * stencil below. A small length term is mixed in for stability.
 */
function relaxOffsets(samples, idx, offset, carHalfWidth, iterations, relax) {
  const m = idx.length;
  const limit = new Float64Array(m);
  for (let j = 0; j < m; j++) {
    limit[j] = Math.max(0, samples[idx[j]].width * 0.5 - carHalfWidth - 0.35);
    offset[j] = Math.max(-limit[j], Math.min(limit[j], offset[j]));
  }
  const px = new Float64Array(m), pz = new Float64Array(m);
  const LENGTH_MIX = 0.05;

  for (let it = 0; it < iterations; it++) {
    for (let j = 0; j < m; j++) {
      const s = samples[idx[j]];
      px[j] = s.x + s.nx * offset[j];
      pz[j] = s.z + s.nz * offset[j];
    }
    for (let j = 0; j < m; j++) {
      const j2m = (j - 2 + m * 2) % m, j1m = (j - 1 + m) % m;
      const j1p = (j + 1) % m, j2p = (j + 2) % m;

      // Biharmonic residual: gradient of the squared-curvature energy.
      const rx = px[j2m] - 4 * px[j1m] + 6 * px[j] - 4 * px[j1p] + px[j2p];
      const rz = pz[j2m] - 4 * pz[j1m] + 6 * pz[j] - 4 * pz[j1p] + pz[j2p];

      // Gentle pull toward the neighbours' midpoint keeps the solve well behaved.
      const lx = (px[j1m] + px[j1p]) * 0.5 - px[j];
      const lz = (pz[j1m] + pz[j1p]) * 0.5 - pz[j];

      const s = samples[idx[j]];
      // Only sideways motion is allowed - forward progress is fixed by the sample.
      const delta = (-(rx * s.nx + rz * s.nz) / 6) + LENGTH_MIX * (lx * s.nx + lz * s.nz);

      let o = offset[j] + relax * delta;
      if (o > limit[j]) o = limit[j];
      if (o < -limit[j]) o = -limit[j];
      offset[j] = o;
    }
  }
}

/**
 * Minimum-curvature racing line, solved coarse-to-fine.
 *
 * Relaxation is a diffusion process: information crawls along the line at roughly
 * sqrt(iterations) nodes per run, so solving a 1400-node lap directly would need
 * hundreds of thousands of sweeps. Left under-converged it produces a line that
 * simply hugs the inside of a hairpin all the way in and out.
 *
 * So we solve on a very coarse set of nodes first - where the whole lap is only a
 * couple of dozen nodes and the line converges globally in a few hundred sweeps -
 * then repeatedly double the resolution, each level inheriting the last one's
 * shape and adding local detail.
 */
function buildRacingLine(samples, carHalfWidth) {
  const n = samples.length;

  // Node strides, coarsest first: ..., 32, 16, 8, 4, 2, 1
  const strides = [];
  let stride = 1;
  while (stride * 12 < n) stride *= 2;
  for (let s = stride; s >= 1; s = Math.floor(s / 2)) strides.push(s);

  let prevIdx = null, prevOffset = null;

  for (const st of strides) {
    const idx = [];
    for (let i = 0; i < n; i += st) idx.push(i);
    const m = idx.length;
    const offset = new Float64Array(m);

    // Inherit the coarser level's shape, interpolated in index space.
    if (prevIdx) {
      const pm = prevIdx.length;
      for (let j = 0; j < m; j++) {
        const pos = (idx[j] / n) * pm;
        const a = Math.floor(pos) % pm;
        const b = (a + 1) % pm;
        const f = pos - Math.floor(pos);
        offset[j] = prevOffset[a] * (1 - f) + prevOffset[b] * f;
      }
    }

    relaxOffsets(samples, idx, offset, carHalfWidth, 700, 0.55);
    prevIdx = idx;
    prevOffset = offset;
  }

  // The finest level has one node per sample, so no spreading is needed.
  const full = new Float64Array(n);
  for (let j = 0; j < prevIdx.length; j++) full[prevIdx[j]] = prevOffset[j];

  // Racing-line points, plus its own curvature (what the AI actually drives to).
  const line = [];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    line.push({
      s: s.s,
      offset: full[i],
      x: s.x + s.nx * full[i],
      y: s.y,
      z: s.z + s.nz * full[i],
    });
  }
  for (let i = 0; i < n; i++) {
    const a = line[(i - 1 + n) % n], b = line[i], c = line[(i + 1) % n];
    const abx = b.x - a.x, abz = b.z - a.z;
    const bcx = c.x - b.x, bcz = c.z - b.z;
    // Negated so this matches the sign convention of samples[].k above:
    // positive curvature means the track turns to the RIGHT.
    const cross = abz * bcx - abx * bcz;
    const la = Math.hypot(abx, abz), lb = Math.hypot(bcx, bcz);
    const chord = Math.hypot(c.x - a.x, c.z - a.z);
    const denom = la * lb * chord;
    line[i].k = denom > 1e-6 ? (2 * cross) / denom : 0; // Menger curvature
  }
  return line;
}

/**
 * Target speed at every point of the racing line.
 *
 * The limits are speed-dependent, exactly as they are in the physics: downforce
 * grows with v^2, so an F1 car can brake at nearly 5 g from 300 km/h but barely 2 g
 * from 100 km/h. Using one average figure here was what previously left the AI
 * arriving at every corner far too fast to make the turn.
 *
 * Three passes: cornering grip, then braking backwards from each corner, then
 * acceleration forwards out of it.
 */
function buildSpeedProfile(line, cfg) {
  const n = line.length;
  const v = new Float64Array(n);
  const ds = line[1].s - line[0].s;
  const {
    mass, mu, downforceCoef, dragCoef, gravity, vMax,
    brakeForceMax, powerMax, rearShare, downforceRearShare, safety,
  } = cfg;

  const muSafe = mu * safety;

  /* --- 1. cornering: m v^2 k = muSafe (m g + Cl v^2) --- */
  for (let i = 0; i < n; i++) {
    const k = Math.abs(line[i].k);
    const denom = mass * k - muSafe * downforceCoef;
    v[i] = denom <= 1e-6
      ? vMax
      : Math.min(vMax, Math.sqrt((muSafe * mass * gravity) / denom));
  }

  /** Deceleration available at speed v: grip- or brake-limited, plus drag. */
  const decelAt = (speed) => {
    const grip = muSafe * (gravity + (downforceCoef * speed * speed) / mass);
    return Math.min(brakeForceMax / mass, grip) + (dragCoef * speed * speed) / mass;
  };

  /** Acceleration available at speed v: traction- or power-limited, minus drag. */
  const accelAt = (speed) => {
    const rearLoad = mass * gravity * rearShare + downforceCoef * downforceRearShare * speed * speed;
    const traction = (muSafe * rearLoad) / mass;
    const power = powerMax / (mass * Math.max(speed, 8));
    return Math.max(0.4, Math.min(traction, power) - (dragCoef * speed * speed) / mass);
  };

  /* --- 2. braking: walk backwards so the car slows in time --- */
  for (let pass = 0; pass < 3; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = v[(i + 1) % n];
      const maxHere = Math.sqrt(next * next + 2 * decelAt(next) * ds);
      if (v[i] > maxHere) v[i] = maxHere;
    }
  }

  /* --- 3. acceleration: walk forwards out of the corners --- */
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      const prev = v[(i - 1 + n) % n];
      const maxHere = Math.sqrt(prev * prev + 2 * accelAt(prev) * ds);
      if (v[i] > maxHere) v[i] = maxHere;
    }
  }

  for (let i = 0; i < n; i++) line[i].v = v[i];
}

/* ------------------------------------------------------------------ *
 * 4. Spatial hash for fast position -> track-frame lookups
 * ------------------------------------------------------------------ */

class SampleGrid {
  constructor(samples, cell = 20) {
    this.cell = cell;
    this.map = new Map();
    this.samples = samples;
    samples.forEach((s, i) => {
      // Register the sample in every cell its road width can reach.
      const reach = Math.ceil((s.width * 0.5 + 14) / cell);
      const cx = Math.floor(s.x / cell), cz = Math.floor(s.z / cell);
      for (let dx = -reach; dx <= reach; dx++) {
        for (let dz = -reach; dz <= reach; dz++) {
          const key = (cx + dx) + ',' + (cz + dz);
          let arr = this.map.get(key);
          if (!arr) this.map.set(key, (arr = []));
          arr.push(i);
        }
      }
    });
  }
  candidates(x, z) {
    return this.map.get(Math.floor(x / this.cell) + ',' + Math.floor(z / this.cell));
  }
}

/* ------------------------------------------------------------------ *
 * 5. The Track object
 * ------------------------------------------------------------------ */

/**
 * How many pit boxes every circuit is laid out with. The regular field is 22 cars,
 * and a prize driver can occasionally join as an extra car, so there is room to spare.
 */
export const PIT_BOX_COUNT = 24;

export class Track {
  constructor(def) {
    this.def = def;
    this.id = def.id;
    this.name = def.name;
    this.country = def.country;
    this.laps = def.laps ?? 5;

    // Author freely: the solver makes the lap join up before anything is built.
    const solved = solveClosure(def.segments);
    this.segments = solved.segments;
    this.closure = solved.report;

    const raw = closeLoop(integrateSegments(this.segments, def.width ?? 15));
    const { samples, length, step } = resample(raw, SAMPLE_STEP);
    this.samples = samples;
    this.length = length;
    this.sampleStep = step;

    smoothClosed(this.samples, 'y', 8, 0.4);
    computeFrames(this.samples);

    this.grid = new SampleGrid(this.samples);

    // These mirror the constants in physics/vehicle.js - if the car changes, the
    // AI's idea of what is possible has to change with it.
    this.racingLine = buildRacingLine(this.samples, 1.0);
    buildSpeedProfile(this.racingLine, {
      mass: 798,
      mu: 1.75 * (def.grip ?? 1.0),
      downforceCoef: 3.10,
      dragCoef: 0.85,
      gravity: 9.81,
      vMax: def.topSpeed ?? 92,   // m/s, ~331 km/h
      brakeForceMax: 35000,
      powerMax: 735000,           // W
      rearShare: 0.55,
      downforceRearShare: 0.56,
      // Leaves grip in hand for holding speed and for being slightly off-line.
      safety: 0.86,
    });

    this.buildPitLane();

    // Checkpoints roughly every 60 m, used to validate laps and rank cars.
    this.checkpointCount = Math.max(8, Math.round(this.length / 60));
    this.startLineS = 0;

    this.bounds = this.samples.reduce(
      (b, s) => ({
        minX: Math.min(b.minX, s.x), maxX: Math.max(b.maxX, s.x),
        minZ: Math.min(b.minZ, s.z), maxZ: Math.max(b.maxZ, s.z),
        minY: Math.min(b.minY, s.y), maxY: Math.max(b.maxY, s.y),
      }),
      { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity }
    );
  }

  /**
   * The pit lane: a paved strip alongside the first straight, between the kerb and
   * the barrier (which is pushed out to make room for it). Cars peel in just after
   * the start line, stop in the boxes, and rejoin before the first corner.
   *
   * Built in two strips, the way a real pit lane is:
   *
   *   - the FAST LANE, nearest the circuit, which is the bit you drive down. It is
   *     wide enough to hold a line of your own in, to move over for somebody coming
   *     out of their box, and to get it wrong;
   *   - the WORKING LANE behind it, where the boxes and the crews are, and where
   *     nobody drives through at speed.
   *
   * A pit wall runs down the inside and the garages close off the outside, so the
   * lane is genuinely enclosed rather than being a painted suggestion.
   */
  buildPitLane() {
    // Length of the first straight, which is where the pits go.
    const first = this.segments.find((seg) => seg.s !== undefined);
    const straight = Math.max(120, first ? first.s : 200);
    const halfWidth = this.samples[0].width * 0.5;

    // Every distance below is measured out from the centreline of the circuit.
    const innerEdge = halfWidth + 2.4;    // pit wall, on the circuit side
    const fastEdge = halfWidth + 9.4;     // the line the boxes begin at
    const outerEdge = halfWidth + 15.4;   // the garage frontage

    this.pit = {
      entryS: this.wrapS(straight * 0.07),
      boxS: this.wrapS(straight * 0.46),
      exitS: this.wrapS(straight * 0.90),
      // All negative, which puts the pits on the driver's RIGHT: a car answering a
      // left-hand steering command moves toward +lateral, so -lateral is the right.
      // (Getting this backwards is what inverted the pit-lane steering once.)
      // `lateral` is the middle of the fast lane - where a car sits when nobody is
      // steering it anywhere else.
      lateral: -(innerEdge + fastEdge) / 2,
      // The middle of the boxes, out in front of the garages.
      boxLateral: -(fastEdge + outerEdge) / 2,
      innerEdge,
      fastEdge,
      outerEdge,
      // How far either way a car can move within the fast lane before it is against
      // one of the two lines. Read by the race, which does the steering.
      fastHalfWidth: (fastEdge - innerEdge) / 2,
      speedLimit: 22,        // m/s, about 80 km/h
      stopSeconds: 3.4,      // how long the tyre change takes
    };
    // Every car needs its OWN box, spread along the lane - otherwise the whole field
    // tries to stop on the same square metre and ends up in a heap.
    const usable = Math.max(80, straight * 0.62);
    this.pit.boxCount = PIT_BOX_COUNT;
    this.pit.boxSpacing = Math.min(26, usable / PIT_BOX_COUNT);
    this.pit.firstBoxS = this.wrapS(straight * 0.20);
    /* The pit wall does not run the whole length of the lane: cars have to cross that
     * line to get in at one end and out at the other, so it stops short of both.
     *
     * A car arrives at the entry already down to the pit limit - the braking is done
     * out on the circuit, see PIT_APPROACH in raceState - so the opening only has to
     * be long enough for the car to move across the width of the lane, which takes
     * about thirty metres. The exit needs a little more, because a car leaving its
     * box is picking up speed as it crosses back over.
     *
     * Both are worked out from the length of THIS lane rather than fixed, so a short
     * circuit gets a short wall instead of an impossible one - and if there is not
     * enough lane left over to be worth walling, it goes without.
     */
    const laneRun = this.deltaS(this.pit.entryS, this.pit.exitS);
    const openIn = Math.min(Math.max(laneRun * 0.2, 45), 70);
    const openOut = Math.min(Math.max(laneRun * 0.1, 30), 45);
    this.pit.hasWall = laneRun - openIn - openOut > 30;
    this.pit.wallFromS = this.wrapS(this.pit.entryS + openIn);
    this.pit.wallToS = this.wrapS(this.pit.exitS - openOut);
    // Barrier gets pushed out along this stretch so the pit lane fits inside it.
    const needed = this.pit.outerEdge - halfWidth + 2.5;
    for (const s of this.samples) {
      const inStretch = this.pitStretchCovers(s.s);
      s.barrier = inStretch
        ? Math.max(this.def.barrierOffset ?? 12.1, needed)
        : (this.def.barrierOffset ?? 12.1);
    }
    // Ease the barrier out and back so it does not step abruptly.
    smoothClosed(this.samples, 'barrier', 14, 0.5);
  }

  /** True for the stretch of lap the pit lane runs alongside. */
  pitStretchCovers(s) {
    return spanCovers(this.wrapS(s), this.pit.entryS - 40, this.pit.exitS + 40);
  }

  /**
   * True where the pit wall actually stands - the enclosed middle of the lane, with
   * the openings at each end left out so cars can get in and back out again.
   */
  pitWallCovers(s) {
    if (!this.pit?.hasWall) return false;
    return spanCovers(this.wrapS(s), this.pit.wallFromS, this.pit.wallToS);
  }

  /** Is this position inside the pit lane surface? */
  inPitLane(s, lateral) {
    if (!this.pit) return false;
    if (lateral > -this.pit.innerEdge || lateral < -this.pit.outerEdge) return false;
    return this.pitStretchCovers(s);
  }

  /** The point of the lap where a given car's own pit box sits. */
  pitBoxFor(index) {
    return this.wrapS(this.pit.firstBoxS + index * this.pit.boxSpacing);
  }

  /**
   * A point in the pit lane: a distance along the lap, and how far out across it.
   *
   * @param lateral how far from the circuit's centreline, negative into the pits.
   *                Defaults to the middle of the fast lane.
   */
  pitPointAt(s, lateral = this.pit.lateral) {
    const smp = this.sampleAtS(s);
    return {
      x: smp.x + smp.nx * lateral,
      y: smp.y,
      z: smp.z + smp.nz * lateral,
      sample: smp,
    };
  }

  /** The middle of a box, out in the working lane where the crew are standing. */
  pitBoxPointAt(s) {
    return this.pitPointAt(s, this.pit.boxLateral);
  }

  sampleAtS(s) {
    const n = this.samples.length;
    let i = Math.floor(this.wrapS(s) / this.sampleStep);
    if (i < 0) i = 0;
    if (i >= n) i = n - 1;
    return this.samples[i];
  }

  wrapS(s) {
    let v = s % this.length;
    if (v < 0) v += this.length;
    return v;
  }

  /** Shortest signed distance from a to b along the loop. */
  deltaS(a, b) {
    let d = this.wrapS(b) - this.wrapS(a);
    if (d > this.length * 0.5) d -= this.length;
    if (d < -this.length * 0.5) d += this.length;
    return d;
  }

  /**
   * Locate a world position on the track.
   * Returns { s, lateral, width, sample, onTrack, surface, height, grade }.
   *
   * `lateral` is signed, and the sign is the opposite of what you might guess:
   * positive is to the driver's LEFT. A car given a left-hand steering command (+1,
   * see InputManager.driveInput) moves toward positive lateral. Anything that has to
   * turn a steering key into a direction across the road depends on this.
   */
  locate(x, z, hintIndex = -1) {
    let best = -1;
    let bestDist = Infinity;

    const test = (i) => {
      const s = this.samples[i];
      const d = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
      if (d < bestDist) { bestDist = d; best = i; }
    };

    // Cars move a few metres per frame, so start from where they were last frame.
    if (hintIndex >= 0) {
      const n = this.samples.length;
      const span = 12;
      for (let d = -span; d <= span; d++) test((hintIndex + d + n) % n);
      if (bestDist > 400) best = -1; // hint was stale, fall back to the grid
    }
    if (best < 0) {
      const cand = this.grid.candidates(x, z);
      bestDist = Infinity;
      if (cand) { for (const i of cand) test(i); }
      else { for (let i = 0; i < this.samples.length; i += 3) test(i); }
    }

    const s = this.samples[best];
    const dx = x - s.x, dz = z - s.z;
    const along = dx * s.dx + dz * s.dz;
    const lateral = dx * s.nx + dz * s.nz;
    const half = s.width * 0.5;
    const absL = Math.abs(lateral);

    const atS = this.wrapS(s.s + along);
    let surface = 'asphalt';
    if (absL > half + 1.6) surface = 'grass';
    else if (absL > half) surface = 'kerb';
    // The pit lane is paved, and sits outside the kerb along the main straight.
    if (surface !== 'asphalt' && this.inPitLane(atS, lateral)) surface = 'pit';

    return {
      index: best,
      s: atS,
      lateral,
      width: s.width,
      sample: s,
      onTrack: absL <= half,
      surface,
      height: s.y + s.grade * along,
      grade: s.grade,
    };
  }

  /** Racing-line node nearest a given distance along the lap. */
  lineAtS(s) {
    const n = this.racingLine.length;
    let i = Math.floor(this.wrapS(s) / this.sampleStep);
    if (i < 0) i = 0;
    if (i >= n) i = n - 1;
    return this.racingLine[i];
  }

  /** Grid slots: `count` staggered positions behind the start line. */
  startingGrid(count) {
    const slots = [];
    /* Eleven metres a row for a field of up to 14. A bigger field closes the rows up
     * (never under eight metres, which is a real grid's spacing) so the whole grid
     * still fits the same 80 m of straight. Spread out any further, the back rows end
     * up on the final corner, where the cars there trip over each other at the start. */
    const rows = Math.ceil(count / 2);
    const rowGap = rows > 7 ? Math.max(8, 66 / (rows - 1)) : 11;
    const sideGap = 3.0;
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      // Grid runs backwards from the start line.
      const s = this.wrapS(this.startLineS - 14 - row * rowGap);
      const smp = this.sampleAtS(s);
      const lateral = side * sideGap;
      slots.push({
        s,
        lateral,
        x: smp.x + smp.nx * lateral,
        y: smp.y,
        z: smp.z + smp.nz * lateral,
        heading: Math.atan2(smp.dx, smp.dz),
      });
    }
    return slots;
  }

  /** Estimated lap time from the AI speed profile - used to sanity-check length. */
  estimatedLapTime() {
    let t = 0;
    const ds = this.sampleStep;
    for (const p of this.racingLine) t += ds / Math.max(8, p.v);
    return t;
  }
}
