/**
 * Touch controls for playing on a phone or tablet.
 *
 * Left half of the screen: a joystick. Drag left to turn left, right to turn right,
 * up to accelerate, down to brake. It is a "floating" stick - it appears wherever the
 * thumb lands rather than in one fixed spot - because on a phone you cannot see where
 * your thumb is going and a fixed stick means constantly missing it.
 *
 * Right side: three big round buttons - accelerate, brake/reverse, and camera.
 *
 * Both work at once and combine, so you can steer with the stick while holding the
 * accelerator button with the other thumb, which is how most people end up playing.
 *
 * Everything is plain DOM over the canvas, and every control reports its state through
 * `read()`, so the game loop treats it exactly like the keyboard.
 *
 * All of it lives inside the 640x360 stage and is sized in stage units, so it scales
 * with the rest of the game. The only place real screen pixels appear is where a
 * pointer event arrives, and those are divided by the stage scale straight away.
 */
import { stageScale, STAGE_H } from './ui/layout.js';

/** Below this fraction of the stick's radius, the input reads as zero. */
const DEAD_ZONE = 0.14;
/**
 * How far the thumb travels for full input, in STAGE pixels.
 *
 * Stage pixels, not real ones: the stage is scaled to fit the screen, so a movement of
 * 39 stage pixels is a bigger real movement on a big screen than on a small one - which
 * is what you want, because the whole picture is bigger too. Real pointer coordinates
 * are divided by the current scale before they get here.
 */
const RANGE = 39;

export class TouchControls {
  constructor(root = document.body) {
    this.root = root;
    this.el = null;
    this.active = false;

    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.cameraQueued = false;

    // Pointer ids, so a finger on the stick and a finger on a button do not fight.
    this.stickPointer = null;
    this.buttonPointers = new Map();   // pointerId -> which button

    this.onFirstInput = null;
  }

  /** Is this device likely to be a touch device? Used only to pre-select a choice. */
  static likelyTouch() {
    if (typeof window === 'undefined') return false;
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
    const points = navigator?.maxTouchPoints || 0;
    return !!coarse && points > 0;
  }

  /* ------------------------------ building ------------------------------ */

  build() {
    if (this.el) return;
    const el = document.createElement('div');
    el.className = 'touch-controls';
    el.innerHTML = `
      <div class="touch-zone" data-zone="stick">
        <div class="stick" hidden>
          <div class="stick-base"></div>
          <div class="stick-knob"></div>
        </div>
        <div class="stick-hint">Drag to steer<br>up to go, down to brake</div>
      </div>
      <div class="touch-buttons">
        <button class="touch-btn cam" data-button="camera" aria-label="Change camera">
          <span class="btn-icon">◉</span><span class="btn-label">CAM</span>
        </button>
        <button class="touch-btn brake" data-button="brake" aria-label="Brake and reverse">
          <span class="btn-icon">▼</span><span class="btn-label">BRAKE</span>
        </button>
        <button class="touch-btn go" data-button="throttle" aria-label="Accelerate">
          <span class="btn-icon">▲</span><span class="btn-label">GO</span>
        </button>
      </div>`;
    this.root.appendChild(el);

    this.el = el;
    this.zone = el.querySelector('[data-zone="stick"]');
    this.stick = el.querySelector('.stick');
    this.knob = el.querySelector('.stick-knob');
    this.hint = el.querySelector('.stick-hint');

    this.zone.addEventListener('pointerdown', (e) => this.stickDown(e));
    this.zone.addEventListener('pointermove', (e) => this.stickMove(e));
    this.zone.addEventListener('pointerup', (e) => this.stickUp(e));
    this.zone.addEventListener('pointercancel', (e) => this.stickUp(e));

    for (const btn of el.querySelectorAll('.touch-btn')) {
      const which = btn.dataset.button;
      btn.addEventListener('pointerdown', (e) => this.buttonDown(e, which, btn));
      btn.addEventListener('pointerup', (e) => this.buttonUp(e, btn));
      btn.addEventListener('pointercancel', (e) => this.buttonUp(e, btn));
      btn.addEventListener('pointerleave', (e) => this.buttonUp(e, btn));
      // Stop a long press turning into a text selection or a context menu.
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  show() {
    this.build();
    this.el.classList.add('on');
    this.active = true;
  }

  hide() {
    if (!this.el) return;
    this.el.classList.remove('on');
    this.active = false;
    this.release();
  }

  /** Lets go of everything - used when the race ends or a menu opens. */
  release() {
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.stickPointer = null;
    this.buttonPointers.clear();
    if (this.stick) this.stick.hidden = true;
    if (this.el) {
      for (const btn of this.el.querySelectorAll('.touch-btn')) btn.classList.remove('held');
    }
  }

  /* ------------------------------ the stick ----------------------------- */

  stickDown(e) {
    if (this.stickPointer !== null) return;
    this.stickPointer = e.pointerId;
    capture(this.zone, e.pointerId);
    this.originX = e.clientX;
    this.originY = e.clientY;

    // The stick appears where the thumb landed, in stage coordinates.
    const rect = this.zone.getBoundingClientRect();
    const scale = stageScale() || 1;
    this.stick.hidden = false;
    this.stick.style.left = `${(e.clientX - rect.left) / scale}px`;
    this.stick.style.top = `${(e.clientY - rect.top) / scale}px`;
    this.knob.style.transform = 'translate(-50%, -50%)';
    this.hint.classList.add('faded');
    this.firstInput();
    e.preventDefault();
  }

  stickMove(e) {
    if (e.pointerId !== this.stickPointer) return;
    // Real pixels moved on glass, converted into stage pixels - otherwise the stick
    // would feel completely different on a phone and on a big monitor.
    const scale = stageScale() || 1;
    const dx = (e.clientX - this.originX) / scale;
    const dy = (e.clientY - this.originY) / scale;

    const nx = clamp(dx / RANGE, -1, 1);
    const ny = clamp(dy / RANGE, -1, 1);

    // Screen y grows downward, so dragging UP is a negative dy - that is the throttle.
    this.steer = -curve(nx);            // dragging right must turn right on screen
    this.throttle = curve(Math.max(0, -ny));
    this.brake = curve(Math.max(0, ny));

    const kx = nx * RANGE * 0.62;
    const ky = ny * RANGE * 0.62;
    this.knob.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;
    e.preventDefault();
  }

  stickUp(e) {
    if (e.pointerId !== this.stickPointer) return;
    this.stickPointer = null;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.stick.hidden = true;
  }

  /* ------------------------------ buttons ------------------------------- */

  buttonDown(e, which, btn) {
    this.buttonPointers.set(e.pointerId, which);
    btn.classList.add('held');
    // The camera is edge-triggered: one press, one change, however long it is held.
    // Set before capturing the pointer, so nothing can come between the press and it
    // being recorded.
    if (which === 'camera') this.cameraQueued = true;
    capture(btn, e.pointerId);
    this.firstInput();
    e.preventDefault();
  }

  buttonUp(e, btn) {
    if (!this.buttonPointers.has(e.pointerId)) return;
    this.buttonPointers.delete(e.pointerId);
    btn.classList.remove('held');
  }

  buttonHeld(which) {
    for (const value of this.buttonPointers.values()) if (value === which) return true;
    return false;
  }

  firstInput() {
    if (this.onFirstInput) { this.onFirstInput(); this.onFirstInput = null; }
  }

  /* ------------------------------- reading ------------------------------ */

  /**
   * How tall a strip along the bottom the controls occupy, in CSS pixels.
   *
   * Measured from the real buttons rather than guessed, so it follows the stylesheet -
   * including the smaller buttons a short screen gets - and the HUD can be told
   * exactly how much room is left.
   */
  controlHeight() {
    if (!this.el || !this.active) return 0;
    const buttons = this.el.querySelector('.touch-buttons');
    if (!buttons) return 0;
    // offsetTop/offsetHeight are in the stage's own units - unlike a bounding rect,
    // which comes back multiplied by however much the stage is currently scaled.
    if (!buttons.offsetHeight) return 0;
    return Math.max(0, STAGE_H - buttons.offsetTop) + 4;
  }

  /** Stick and buttons combined, in the same shape the keyboard produces. */
  read() {
    if (!this.active) return null;
    return {
      throttle: clamp(Math.max(this.throttle, this.buttonHeld('throttle') ? 1 : 0), 0, 1),
      brake: clamp(Math.max(this.brake, this.buttonHeld('brake') ? 1 : 0), 0, 1),
      steer: clamp(this.steer, -1, 1),
    };
  }

  /** True once per press of the camera button. */
  cameraPressed() {
    if (!this.cameraQueued) return false;
    this.cameraQueued = false;
    return true;
  }

  dispose() {
    this.hide();
    this.el?.remove();
    this.el = null;
  }
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

/**
 * Capturing the pointer keeps a thumb that slides off a button still talking to it.
 * It is a nicety, not a requirement, and it throws if the browser has already let the
 * pointer go - so a failure here must never take the rest of the handler down with it.
 * That is exactly what happened to the camera button, which is set below the capture.
 */
function capture(el, pointerId) {
  try { el.setPointerCapture?.(pointerId); } catch { /* not captured; still works */ }
}

/**
 * Dead zone, then a gentle curve.
 *
 * Squaring the first part of the travel gives fine control for small corrections -
 * which is most of driving - while still reaching full lock at the edge. Without it,
 * a thumb is far too twitchy at speed.
 */
function curve(v) {
  const sign = v < 0 ? -1 : 1;
  const m = Math.abs(v);
  if (m < DEAD_ZONE) return 0;
  const t = (m - DEAD_ZONE) / (1 - DEAD_ZONE);
  return sign * (t * t * 0.65 + t * 0.35);
}
