/**
 * Keyboard input (Product Spec section 6).
 *
 * Sampled every frame. The camera key is edge-triggered, so holding it does not
 * cycle through the views. Key assignments:
 *
 *   1 player          arrow keys + Shift
 *   2 players  P1     W A S D + C
 *              P2     arrow keys + Shift
 *   3 players  P1     W A S D + C          P2  arrow keys + Shift
 *              P3     T F G H + B
 *   4 players  P1     W A S D + C          P2  arrow keys + Shift
 *              P3     T F G H + B          P4  I J K L + M
 *
 * On top of that, players one and two each have a classic-view switch - R and Enter -
 * which steps between the cockpit and the rear-view camera. See CLASSIC_KEYS.
 *
 * Player 3's keys only do anything in a 3 or 4 player race, and player 4's only in a
 * 4 player race - there is no car for them to drive otherwise. Players 1 and 2 keep
 * exactly the keys they have always had.
 *
 * Kept free of any browser or three.js dependency so the mapping can be tested
 * directly, which is where the exact key assignments are verified.
 */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

/**
 * Which keys drive which car, by player index.
 *
 * Player 3 is on T F G H because that is the left hand's natural home a row up from
 * WASD, and player 4 on I J K L because it is the same shape for the right hand. The
 * camera keys sit under the thumb of whichever hand is free.
 */
export const PLAYER_KEYS = [
  { up: 'w', down: 's', left: 'a', right: 'd', camera: 'c' },
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', camera: 'shift' },
  { up: 't', down: 'g', left: 'f', right: 'h', camera: 'b' },
  { up: 'i', down: 'k', left: 'j', right: 'l', camera: 'm' },
];

/** On your own you get the arrow keys, not WASD. */
const SOLO_KEYS = PLAYER_KEYS[1];

/** The keys for one player in a race of this size, or null if they are not in it. */
export function keysFor(playerIndex, mode) {
  if (playerIndex < 0 || playerIndex >= mode) return null;
  if (mode === 1) return SOLO_KEYS;
  return PLAYER_KEYS[playerIndex] || null;
}

/**
 * The classic-view switch: one key each for players one and two, stepping between
 * the cockpit and the rear-view camera.
 *
 * Note what this does NOT do: it does not follow the solo remap. The driving keys
 * change when you play on your own - one person gets the arrow keys rather than
 * WASD - but R is player one's classic switch whether or not anybody else is
 * playing, because on your own you ARE player one and being given a different key
 * for the same thing depending on who else turned up would be no help to anybody.
 *
 * Players three and four have no classic switch. Their hands are already full, and
 * every key near them belongs to somebody.
 */
export const CLASSIC_KEYS = ['r', 'Enter'];

export function classicKeyFor(playerIndex, mode) {
  if (playerIndex < 0 || playerIndex >= mode) return null;
  return CLASSIC_KEYS[playerIndex] || null;
}

/** How to write the classic switch on a menu, or '' for a player who has none. */
export function classicLabel(playerIndex, mode) {
  const key = classicKeyFor(playerIndex, mode);
  if (!key) return '';
  return `${key === 'Enter' ? 'Enter' : key.toUpperCase()} for cockpit / looking behind`;
}

/** Human-readable control summary, for the menus. */
export function controlLabel(playerIndex, mode) {
  const keys = keysFor(playerIndex, mode);
  if (!keys) return '';
  if (keys === SOLO_KEYS) return 'Arrow keys · Shift for camera';
  const arrows = keys.up.startsWith('Arrow');
  const drive = arrows ? 'Arrow keys' : `${keys.up}${keys.left}${keys.down}${keys.right}`.toUpperCase();
  const cam = keys.camera === 'shift' ? 'Shift' : keys.camera.toUpperCase();
  return `${drive} · ${cam} for camera`;
}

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

  /** True when this player drives with the arrow keys rather than letters. */
  usesArrows(playerIndex, mode) {
    return keysFor(playerIndex, mode)?.up === 'ArrowUp';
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
    const map = keysFor(playerIndex, mode);
    const keys = map ? {
      throttle: this.held(map.up) ? 1 : 0,
      brake: this.held(map.down) ? 1 : 0,
      steer: (this.held(map.left) ? 1 : 0) - (this.held(map.right) ? 1 : 0),
    } : { throttle: 0, brake: 0, steer: 0 };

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
    const map = keysFor(playerIndex, mode);
    if (map && this.consume(map.camera)) return true;
    return playerIndex === 0 ? !!this.alternate?.cameraPressed() : false;
  }

  /**
   * True once per press of this player's classic-view switch.
   *
   * Edge-triggered like the camera key: holding it must sit on one view rather than
   * flicking between the cockpit and the mirror many times a second.
   */
  classicPressed(playerIndex, mode) {
    const key = classicKeyFor(playerIndex, mode);
    return !!key && this.consume(key);
  }
}
