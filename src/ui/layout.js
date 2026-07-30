/**
 * Screen layout (Product Spec section 5), and the fixed 640x360 stage.
 *
 * THE WHOLE GAME IS 640x360.
 *
 * Everything - the 3D view, the HUD, the menus, the touch controls - is laid out in a
 * 640x360 box and then scaled as one piece to fit whatever window it is in. Nothing
 * anywhere else needs to know how big the real window is: a button 40 px across is 40
 * of those 640, on every screen, and the browser does the scaling.
 *
 * The scale is always the same in both directions, so 16:9 is kept exactly and the
 * picture is never stretched. Whatever is left over at the sides or top and bottom is
 * plain black, like the bars either side of a widescreen film.
 *
 * Kept separate from main.js so the split can be checked directly: the panes must tile
 * the stage exactly, with no gap and no overlap, or a player's view ends up cut off
 * along one edge.
 */

/** The one true size. Every coordinate in the game is in these units. */
export const STAGE_W = 640;
export const STAGE_H = 360;

let currentScale = 1;

/**
 * The area actually visible to the player, in CSS pixels.
 *
 * NOT window.innerHeight. That can be taller than what you can really see - browser
 * toolbars that overlay the page, on-screen keyboards, a window dragged partly off
 * the bottom of the screen. visualViewport reports what is genuinely on screen;
 * innerHeight is the fallback.
 */
export function viewportSize() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const w = Math.floor(vv?.width || window.innerWidth);
  const h = Math.floor(vv?.height || window.innerHeight);
  return { w: Math.max(160, w), h: Math.max(120, h) };
}

/** The stage, in its own units. Always the same - that is the whole point. */
export function stageSize() {
  return { w: STAGE_W, h: STAGE_H };
}

/**
 * How many real screen pixels one stage pixel is currently worth.
 *
 * Needed by anything that reads real pointer coordinates - the touch controls - so it
 * can convert a thumb movement on glass into stage units.
 */
export function stageScale() {
  return currentScale;
}

/**
 * Fits the stage to the window: the largest whole-stage scale that still fits, with
 * the leftover space split evenly around it.
 *
 * Scaled with a CSS transform rather than by resizing anything. That keeps every
 * coordinate in the game fixed and hands the actual stretching to the browser, which
 * does it on the GPU for nothing.
 *
 * @param element the stage element, or null just to compute the numbers
 * @returns { scale, width, height, left, top } in real screen pixels
 */
export function fitStage(element = null, view = viewportSize()) {
  const scale = Math.min(view.w / STAGE_W, view.h / STAGE_H);
  const width = STAGE_W * scale;
  const height = STAGE_H * scale;
  const left = Math.round((view.w - width) / 2);
  const top = Math.round((view.h - height) / 2);

  currentScale = scale;

  if (element) {
    element.style.width = `${STAGE_W}px`;
    element.style.height = `${STAGE_H}px`;
    // Positioned at the top left and pushed into place, so the transform origin can
    // stay at 0 0 and the maths above is exactly what lands on screen.
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element.style.transform = `scale(${scale})`;
  }

  return { scale, width, height, left, top };
}

/** Turns a real screen point into stage coordinates. */
export function toStage(clientX, clientY, element = null) {
  const box = element?.getBoundingClientRect();
  const scale = currentScale || 1;
  return {
    x: (clientX - (box?.left ?? 0)) / scale,
    y: (clientY - (box?.top ?? 0)) / scale,
  };
}

/** Fires `fn` whenever the visible area changes, however it changed. */
export function onViewportChange(fn) {
  window.addEventListener('resize', fn);
  window.addEventListener('orientationchange', fn);
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', fn);
    vv.addEventListener('scroll', fn);
  }
}

/**
 * @param count  1 or 2 players
 * @param w      window width in CSS pixels
 * @param h      window height in CSS pixels
 * @returns array of { x, y, w, h }, top-left origin
 *
 * Two players are stacked: player 1 on top, player 2 underneath.
 *
 * The top pane takes the rounded-down half and the bottom pane takes the remainder,
 * so the two together always cover the window exactly, even when the height is an
 * odd number of pixels. Splitting both at h/2 would leave a one-pixel seam.
 */
export function computeViewports(count, w, h) {
  if (count <= 1) return [{ x: 0, y: 0, w, h }];

  const half = Math.floor(h / 2);
  return [
    { x: 0, y: 0, w, h: half },
    { x: 0, y: half, w, h: h - half },
  ];
}

/** True when a two-player layout is split left/right rather than top/bottom. */
export function isSideBySide(viewports) {
  return viewports.length > 1 && viewports[1].x > 0;
}
