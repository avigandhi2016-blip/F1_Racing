/**
 * Camera system (Product Spec section 7).
 *
 * Five views - back-of-car, cockpit, roof, bird's-eye and looking behind - switched
 * with an edge-triggered key, with a lerped transition between them. Each player gets
 * their own independent camera so split-screen works, and the replay reuses this same
 * controller so the views behave identically there.
 *
 * The order is the cycling order, and "looking behind" is deliberately last: it is
 * the one you want for a moment and then want to be out of again, so it sits next to
 * the wrap back round to the view most people drive in.
 */
import * as THREE from '../../vendor/three.module.js';

export const VIEWS = ['chase', 'cockpit', 'roof', 'bird', 'rear'];

const UP = new THREE.Vector3(0, 1, 0);

export const VIEW_LABELS = {
  cockpit: 'Cockpit',
  roof: 'Roof',
  bird: "Bird's-eye",
  chase: 'Back of car',
  rear: 'Looking behind',
};

/**
 * Views bolted to the car rather than trailing it.
 *
 * Looking behind belongs here: a camera that lags the car swings wide of where it is
 * pointing every time you turn, and when what you are trying to see is a rival half a
 * car length back, a camera that wanders is worse than no camera.
 */
const RIGID_VIEWS = new Set(['cockpit', 'roof', 'rear']);

/**
 * The two "classic" views, on a switch of their own: out of the car, and back down
 * the road behind you.
 *
 * They are already in VIEWS and still turn up in the ordinary camera cycle - this is
 * a second, shorter way round the two that matter when you are actually racing
 * somebody, so you can look behind and get back to driving without stepping through
 * the bird's-eye on the way.
 */
export const CLASSIC_VIEWS = ['cockpit', 'rear'];

export class CameraRig {
  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.25, 4000);
    this.viewIndex = 0;
    this.blend = 1;            // 1 = fully settled into the current view
    this.previousView = VIEWS[0];

    this.position = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.initialised = false;

    this._p = new THREE.Vector3();
    this._t = new THREE.Vector3();
    this._pp = new THREE.Vector3();
    this._pt = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    // Screen "up" for the overhead view, kept smooth so it does not snap around.
    this.birdUp = new THREE.Vector3(0, 0, 1);
    this.smoothUp = new THREE.Vector3(0, 1, 0);
    this.shake = 0;
  }

  get view() { return VIEWS[this.viewIndex]; }

  /** Edge-triggered: called once per key press, not while held (spec section 6). */
  cycleView() {
    this.previousView = this.view;
    this.viewIndex = (this.viewIndex + 1) % VIEWS.length;
    this.blend = 0;
    return this.view;
  }

  /**
   * The classic-view switch (spec: one key per player).
   *
   * Already on a classic view: step to the next one, so the key toggles between the
   * cockpit and the mirror. On anything else: go straight to the cockpit, so the key
   * always has the same meaning from wherever you happen to be - one press puts you
   * in the car, the next shows you who is behind.
   *
   * @returns the view now in use
   */
  cycleClassicView() {
    const at = CLASSIC_VIEWS.indexOf(this.view);
    const next = at < 0
      ? CLASSIC_VIEWS[0]
      : CLASSIC_VIEWS[(at + 1) % CLASSIC_VIEWS.length];
    this.setView(next);
    return next;
  }

  setView(name) {
    const i = VIEWS.indexOf(name);
    if (i >= 0 && i !== this.viewIndex) {
      this.previousView = this.view;
      this.viewIndex = i;
      this.blend = 0;
    }
  }

  /** A knock or a kerb strike gives the camera a brief jolt. */
  addShake(amount) {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  /**
   * Work out where a given view wants the camera, in world space.
   * @param anchors car-local anchor points from buildCar
   */
  resolve(view, carObject, anchors, speed, out, outTarget) {
    const a = anchors[view];
    out.copy(a.pos);
    outTarget.copy(a.look);

    if (view === 'bird') {
      // Directly overhead. Looking straight down makes the usual world up-vector
      // degenerate, so the car's own heading becomes "up" on screen - which also
      // means the road always runs up the screen, and is far easier to read.
      carObject.getWorldPosition(out);
      outTarget.copy(out);
      out.y += a.pos.y;
      this.birdUp.set(0, 0, 1).applyQuaternion(carObject.getWorldQuaternion(this._q));
      this.birdUp.y = 0;
      if (this.birdUp.lengthSq() < 1e-6) this.birdUp.set(0, 0, 1);
      this.birdUp.normalize();
      return;
    }

    // Chase camera pulls back and drops a little as speed rises.
    if (view === 'chase') {
      const t = Math.min(1, speed / 90);
      out.z -= t * 2.2;
      out.y += t * 0.35;
    }

    carObject.localToWorld(out);
    carObject.localToWorld(outTarget);
  }

  /**
   * @param carObject three.js Object3D of the car being followed
   * @param anchors   the car's camera anchors
   * @param speed     m/s, used for a little dynamic framing
   * @param dt        seconds
   */
  update(carObject, anchors, speed, dt) {
    this.blend = Math.min(1, this.blend + dt * 2.6);

    this.resolve(this.view, carObject, anchors, speed, this._p, this._t);

    // Cross-fade from the previous view for a smooth cut (spec section 7).
    if (this.blend < 1) {
      this.resolve(this.previousView, carObject, anchors, speed, this._pp, this._pt);
      const e = this.blend * this.blend * (3 - 2 * this.blend); // smoothstep
      this._p.lerp(this._pp, 1 - e);
      this._t.lerp(this._pt, 1 - e);
    }

    if (!this.initialised) {
      this.position.copy(this._p);
      this.target.copy(this._t);
      this.initialised = true;
    } else {
      // Some views are rigidly attached; the others trail the car slightly.
      const rigid = RIGID_VIEWS.has(this.view);
      const followPos = rigid ? 1 : 1 - Math.pow(0.0015, dt);
      const followTgt = rigid ? 1 : 1 - Math.pow(0.0005, dt);
      this.position.lerp(this._p, this.blend < 1 ? 1 : followPos);
      this.target.lerp(this._t, this.blend < 1 ? 1 : followTgt);
    }

    if (this.shake > 0.001) {
      const s = this.shake * 0.28;
      this.position.x += (Math.random() - 0.5) * s;
      this.position.y += (Math.random() - 0.5) * s;
      this.position.z += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }

    this.camera.position.copy(this.position);
    // Overhead uses the car's heading as screen-up; every other view uses world up.
    const wantUp = this.view === 'bird' ? this.birdUp : UP;
    this.smoothUp.lerp(wantUp, this.initialised ? Math.min(1, dt * 6) : 1);
    if (this.smoothUp.lengthSq() < 1e-6) this.smoothUp.copy(wantUp);
    this.camera.up.copy(this.smoothUp).normalize();
    this.camera.lookAt(this.target);

    /* A touch of extra field of view at speed sells the sensation without any
     * artificial effects.
     *
     * Looking behind takes a fixed, wider angle instead. Widening with speed is what
     * makes a forward view feel fast, but the same trick pointed backwards just makes
     * a car that is catching you appear to fall away - and the extra width is worth
     * having in its own right, because the car about to pass you is rarely directly
     * behind. */
    const targetFov = this.view === 'bird' ? 50
      : (this.view === 'rear' ? 72 : 58 + Math.min(1, speed / 95) * 12);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.updateProjectionMatrix();
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
