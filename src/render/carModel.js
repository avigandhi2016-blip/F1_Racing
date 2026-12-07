/**
 * Procedural F1-style car (Product Spec sections 3 and 14).
 *
 * Every car is built from primitives in code and tinted from its team's colours,
 * so the models are original by construction - nothing is traced from a real car
 * and there is no real-world branding anywhere on them.
 *
 * The body is merged into a single geometry with baked vertex colours, so a car
 * costs 6 draw calls instead of 25: body, four wheels, helmet.
 *
 * Camera anchors are defined here, in car-local space (spec section 7).
 */
import * as THREE from '../../vendor/three.module.js';

/* --------------------------- merge helper -------------------------- */

/** Concatenates geometries into one, baking each part's transform and colour. */
export function mergeParts(parts) {
  let vertexCount = 0, indexCount = 0;
  for (const p of parts) {
    const g = p.geo;
    vertexCount += g.attributes.position.count;
    indexCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const position = new Float32Array(vertexCount * 3);
  const normal = new Float32Array(vertexCount * 3);
  const color = new Float32Array(vertexCount * 3);
  const index = new Uint32Array(indexCount);

  let vo = 0, io = 0;
  const normalMatrix = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();

  for (const p of parts) {
    const g = p.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const m = p.matrix || new THREE.Matrix4();
    normalMatrix.getNormalMatrix(m);
    c.set(p.color);
    const pos = g.attributes.position, nrm = g.attributes.normal;
    const n = pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      position[(vo + i) * 3] = v.x; position[(vo + i) * 3 + 1] = v.y; position[(vo + i) * 3 + 2] = v.z;
      v.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
      normal[(vo + i) * 3] = v.x; normal[(vo + i) * 3 + 1] = v.y; normal[(vo + i) * 3 + 2] = v.z;
      color[(vo + i) * 3] = c.r; color[(vo + i) * 3 + 1] = c.g; color[(vo + i) * 3 + 2] = c.b;
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) index[io + i] = g.index.array[i] + vo;
      io += g.index.count;
    } else {
      for (let i = 0; i < n; i++) index[io + i] = vo + i;
      io += n;
    }
    vo += n;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

const mat4 = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );

/* ------------------------- helmet livery art ----------------------- */

/**
 * Original helmet art, drawn to a canvas. Each driver gets a pattern from their
 * data plus their team's colours - recognisable at a glance, invented by us.
 */
export function helmetTexture(pattern, primary, secondary, accent) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = secondary;
  switch (pattern) {
    case 'chevron':
      for (let i = -1; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 48, 0); ctx.lineTo(i * 48 + 26, 0);
        ctx.lineTo(i * 48 + 60, 128); ctx.lineTo(i * 48 + 34, 128);
        ctx.closePath(); ctx.fill();
      }
      break;
    case 'flame':
      for (let i = 0; i < 7; i++) {
        ctx.beginPath();
        const x = i * 38;
        ctx.moveTo(x, 128);
        ctx.quadraticCurveTo(x + 8, 60, x + 26, 24);
        ctx.quadraticCurveTo(x + 20, 76, x + 38, 128);
        ctx.closePath(); ctx.fill();
      }
      break;
    case 'split':
      ctx.fillRect(0, 0, 256, 52);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 52, 256, 10);
      break;
    case 'dots':
      for (let y = 0; y < 128; y += 20) {
        for (let x = 0; x < 256; x += 20) {
          ctx.beginPath();
          ctx.arc(x + ((y / 20) % 2) * 10, y + 10, 5.5, 0, 7);
          ctx.fill();
        }
      }
      break;
    case 'crown':
      ctx.beginPath();
      ctx.moveTo(0, 128);
      for (let i = 0; i <= 8; i++) {
        ctx.lineTo(i * 32, i % 2 ? 30 : 74);
      }
      ctx.lineTo(256, 128);
      ctx.closePath(); ctx.fill();
      break;
    default:
      ctx.fillRect(0, 46, 256, 36);
  }

  // Visor band.
  ctx.fillStyle = 'rgba(12,14,18,0.92)';
  ctx.fillRect(0, 84, 256, 30);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------------------------- the car ------------------------------ */

const WHEEL_R = 0.36;
const FRONT_AXLE_Z = 1.72;
const REAR_AXLE_Z = -1.62;
const HALF_TRACK = 0.86;

/**
 * @returns {{ group, wheels, anchors, setSteer, roll, setVisible }}
 */
export function buildCar(team, driver, options = {}) {
  // 'day' | 'evening' | 'night' - the event time, which decides how much the car has
  // to help itself be seen. See EVENT_TIMES in track/trackMesh.js.
  const timeOfDay = options.timeOfDay || 'day';
  const primary = team.primary;
  const secondary = team.secondary;
  const accent = team.accent;
  const carbon = '#1a1d21';
  const parts = [];

  const add = (geo, color, matrix) => parts.push({ geo, color, matrix });

  /* floor and monocoque */
  add(new THREE.BoxGeometry(1.55, 0.10, 4.9), carbon, mat4(0, 0.10, 0.05));
  add(new THREE.BoxGeometry(1.05, 0.34, 2.5), primary, mat4(0, 0.30, 0.25));

  /* nose: tapered stack of boxes down to a point */
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const w = 0.78 - t * 0.52;
    const h = 0.30 - t * 0.16;
    add(new THREE.BoxGeometry(w, h, 0.44), primary,
      mat4(0, 0.34 - t * 0.07, 1.45 + i * 0.42, -0.03 * t));
  }

  /* front wing: main plane, flap, endplates */
  add(new THREE.BoxGeometry(1.85, 0.045, 0.52), carbon, mat4(0, 0.14, 3.30));
  add(new THREE.BoxGeometry(1.85, 0.040, 0.30), secondary, mat4(0, 0.21, 3.06, 0.16));
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.05, 0.30, 0.66), primary, mat4(s * 0.92, 0.26, 3.25));
  }

  /* sidepods */
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.52, 0.42, 2.0), primary, mat4(s * 0.62, 0.33, -0.05));
    add(new THREE.BoxGeometry(0.40, 0.26, 0.10), accent, mat4(s * 0.66, 0.40, 0.96)); // inlet
    // Bargeboard ahead of the pod.
    add(new THREE.BoxGeometry(0.04, 0.26, 0.7), carbon, mat4(s * 0.80, 0.24, 1.28));
  }

  /* engine cover tapering to the rear, plus airbox */
  add(new THREE.BoxGeometry(0.78, 0.52, 1.9), primary, mat4(0, 0.50, -0.75));
  add(new THREE.BoxGeometry(0.44, 0.30, 1.0), carbon, mat4(0, 0.72, -1.55, 0.10));
  add(new THREE.CylinderGeometry(0.20, 0.26, 0.42, 8, 1, false, 0, Math.PI), carbon,
    mat4(0, 0.86, 0.18, Math.PI / 2, 0, 0));

  /* cockpit surround and halo */
  add(new THREE.BoxGeometry(0.72, 0.22, 1.0), carbon, mat4(0, 0.56, 0.62));
  add(new THREE.TorusGeometry(0.38, 0.045, 6, 14, Math.PI), carbon,
    mat4(0, 0.80, 0.60, 0, 0, 0));
  add(new THREE.BoxGeometry(0.07, 0.07, 0.42), carbon, mat4(0, 0.74, 0.98, 0.5));

  /* rear wing */
  add(new THREE.BoxGeometry(1.05, 0.05, 0.42), carbon, mat4(0, 0.95, -2.30, 0.19));
  add(new THREE.BoxGeometry(1.05, 0.04, 0.22), secondary, mat4(0, 1.06, -2.44, 0.34));
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.045, 0.62, 0.68), primary, mat4(s * 0.52, 0.78, -2.32));
  }
  add(new THREE.BoxGeometry(0.16, 0.44, 0.5), carbon, mat4(0, 0.72, -2.28)); // pylon
  /* diffuser */
  add(new THREE.BoxGeometry(1.30, 0.22, 0.5), carbon, mat4(0, 0.20, -2.42, -0.30));

  /* suspension arms */
  for (const s of [-1, 1]) {
    for (const [z, len] of [[FRONT_AXLE_Z, 0.62], [REAR_AXLE_Z, 0.58]]) {
      add(new THREE.BoxGeometry(len, 0.05, 0.06), carbon, mat4(s * 0.48, 0.26, z, 0, 0, s * 0.05));
      add(new THREE.BoxGeometry(len, 0.05, 0.06), carbon, mat4(s * 0.48, 0.44, z - 0.16, 0, 0, s * 0.05));
    }
  }

  /* driver number roundel on the nose */
  add(new THREE.BoxGeometry(0.30, 0.02, 0.30), secondary, mat4(0, 0.46, 1.62));

  const bodyGeo = mergeParts(parts);
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.36, metalness: 0.18,
  });
  /* Under floodlights a dark livery all but disappears against dark asphalt, so at
   * night (and a little at dusk) the paint gives back some light of its own - the
   * way a real car glints under the circuit lights - and stays readable. */
  if (timeOfDay !== 'day') {
    // A near-black livery has nothing to give back, so it glints in its metallic
    // accent colour instead.
    const paint = new THREE.Color(primary);
    const dark = paint.r + paint.g + paint.b < 0.12;
    bodyMat.emissive = dark ? new THREE.Color(accent).multiplyScalar(0.6) : paint;
    bodyMat.emissiveIntensity = timeOfDay === 'night' ? 0.28 : 0.08;
  }
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;

  const group = new THREE.Group();
  group.add(body);

  /* The rear rain light under the wing, as every car carries. Lit brighter in the
   * evening and at night, so the car in front is always easy to pick out. */
  const rearLight = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.10, 0.04),
    new THREE.MeshBasicMaterial({
      color: timeOfDay === 'day' ? 0x8a1010 : 0xff2a2a,
    })
  );
  rearLight.position.set(0, 0.62, -2.56);
  rearLight.name = 'rear-light';
  group.add(rearLight);
  if (timeOfDay === 'night') {
    // A soft glow card behind the lamp, cheaper than a real light per car.
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.40, 0.20),
      new THREE.MeshBasicMaterial({
        color: 0xff3030, transparent: true, opacity: 0.30,
        depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    glow.position.set(0, 0.62, -2.585);
    glow.name = 'rear-glow';
    group.add(glow);
  }

  /* --- wheels --- */
  const tyreGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.42, 16);
  tyreGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.20, 0.20, 0.44, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.95 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.6 });

  const wheels = [];
  for (const [ix, iz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const hub = new THREE.Group();
    hub.position.set(ix * HALF_TRACK, WHEEL_R, iz > 0 ? FRONT_AXLE_Z : REAR_AXLE_Z);
    const spin = new THREE.Group();
    const tyre = new THREE.Mesh(tyreGeo, tyreMat);
    tyre.castShadow = true;
    spin.add(tyre);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    spin.add(rim);
    hub.add(spin);
    group.add(hub);
    wheels.push({ hub, spin, front: iz > 0 });
  }

  /* --- driver helmet --- */
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.19, 14, 12),
    new THREE.MeshStandardMaterial({
      map: helmetTexture(driver.helmet, primary, secondary, accent),
      roughness: 0.28, metalness: 0.05,
    })
  );
  helmet.position.set(0, 0.70, 0.52);
  helmet.castShadow = true;
  group.add(helmet);

  /* --- camera anchors, in car-local space (spec section 7) ---
   * +Z is the front of the car. These are placed so each view actually looks down
   * the road: high enough to clear the airbox and halo, and forward of the engine
   * cover, rather than staring at the car's own bodywork.                         */
  const anchors = {
    // Just above and behind the driver's head, looking out over the nose. High
    // enough that the nose and front wing sit low in frame rather than filling it.
    cockpit: { pos: new THREE.Vector3(0, 1.22, 0.72), look: new THREE.Vector3(0, 0.98, 26) },
    // Above the airbox.
    roof: { pos: new THREE.Vector3(0, 1.80, -0.20), look: new THREE.Vector3(0, 1.15, 28) },
    bird: { pos: new THREE.Vector3(0, 30, -10), look: new THREE.Vector3(0, 0, 8) },
    // Close enough that the car fills a good part of the frame.
    chase: { pos: new THREE.Vector3(0, 1.95, -6.6), look: new THREE.Vector3(0, 1.05, 12) },
    // Looking back over your own engine cover, to see who is behind. Set high and a
    // little forward of the airbox so the rear wing sits low in the frame rather
    // than filling it - the whole point of the view is the road behind, not the car.
    rear: { pos: new THREE.Vector3(0, 1.72, 0.55), look: new THREE.Vector3(0, 0.85, -30) },
  };

  return {
    group,
    body,
    helmet,
    wheels,
    anchors,
    /** Steer the front wheels (radians). */
    setSteer(angle) {
      for (const w of wheels) if (w.front) w.hub.rotation.y = angle;
    },
    /** Roll all four wheels to match distance travelled. */
    roll(rotation) {
      for (const w of wheels) w.spin.rotation.x = rotation;
    },
    /**
     * Tyre change, 0 = wheels on, 1 = wheels off.
     * The car lifts on its jacks and all four wheels come straight off sideways,
     * which is exactly how a real stop looks from the outside.
     */
    setWheelChange(t) {
      const lift = t * 0.16;
      group.position.y += 0;                 // (world Y is set by the caller)
      body.position.y = lift;
      helmet.position.y = 0.70 + lift;
      for (const w of wheels) {
        const side = Math.sign(w.hub.position.x) || 1;
        w.hub.position.x = side * (HALF_TRACK + t * 0.75);
        w.hub.position.y = WHEEL_R + lift * 0.5;
        w.spin.rotation.z = t * 0.35 * side; // tipped as it is pulled clear
      }
    },
    dispose() {
      bodyGeo.dispose();
      helmet.material.map?.dispose();
    },
  };
}

/** Small stylised team badge, drawn in code, for menus and the results table. */
export function teamBadgeCanvas(team, size = 96) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const S = size;
  ctx.fillStyle = team.accent;
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = team.primary;
  ctx.strokeStyle = team.secondary;
  ctx.lineWidth = S * 0.07;

  const cx = S / 2, cy = S / 2;
  switch (team.livery.logo) {
    case 'star':
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * S * 0.38, cy + Math.sin(a) * S * 0.38);
      }
      ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, S * 0.40, 0, 7); ctx.stroke();
      break;
    case 'shield':
      ctx.beginPath();
      ctx.moveTo(cx, S * 0.10);
      ctx.lineTo(S * 0.84, S * 0.30);
      ctx.lineTo(cx, S * 0.92);
      ctx.lineTo(S * 0.16, S * 0.30);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      break;
    case 'swoosh':
      ctx.beginPath();
      ctx.moveTo(S * 0.12, S * 0.72);
      ctx.quadraticCurveTo(S * 0.5, S * 0.06, S * 0.90, S * 0.44);
      ctx.lineTo(S * 0.90, S * 0.70);
      ctx.quadraticCurveTo(S * 0.5, S * 0.34, S * 0.12, S * 0.90);
      ctx.closePath(); ctx.fill();
      break;
    case 'bolt':
      ctx.beginPath();
      ctx.moveTo(S * 0.56, S * 0.08);
      ctx.lineTo(S * 0.26, S * 0.54);
      ctx.lineTo(S * 0.48, S * 0.54);
      ctx.lineTo(S * 0.40, S * 0.92);
      ctx.lineTo(S * 0.76, S * 0.42);
      ctx.lineTo(S * 0.52, S * 0.42);
      ctx.closePath(); ctx.fill();
      break;
    case 'peak':
      ctx.beginPath();
      ctx.moveTo(S * 0.10, S * 0.82);
      ctx.lineTo(S * 0.38, S * 0.24);
      ctx.lineTo(S * 0.56, S * 0.58);
      ctx.lineTo(S * 0.70, S * 0.38);
      ctx.lineTo(S * 0.92, S * 0.82);
      ctx.closePath(); ctx.fill();
      break;
    case 'wings': {
      // A pair of swept wings either side of a bar, drawn in code.
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + side * S * 0.06, S * 0.50);
        ctx.quadraticCurveTo(cx + side * S * 0.24, S * 0.30, cx + side * S * 0.44, S * 0.32);
        ctx.lineTo(cx + side * S * 0.36, S * 0.42);
        ctx.lineTo(cx + side * S * 0.40, S * 0.44);
        ctx.lineTo(cx + side * S * 0.30, S * 0.52);
        ctx.lineTo(cx + side * S * 0.33, S * 0.55);
        ctx.quadraticCurveTo(cx + side * S * 0.18, S * 0.62, cx + side * S * 0.06, S * 0.60);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = team.secondary;
      ctx.fillRect(cx - S * 0.06, S * 0.44, S * 0.12, S * 0.16);
      break;
    }
    case 'wmark':
      // A bold zig-zag "W" chevron.
      ctx.lineWidth = S * 0.10;
      ctx.lineJoin = 'miter';
      ctx.beginPath();
      ctx.moveTo(S * 0.14, S * 0.28);
      ctx.lineTo(S * 0.32, S * 0.74);
      ctx.lineTo(S * 0.50, S * 0.40);
      ctx.lineTo(S * 0.68, S * 0.74);
      ctx.lineTo(S * 0.86, S * 0.28);
      ctx.strokeStyle = team.primary;
      ctx.stroke();
      ctx.lineWidth = S * 0.035;
      ctx.strokeStyle = team.secondary;
      ctx.stroke();
      break;
    case 'crest': {
      // A tall pointed shield split into quarters, with a bright chevron across it.
      ctx.beginPath();
      ctx.moveTo(S * 0.24, S * 0.14);
      ctx.lineTo(S * 0.76, S * 0.14);
      ctx.lineTo(S * 0.72, S * 0.62);
      ctx.lineTo(cx, S * 0.90);
      ctx.lineTo(S * 0.28, S * 0.62);
      ctx.closePath();
      ctx.fillStyle = team.secondary; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.fillStyle = team.primary;
      ctx.fillRect(S * 0.24, S * 0.14, S * 0.26, S * 0.30);
      ctx.fillRect(cx, S * 0.44, S * 0.26, S * 0.50);
      ctx.restore();
      ctx.strokeStyle = team.secondary;
      ctx.lineWidth = S * 0.04;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(S * 0.30, S * 0.36); ctx.lineTo(cx, S * 0.52); ctx.lineTo(S * 0.70, S * 0.36);
      ctx.lineWidth = S * 0.06;
      ctx.stroke();
      break;
    }
    case 'blades':
      // Three red blades slanting forward, over a grey bar.
      ctx.fillStyle = team.primary;
      ctx.fillRect(S * 0.12, S * 0.66, S * 0.76, S * 0.10);
      ctx.fillStyle = team.secondary;
      for (let i = 0; i < 3; i++) {
        const x0 = S * (0.16 + i * 0.24);
        ctx.beginPath();
        ctx.moveTo(x0, S * 0.60);
        ctx.lineTo(x0 + S * 0.10, S * 0.22);
        ctx.lineTo(x0 + S * 0.20, S * 0.22);
        ctx.lineTo(x0 + S * 0.10, S * 0.60);
        ctx.closePath(); ctx.fill();
      }
      break;
    default: // ridge
      ctx.beginPath();
      ctx.moveTo(S * 0.08, S * 0.76);
      ctx.lineTo(S * 0.34, S * 0.30);
      ctx.lineTo(S * 0.60, S * 0.76);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = team.secondary;
      ctx.beginPath();
      ctx.moveTo(S * 0.46, S * 0.76);
      ctx.lineTo(S * 0.70, S * 0.36);
      ctx.lineTo(S * 0.94, S * 0.76);
      ctx.closePath(); ctx.fill();
  }
  return c;
}

/**
 * Original driver portrait: a stylised helmet-and-visor illustration in the
 * driver's own colours. No photographs, no likeness of a real person.
 */
export function driverPortraitCanvas(team, driver, size = 128) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const S = size;

  // Background wash in team colour.
  const grad = ctx.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0, team.accent);
  grad.addColorStop(1, team.primary);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Shoulders.
  ctx.fillStyle = team.accent;
  ctx.beginPath();
  ctx.ellipse(S * 0.5, S * 1.12, S * 0.46, S * 0.34, 0, 0, 7);
  ctx.fill();

  // Helmet shell.
  ctx.save();
  ctx.translate(S * 0.5, S * 0.56);
  ctx.beginPath();
  ctx.ellipse(0, 0, S * 0.30, S * 0.33, 0, 0, 7);
  ctx.clip();
  ctx.fillStyle = team.primary;
  ctx.fillRect(-S, -S, S * 2, S * 2);

  // Pattern, echoing the 3D helmet.
  ctx.fillStyle = team.secondary;
  switch (driver.helmet) {
    case 'chevron':
      for (let i = -3; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * S * 0.16 - S * 0.06, -S * 0.4);
        ctx.lineTo(i * S * 0.16 + S * 0.02, -S * 0.4);
        ctx.lineTo(i * S * 0.16 + S * 0.12, S * 0.4);
        ctx.lineTo(i * S * 0.16 + S * 0.04, S * 0.4);
        ctx.closePath(); ctx.fill();
      }
      break;
    case 'flame':
      for (let i = -2; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(i * S * 0.18, S * 0.4);
        ctx.quadraticCurveTo(i * S * 0.18 + S * 0.04, -S * 0.06, i * S * 0.18 + S * 0.12, -S * 0.30);
        ctx.quadraticCurveTo(i * S * 0.18 + S * 0.09, S * 0.02, i * S * 0.18 + S * 0.18, S * 0.4);
        ctx.closePath(); ctx.fill();
      }
      break;
    case 'split':
      ctx.fillRect(-S, -S, S * 2, S * 0.86);
      break;
    case 'dots':
      for (let y = -S * 0.4; y < S * 0.4; y += S * 0.11) {
        for (let x = -S * 0.4; x < S * 0.4; x += S * 0.11) {
          ctx.beginPath();
          ctx.arc(x, y, S * 0.028, 0, 7);
          ctx.fill();
        }
      }
      break;
    case 'crown':
      ctx.beginPath();
      ctx.moveTo(-S * 0.4, S * 0.4);
      for (let i = 0; i <= 6; i++) ctx.lineTo(-S * 0.4 + i * S * 0.133, i % 2 ? -S * 0.22 : 0);
      ctx.lineTo(S * 0.4, S * 0.4);
      ctx.closePath(); ctx.fill();
      break;
  }

  // Visor.
  ctx.fillStyle = 'rgba(14,17,22,0.95)';
  ctx.beginPath();
  ctx.ellipse(0, S * 0.05, S * 0.24, S * 0.115, 0, 0, 7);
  ctx.fill();
  // Visor highlight.
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.beginPath();
  ctx.ellipse(-S * 0.08, S * 0.015, S * 0.10, S * 0.035, -0.3, 0, 7);
  ctx.fill();
  ctx.restore();

  // Helmet outline.
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = S * 0.02;
  ctx.beginPath();
  ctx.ellipse(S * 0.5, S * 0.56, S * 0.30, S * 0.33, 0, 0, 7);
  ctx.stroke();

  return c;
}

/**
 * A small top-down picture of an F1 car, drawn in code like everything else here
 * (spec section 14: nothing traced from or copied off a real car).
 *
 * Used to put a car beside a track record. Deliberately a plan view rather than a
 * side one: from above a Formula 1 car is unmistakable - the narrow nose, the wide
 * front wing, the four wheels outside the body - in a way a silhouette from the side
 * is not, and it reads at sixty pixels across.
 *
 * @param colours { primary, secondary, accent } - a team's, or the game's own
 */
export function f1CarCanvas(width = 96, colours = {}) {
  const primary = colours.primary || '#ffd34d';
  const secondary = colours.secondary || '#eef2f6';
  const accent = colours.accent || '#0b1016';

  const c = document.createElement('canvas');
  // Roughly the proportions of the real thing: about two and a half times as long as
  // it is wide.
  const height = Math.round(width * 2.1);
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');

  const W = width, H = height;
  const cx = W / 2;
  const u = W / 100;                       // one unit = a hundredth of the width

  const tyre = (x, y, w, h) => {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) * 0.28);
    ctx.fill();
  };

  /* --- wings, widest parts of the car --- */
  ctx.fillStyle = secondary;
  ctx.beginPath();
  ctx.roundRect(cx - 44 * u, 4 * u, 88 * u, 10 * u, 3 * u);      // front wing
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(cx - 34 * u, H - 18 * u, 68 * u, 12 * u, 3 * u); // rear wing
  ctx.fill();

  /* --- wheels, outside the body as they are on an open-wheel car --- */
  const frontY = 22 * u, rearY = H - 34 * u;
  for (const side of [-1, 1]) {
    tyre(cx + side * 38 * u, frontY, 15 * u, 26 * u);
    tyre(cx + side * 40 * u, rearY, 19 * u, 30 * u);
  }

  /* --- body: a long spear from the nose back to the engine cover --- */
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.moveTo(cx, 8 * u);                       // nose tip
  ctx.lineTo(cx + 9 * u, 34 * u);
  ctx.lineTo(cx + 13 * u, 62 * u);             // sidepod shoulder
  ctx.lineTo(cx + 15 * u, H - 44 * u);
  ctx.lineTo(cx + 10 * u, H - 14 * u);
  ctx.lineTo(cx - 10 * u, H - 14 * u);
  ctx.lineTo(cx - 15 * u, H - 44 * u);
  ctx.lineTo(cx - 13 * u, 62 * u);
  ctx.lineTo(cx - 9 * u, 34 * u);
  ctx.closePath();
  ctx.fill();

  // Sidepods, the wide part either side of the driver.
  ctx.beginPath();
  ctx.roundRect(cx - 26 * u, 62 * u, 52 * u, (H - 44 * u) - (62 * u), 5 * u);
  ctx.fill();

  /* --- cockpit and halo, the two details that say "modern F1" --- */
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.ellipse(cx, 58 * u, 8 * u, 12 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = secondary;
  ctx.lineWidth = 2.4 * u;
  ctx.beginPath();
  ctx.arc(cx, 58 * u, 10.5 * u, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();

  // A stripe down the engine cover, so the car reads as liveried rather than plain.
  ctx.fillStyle = secondary;
  ctx.fillRect(cx - 2.5 * u, 74 * u, 5 * u, (H - 26 * u) - (74 * u));
  return c;
}
