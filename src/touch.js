/**
 * Touch controls for playing on a phone or tablet.
 *
 * Two layouts, chosen on the screen after "Mobile":
 *
 *   'joystick'  Big round arcade buttons. LEFT and RIGHT on the left of the screen;
 *               FORWARD and BACKWARD on the right, with BRAKE and CAM beside them.
 *   'keyboard'  Square keycaps laid out like a keyboard: the arrow keys in their
 *               usual inverted T on the right, a wide SPACE bar for the brake and a
 *               SHIFT key for the camera on the left - the same keys a single player
 *               uses on desktop.
 *
 * Both layouts are plain buttons and report through `read()` in exactly the shape the
 * keyboard produces, so the game loop - and the physics behind it, which already
 * eases the wheel in and out - treats them like the arrow keys. BACKWARD and BRAKE
 * are both the brake input, which brakes while rolling forwards and selects reverse
 * once the car has stopped, just as the down arrow does.
 *
 * Every finger is tracked on its own, so steering with one thumb while accelerating
 * with the other works. A finger that slides off a button lets go of it; slide onto
 * a neighbouring button and that one is pressed instead, so a thumb can roll from
 * LEFT to RIGHT without lifting.
 */

export const TOUCH_LAYOUTS = ['joystick', 'keyboard'];
export const DEFAULT_TOUCH_LAYOUT = 'joystick';

export class TouchControls {
  constructor(root = document.body) {
    this.root = root;
    this.el = null;
    this.active = false;
    this.layout = DEFAULT_TOUCH_LAYOUT;
    this.cameraQueued = false;

    // pointerId -> the button that finger is on, or null while it is down but between
    // buttons. Sliding back onto a button presses it again.
    this.pointers = new Map();

    this.onFirstInput = null;
  }

  /** Is this device likely to be a touch device? Used only to pre-select a choice. */
  static likelyTouch() {
    if (typeof window === 'undefined') return false;
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
    const points = navigator?.maxTouchPoints || 0;
    return !!coarse && points > 0;
  }

  /** 'joystick' or 'keyboard'. Anything else falls back to the default. */
  setLayout(layout) {
    this.layout = TOUCH_LAYOUTS.includes(layout) ? layout : DEFAULT_TOUCH_LAYOUT;
    this.release();
    if (this.el) this.el.dataset.layout = this.layout;
  }

  /* ------------------------------ building ------------------------------ */

  build() {
    if (this.el) return;
    const el = document.createElement('div');
    el.className = 'touch-controls';
    el.dataset.layout = this.layout;
    el.innerHTML = `
      <div class="touch-pad" data-pad="joystick">
        <div class="touch-group touch-left">
          <button class="touch-btn steer" data-button="left" aria-label="Steer left">
            <span class="btn-icon">◀</span><span class="btn-label">LEFT</span>
          </button>
          <button class="touch-btn steer" data-button="right" aria-label="Steer right">
            <span class="btn-icon">▶</span><span class="btn-label">RIGHT</span>
          </button>
        </div>
        <div class="touch-group touch-right">
          <button class="touch-btn cam" data-button="camera" aria-label="Change camera">
            <span class="btn-icon">◉</span><span class="btn-label">CAM</span>
          </button>
          <button class="touch-btn brake" data-button="brake" aria-label="Brake and reverse">
            <span class="btn-icon">■</span><span class="btn-label">BRAKE</span>
          </button>
          <div class="touch-stack">
            <button class="touch-btn forward" data-button="forward" aria-label="Accelerate">
              <span class="btn-icon">▲</span><span class="btn-label">FORWARD</span>
            </button>
            <button class="touch-btn backward" data-button="backward" aria-label="Slow down and reverse">
              <span class="btn-icon">▼</span><span class="btn-label">BACK</span>
            </button>
          </div>
        </div>
      </div>
      <div class="touch-pad" data-pad="keyboard">
        <div class="touch-group touch-left key-left">
          <button class="touch-btn key key-shift" data-button="camera" aria-label="Change camera">
            <span class="key-cap">SHIFT</span><span class="key-label">camera</span>
          </button>
          <button class="touch-btn key key-space" data-button="brake" aria-label="Brake and reverse">
            <span class="key-cap">SPACE</span><span class="key-label">brake</span>
          </button>
        </div>
        <div class="touch-group touch-right key-arrows">
          <button class="touch-btn key key-up" data-button="forward" aria-label="Accelerate">
            <span class="key-cap">▲</span>
          </button>
          <button class="touch-btn key key-leftarrow" data-button="left" aria-label="Steer left">
            <span class="key-cap">◀</span>
          </button>
          <button class="touch-btn key key-down" data-button="backward" aria-label="Slow down and reverse">
            <span class="key-cap">▼</span>
          </button>
          <button class="touch-btn key key-rightarrow" data-button="right" aria-label="Steer right">
            <span class="key-cap">▶</span>
          </button>
        </div>
      </div>`;
    this.root.appendChild(el);
    this.el = el;

    // One set of listeners for the whole overlay: a finger is followed from wherever
    // it lands, so sliding between buttons and off them can be handled in one place.
    el.addEventListener('pointerdown', (e) => this.pointerDown(e));
    el.addEventListener('pointermove', (e) => this.pointerMove(e));
    el.addEventListener('pointerup', (e) => this.pointerUp(e));
    el.addEventListener('pointercancel', (e) => this.pointerUp(e));
    el.addEventListener('lostpointercapture', (e) => this.pointerUp(e));
    // Stop a long press turning into a text selection or a context menu.
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // A finger can be down when the app is switched away from; nothing would ever
    // tell us it lifted.
    window.addEventListener('blur', () => this.release());
  }

  show() {
    this.build();
    this.el.dataset.layout = this.layout;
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
    this.pointers.clear();
    this.refreshHeld();
  }

  /* ------------------------------ pointers ------------------------------ */

  /** The pad for the chosen layout. Buttons on the other one never count. */
  get pad() {
    return this.el?.querySelector(`.touch-pad[data-pad="${this.layout}"]`) || null;
  }

  /** The button of the active pad under this element, or null. */
  buttonAt(target) {
    const btn = target?.closest?.('.touch-btn');
    return btn && this.pad?.contains(btn) ? btn : null;
  }

  pointerDown(e) {
    const btn = this.buttonAt(e.target);
    if (!btn) return;
    this.pointers.set(e.pointerId, btn);
    // The camera is edge-triggered: one press, one change, however long it is held.
    // Set before capturing the pointer, so nothing can come between the press and it
    // being recorded.
    if (btn.dataset.button === 'camera') this.cameraQueued = true;
    capture(this.el, e.pointerId);
    this.refreshHeld();
    this.firstInput();
    e.preventDefault();
  }

  pointerMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    // The pointer is captured by the overlay, so ask what is really under the finger.
    const under = typeof document !== 'undefined' && document.elementFromPoint
      ? document.elementFromPoint(e.clientX, e.clientY) : null;
    let btn = this.buttonAt(under);
    // Sliding onto the camera does not press it - only a deliberate tap does.
    if (btn && btn.dataset.button === 'camera' && this.pointers.get(e.pointerId) !== btn) {
      btn = null;
    }
    if (btn === this.pointers.get(e.pointerId)) return;
    this.pointers.set(e.pointerId, btn);
    this.refreshHeld();
    e.preventDefault();
  }

  pointerUp(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    this.refreshHeld();
  }

  /** Lights up exactly the buttons a finger is on. */
  refreshHeld() {
    if (!this.el) return;
    const held = new Set(this.pointers.values());
    for (const btn of this.el.querySelectorAll('.touch-btn')) {
      btn.classList.toggle('held', held.has(btn));
    }
  }

  buttonHeld(which) {
    for (const btn of this.pointers.values()) if (btn && btn.dataset.button === which) return true;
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
    if (!this.el || !this.active || !this.pad) return 0;
    let top = Infinity;
    for (const group of this.pad.querySelectorAll('.touch-group')) {
      const box = group.getBoundingClientRect();
      if (box.height) top = Math.min(top, box.top);
    }
    if (!Number.isFinite(top)) return 0;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    return Math.max(0, viewportHeight - top) + 8;
  }

  /**
   * The buttons, in the same shape the keyboard produces.
   *
   * Steering follows the keyboard's sign: LEFT is positive. See InputManager.driveInput.
   */
  read() {
    if (!this.active) return null;
    return {
      throttle: this.buttonHeld('forward') ? 1 : 0,
      brake: this.buttonHeld('backward') || this.buttonHeld('brake') ? 1 : 0,
      steer: (this.buttonHeld('left') ? 1 : 0) - (this.buttonHeld('right') ? 1 : 0),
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

/**
 * Capturing the pointer keeps the overlay hearing about a finger after it slides off
 * the button it landed on, which is how sliding off - and onto the next button - is
 * noticed. It throws if the browser has already let the pointer go, so a failure here
 * must never take the rest of the handler down with it.
 */
function capture(el, pointerId) {
  try { el.setPointerCapture?.(pointerId); } catch { /* not captured; still works */ }
}
