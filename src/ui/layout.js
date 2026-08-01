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
 * @param count  1 to 4 players
 * @param w      stage width
 * @param h      stage height
 * @returns array of { x, y, w, h }, top-left origin, INDEXED BY PLAYER
 *
 * The array is in player order, not reading order: `viewports[0]` is always player
 * 1's, wherever on the screen that happens to be. Everything downstream - cameras,
 * HUD, audio - just uses its own index, so the seating plan lives here and nowhere
 * else.
 *
 *   1 player    the whole stage
 *   2 players   stacked, player 1 on top, player 2 underneath
 *   3 players   three columns: player 1 left, player 3 middle, player 2 right
 *   4 players   quarters: player 4 top left,    player 1 top right
 *                         player 3 bottom left, player 2 bottom right
 *
 * Panes always tile the stage exactly. Each split takes the rounded-down share and
 * gives the remainder to the last pane, so an odd width or height cannot leave a
 * one-pixel seam - which is what "somebody's screen is cut off" looks like.
 */
export function computeViewports(count, w, h) {
  if (count <= 1) return [{ x: 0, y: 0, w, h }];

  if (count === 2) {
    const half = Math.floor(h / 2);
    return [
      { x: 0, y: 0, w, h: half },
      { x: 0, y: half, w, h: h - half },
    ];
  }

  if (count === 3) {
    const third = Math.floor(w / 3);
    const left = { x: 0, y: 0, w: third, h };
    const middle = { x: third, y: 0, w: third, h };
    const right = { x: third * 2, y: 0, w: w - third * 2, h };
    // Player 1 left, player 2 right, player 3 in the middle between them.
    return [left, right, middle];
  }

  const halfW = Math.floor(w / 2);
  const halfH = Math.floor(h / 2);
  const topLeft = { x: 0, y: 0, w: halfW, h: halfH };
  const topRight = { x: halfW, y: 0, w: w - halfW, h: halfH };
  const bottomLeft = { x: 0, y: halfH, w: halfW, h: h - halfH };
  const bottomRight = { x: halfW, y: halfH, w: w - halfW, h: h - halfH };
  // Player 1 top right, player 2 bottom right, player 3 bottom left, player 4 top left.
  return [topRight, bottomRight, bottomLeft, topLeft];
}

/** True when a two-player layout is split left/right rather than top/bottom. */
export function isSideBySide(viewports) {
  return viewports.length > 1 && viewports[1].x > 0;
}

/**
 * The lines between the panes, as rectangles to fill.
 *
 * Worked out from the panes themselves rather than from the player count: every pane
 * edge that is not a stage edge is an internal join and gets a line. That way the
 * dividers cannot disagree with the layout above, however it changes.
 */
export function dividers(viewports, w, h, thickness = 2) {
  if (!viewports || viewports.length < 2) return [];
  const verticals = new Set();
  const horizontals = new Set();

  for (const vp of viewports) {
    if (vp.x > 0) verticals.add(vp.x);
    if (vp.y > 0) horizontals.add(vp.y);
  }

  const half = thickness / 2;
  return [
    ...[...verticals].map((x) => ({ x: x - half, y: 0, w: thickness, h })),
    ...[...horizontals].map((y) => ({ x: 0, y: y - half, w, h: thickness })),
  ];
}
