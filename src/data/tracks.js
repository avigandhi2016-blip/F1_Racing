/**
 * Circuit definitions (Product Spec section 4), ordered easiest to hardest.
 *
 * Layouts are ORIGINAL but written to capture the character of each real venue:
 * Austria's short uphill blasts, Monza's endless straights, Spa's long climb,
 * Monaco's walls and hairpin. Nothing is copied corner-for-corner.
 *
 * Segment format (see trackGeometry.js):
 *   { s: length_m, g: grade }            straight
 *   { r: radius_m, a: angle_deg, g: .. } corner, +angle = right, -angle = left
 * Corner angles sum to +360 so the lap closes as one clockwise loop.
 */

export const TRACKS = [
  {
    id: 'austria',
    name: 'Alpine Ring',
    country: 'Austria',
    difficulty: 1,
    laps: 5,
    width: 15.5,
    grip: 1.02,      // surface grip multiplier: 1.0 is a normal, well-used circuit
    topSpeed: 92,    // m/s ceiling for the AI speed profile
    scenery: { grass: '#3f6b34', sky: '#8fc4e8', hills: '#5c7f4a', season: 'alpine' },
    notes: 'Short, three heavy braking zones, big elevation. The gentlest introduction.',
    // Shape: a long triangle climbing to a summit hairpin, with a left-right
    // wiggle on the descent. Wide, forgiving, and only nine corners.
    segments: [
      { s: 640, g: 0.050, fix: true }, // main straight, climbing
      { r: 55, a: 120, g: 0.030 },     // T1 right, still uphill
      { s: 700, g: 0.070 },            // long climb, flat out
      { r: 30, a: 120 },               // T2 hairpin at the summit
      { s: 560, g: -0.055 },           // long downhill run
      { r: 140, a: -55 },              // T3 fast left kink
      { s: 300, g: -0.040 },
      { r: 90, a: 55 },                // T4 right, back onto line
      { s: 260, g: -0.030 },
      { r: 50, a: 120 },               // T5 final right
      { s: 220, g: -0.020 },           // short run to the line
    ],
  },
];

export function findTrack(id) {
  return TRACKS.find((t) => t.id === id) || TRACKS[0];
}
