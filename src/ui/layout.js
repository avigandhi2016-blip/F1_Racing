/**
 * Screen layout for one or two players (Product Spec section 5).
 *
 * Kept separate from main.js so the split can be checked directly: the panes must
 * tile the window exactly, with no gap and no overlap, or a player's view ends up
 * cut off along one edge.
 */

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
