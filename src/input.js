/**
 * Keyboard input (Product Spec section 6).
 *
 * Sampled every frame. The camera key is edge-triggered, so holding it does not
 * cycle through the views. Key assignments are fixed by the spec:
 *
 *   1 player          arrow keys + Shift
 *   2 players  P1     W A S D + C
 *              P2     arrow keys + Shift
 *
 * Kept free of any browser or three.js dependency so the mapping can be tested
 * directly, which is where the spec's exact key assignments are verified.
 */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

export class InputManager {
  constructor(target = null) {
    this.down = new Set();
    this.pressed = new Set();     // keys that went down since the last read
    this.onFirstInput = null;
    /**
     * An optional second source of driving input - the on-screen controls on a phone.
     * Anything with `read()` and `cameraPressed()` will do, which keeps this file free
     * of the DOM and means the key mapping can still be tested on its own.
     */
    this.alternate = null;
    if (target) this.attach(target);
  }

  attach(target) {
    target.addEventListener('keydown', (e) => {
      // Stop the page scrolling while driving.
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault?.();
      }
      this.keyDown(this.normalise(e));
    });
    target.addEventListener('keyup', (e) => this.keyUp(this.normalise(e)));
    target.addEventListener('blur', () => this.down.clear());
  }

  normalise(e) {
    if (e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') return 'shift';
    return e.key.length === 1 ? e.key.toLowerCase() : e.key;
  }

  keyDown(key) {
    if (!this.down.has(key)) this.pressed.add(key);
    this.down.add(key);
    if (this.onFirstInput) { this.onFirstInput(); this.onFirstInput = null; }
  }

  keyUp(key) { this.down.delete(key); }

  held(...keys) { return keys.some((k) => this.down.has(k)); }

  /** True once per physical key press, never again while it is held. */
  consume(...keys) {
    for (const k of keys) {
      if (this.pressed.has(k)) { this.pressed.delete(k); return true; }
    }
    return false;
  }

  endFrame() { this.pressed.clear(); }

  /** True when this player drives with the arrow keys rather than WASD. */
  usesArrows(playerIndex, mode) {
    return mode === 1 || playerIndex === 1;
  }

  /**
   * @param playerIndex 0 or 1
   * @param mode        1 or 2
   *
   * D and the right arrow steer right on screen; A and the left arrow steer left.
   *
   * Note the sign. The simulation's lateral axis points along world +X, and in a
   * Y-up right-handed world a car facing +Z has +X on its LEFT - so a positive
   * steering command turns the car left on screen. The player's idea of "right" is
   * converted here, at the one boundary between a person's intent and the
   * simulation, so that the physics, the AI and the track all keep the single
   * consistent convention they were built and tested with.
   */
  driveInput(playerIndex, mode) {
    const arrows = this.usesArrows(playerIndex, mode);
    const up = arrows ? this.held('ArrowUp') : this.held('w');
    const down = arrows ? this.held('ArrowDown') : this.held('s');
    const left = arrows ? this.held('ArrowLeft') : this.held('a');
    const right = arrows ? this.held('ArrowRight') : this.held('d');
    const keys = {
      throttle: up ? 1 : 0,
      brake: down ? 1 : 0,
      steer: (left ? 1 : 0) - (right ? 1 : 0),
    };

    // On-screen controls drive player 1 and combine with the keyboard, so a phone
    // plugged into a keyboard still works and neither cancels the other out.
    const touch = playerIndex === 0 ? this.alternate?.read() : null;
    if (!touch) return keys;
    return {
      throttle: Math.max(keys.throttle, touch.throttle || 0),
      brake: Math.max(keys.brake, touch.brake || 0),
      steer: clamp(keys.steer + (touch.steer || 0), -1, 1),
    };
  }

  cameraPressed(playerIndex, mode) {
    const key = this.usesArrows(playerIndex, mode) ? this.consume('shift') : this.consume('c');
    if (key) return true;
    return playerIndex === 0 ? !!this.alternate?.cameraPressed() : false;
  }
}
