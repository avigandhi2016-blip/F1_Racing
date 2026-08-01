/**
 * Screen layout for one or two players (Product Spec section 5).
 *
 * Kept separate from main.js so the split can be checked directly: the panes must
 * tile the window exactly, with no gap and no overlap, or a player's view ends up
 * cut off along one edge.
 */

/**
 * The area actually visible to the player, in CSS pixels.
 *
 * NOT window.innerHeight. That can be taller than what you can really see - browser
 * toolbars that overlay the page, on-screen keyboards, a window dragged partly off
 * the bottom of the screen. Anything drawn in that extra height is simply lost, and
 * in a stacked split screen the loss all lands on player 2 at the bottom.
 * visualViewport reports what is genuinely on screen; innerHeight is the fallback.
 */
export function viewportSize() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const w = Math.floor(vv?.width || window.innerWidth);
  const h = Math.floor(vv?.height || window.innerHeight);
  return { w: Math.max(320, w), h: Math.max(240, h) };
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
    // The leftover one or two pixels are handed out one per column rather than all
    // dumped on the last one, so no column is ever more than a pixel wider than
    // another. Three "equal" sections where one is two pixels fatter is visible on a
    // divider line.
    const base = Math.floor(w / 3);
    const spare = w - base * 3;
    const widths = [base + (spare > 0 ? 1 : 0), base + (spare > 1 ? 1 : 0), base];

    const left = { x: 0, y: 0, w: widths[0], h };
    const middle = { x: widths[0], y: 0, w: widths[1], h };
    const right = { x: widths[0] + widths[1], y: 0, w: widths[2], h };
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
