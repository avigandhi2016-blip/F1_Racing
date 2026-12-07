/**
 * Circuit definitions (Product Spec section 4), ordered easiest to hardest.
 *
 * Layouts are ORIGINAL but written to capture the character of each real venue:
 * Austria's short uphill blasts, Monza's endless straights and chicanes, Spa's long
 * climb, Suzuka's esses, Monaco's walls and hairpin. Nothing is copied
 * corner-for-corner, and no real circuit's name is used.
 *
 * Segment format (see trackGeometry.js):
 *   { s: length_m, g: grade }            straight
 *   { r: radius_m, a: angle_deg, g: .. } corner, +angle = right, -angle = left
 *
 * Corner angles must sum to +360 for a clockwise lap or -360 for an anticlockwise
 * one. Chicanes and esses are written as balanced pairs that cancel out, so they can
 * be dropped into a straight without disturbing that sum.
 *
 * The lap does NOT have to join up by hand: solveClosure adjusts straight lengths and
 * corner radii by the smallest amount that closes it exactly, and never touches the
 * corner angles. Run `node tools/checkTracks.mjs` after any edit.
 */

export const TRACKS = [
  {
    id: 'silverstone',
    name: 'Silverstone',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'low',
    country: 'Great Britain',
    difficulty: 1,
    laps: 5,
    width: 16.5,     // the widest road on the calendar: room to get it wrong
    grip: 1.04,
    topSpeed: 92,
    scenery: { grass: '#4c7a3a', sky: '#a8c8e0', skyTop: '#5a8cc0', hills: '#3d6430' },
    notes: 'Fast, wide and open, like Northampton with the sting taken out. The easiest lap of all.',
    // Shape: Northampton's big open sweepers, but every corner is a long, generous
    // radius and there is only one gentle kink to think about. Four real corners.
    segments: [
      { s: 620, fix: true },           // main straight
      { r: 115, a: 90 },               // long, wide right
      { s: 420 },
      { r: 100, a: 80 },               // another open right
      { s: 500 },
      { r: 170, a: -40 }, { r: 170, a: 40 }, // a lazy left-right kink, taken flat
      { s: 300 },
      { r: 125, a: 100 },              // sweeping right
      { s: 460 },
      { r: 135, a: 90 },               // final right onto the straight
      { s: 260 },
    ],
  },

  {
    id: 'austria',
    name: 'Alpine Ring',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'medium',
    country: 'Austria',
    difficulty: 2,
    laps: 5,
    width: 15.5,
    grip: 1.02,      // surface grip multiplier: 1.0 is a normal, well-used circuit
    topSpeed: 92,    // m/s ceiling for the AI speed profile
    scenery: { grass: '#3f6b34', sky: '#8fc4e8', skyTop: '#3f7fc4', hills: '#5c7f4a' },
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

  {
    id: 'italy',
    name: 'Velocita Park',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'high',
    country: 'Italy',
    difficulty: 3,
    laps: 5,
    width: 15,
    grip: 1.0,
    topSpeed: 95,
    scenery: { grass: '#4a7a3a', sky: '#9fd0ee', skyTop: '#4a8ccc', hills: '#3f6b34' },
    notes: 'Enormous straights split by tight chicanes. The fastest lap of the year.',
    // A long rectangle: two 1 km sides and two shorter ones, with chicanes dropped
    // into the straights. Flat, so the whole lap is about braking and traction.
    segments: [
      { s: 520, fix: true },           // main straight
      { r: 34, a: 60 }, { r: 34, a: -60 },  // first chicane
      { s: 460 },
      { r: 65, a: 90 },                // T1 right
      { s: 280 },
      { r: 30, a: -70 }, { r: 30, a: 70 },  // second chicane
      { s: 320 },
      { r: 80, a: 90 },                // T2 right
      { s: 420 },
      { r: 36, a: 55 }, { r: 36, a: -55 },  // third chicane
      { s: 460 },
      { r: 75, a: 90 },                // T3 right
      { s: 300 },
      { r: 120, a: 40 }, { r: 120, a: -40 }, // fast kink
      { s: 220 },
      { r: 110, a: 90 },               // long final right, taken flat
      { s: 90 },
    ],
  },

  {
    id: 'belgium',
    name: 'Ardennes Forest',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'veryLow',
    country: 'Belgium',
    difficulty: 4,
    laps: 5,
    width: 14.5,
    grip: 0.99,
    topSpeed: 94,
    scenery: { grass: '#355c2c', sky: '#a8bcc8', skyTop: '#5f7f9a', hills: '#2d4a24' },
    notes: 'A steep uphill sweeper, a long flat-out climb, and fast corners all lap.',
    segments: [
      { s: 340, g: -0.040, fix: true }, // downhill to the first corner
      { r: 32, a: 130 },                // tight hairpin right
      { s: 280, g: -0.060 },            // plunge down to the compression
      { r: 70, a: -45, g: 0.090 },      // uphill left...
      { r: 70, a: 45, g: 0.120 },       // ...into a steep right. The signature corner.
      { s: 640, g: 0.060 },             // long climb, flat out
      { r: 60, a: 95 },                 // right at the top
      { s: 200, g: -0.020 },
      { r: 80, a: -70 },
      { s: 240, g: -0.050 },
      { r: 90, a: 75 },
      { s: 380, g: -0.040 },
      { r: 120, a: -60 },               // long, fast, downhill left
      { s: 280 },
      { r: 70, a: 80 },
      { s: 250, g: 0.030 },
      { r: 55, a: 100 },
      { s: 320, g: 0.020 },
      { r: 100, a: -40 },
      { s: 190 },
      { r: 65, a: 50 },                 // final right onto the straight
    ],
  },

  {
    id: 'spain',
    name: 'Catalan Circuit',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'high',
    country: 'Spain',
    difficulty: 5,
    laps: 5,
    width: 14,
    grip: 1.0,
    topSpeed: 91,
    scenery: { grass: '#6b7a3a', sky: '#a8d4ee', skyTop: '#4a8fc4', hills: '#7a7a4a' },
    notes: 'A long opening right that never ends, then a slow, technical final sector.',
    segments: [
      { s: 620, fix: true },
      { r: 55, a: 95 },                // T1 right
      { s: 140 },
      { r: 60, a: -40 },               // T2 left
      { s: 340 },
      { r: 130, a: 110 },              // T3: very long right, keeps tightening
      { s: 380 },
      { r: 70, a: -45 },
      { s: 180 },
      { r: 50, a: 90 },
      { s: 300 },
      { r: 85, a: -30 },
      { s: 240 },
      { r: 45, a: 105 },               // slow right
      { s: 160 },
      { r: 60, a: -30 },
      { s: 200 },
      { r: 40, a: 125 },               // tight final right
      { s: 140 },
      { r: 75, a: -20 },               // last kink onto the straight
      { s: 180 },
    ],
  },

  {
    id: 'england',
    name: 'Northampton Fields',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'low',
    country: 'England',
    difficulty: 6,
    laps: 5,
    width: 14,
    grip: 0.99,
    topSpeed: 93,
    scenery: { grass: '#4a7038', sky: '#b8c8d4', skyTop: '#6e8ca4', hills: '#3d5c30' },
    notes: 'Flowing, fast and open. A chain of high-speed sweepers with no time to rest.',
    segments: [
      { s: 560, fix: true },           // main straight
      { r: 95, a: 85 },                // fast right
      { s: 260 },
      { r: 60, a: 75 },
      { s: 460 },
      { r: 70, a: 80 },
      { s: 160 },
      { r: 110, a: 70 },               // long, opening right
      { s: 520 },
      { r: 150, a: -55 },              // very fast left
      { s: 180 },
      // The esses: four linked high-speed direction changes, taken almost flat.
      { r: 85, a: 60 }, { r: 85, a: -60 }, { r: 80, a: 55 }, { r: 80, a: -55 },
      { s: 400 },
      { r: 130, a: 105 },              // long right onto the straight
      { s: 220 },
    ],
  },

  {
    id: 'usa',
    name: 'Lone Star Circuit',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'veryHigh',
    country: 'USA',
    difficulty: 7,
    laps: 5,
    width: 14,
    grip: 0.98,
    topSpeed: 94,
    scenery: { grass: '#7a7340', sky: '#bcd8ee', skyTop: '#5a96c8', hills: '#6b6438' },
    notes: 'A blind uphill braking zone, a run of esses, and a huge back straight.',
    // Anticlockwise.
    segments: [
      { s: 380, g: 0.090, fix: true }, // steep climb to a blind crest
      { r: 35, a: -110, g: 0.020 },    // tight left over the top - the hardest corner
      { s: 190, g: -0.050 },
      // Downhill esses.
      { r: 65, a: -55 }, { r: 65, a: 55 }, { r: 60, a: -50 }, { r: 60, a: 50 },
      { s: 360 },
      { r: 90, a: -75 },
      { s: 240 },
      { r: 50, a: -95 },
      { s: 820 },                      // long back straight
      { r: 32, a: -120 },              // hairpin left at the end of it
      { s: 330 },
      { r: 70, a: 60 },
      { s: 220 },
      { r: 60, a: -85 },
      { s: 280 },
      { r: 45, a: 65 },                // final right onto the straight
      { s: 200 },
    ],
  },

  {
    id: 'singapore',
    name: 'Singapore',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'extreme',
    country: 'Singapore',
    difficulty: 8,
    laps: 5,
    width: 12,
    grip: 0.97,
    topSpeed: 86,
    barrierOffset: 3.2,              // a street circuit: walls on both sides
    scenery: { grass: '#5a6658', sky: '#b4ccd8', skyTop: '#4f86b4', hills: '#3f5a46' },
    notes: 'Velocita\'s straights and chicanes squeezed between city walls. Tight, technical and relentless.',
    // Anticlockwise. Built like Velocita - straights broken up by chicanes - but every
    // corner is slow and square, the chicanes are tighter, and the walls are close.
    segments: [
      { s: 380, fix: true },           // main straight
      { r: 22, a: -80 }, { r: 26, a: 60 }, { r: 24, a: -70 }, // T1-T3 snake
      { s: 260 },
      { r: 45, a: 45 },                // fast right kink
      { s: 420 },
      { r: 18, a: -90 },               // tight left
      { s: 160 },
      { r: 20, a: 90 },                // right
      { s: 140 },
      { r: 20, a: -90 },               // left
      { s: 300 },
      { r: 26, a: -60 }, { r: 26, a: 60 }, // chicane
      { s: 220 },
      { r: 16, a: -95 },               // the slowest corner of the lap
      { s: 360 },                      // bridge straight
      { r: 22, a: 70 }, { r: 22, a: -70 }, // chicane
      { s: 180 },
      { r: 22, a: -90 },
      { s: 200 },
      { r: 35, a: -40 },               // final left onto the straight
      { s: 120 },
    ],
  },

  {
    id: 'miami',
    name: 'Miami',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'extreme',
    country: 'USA',
    difficulty: 9,
    laps: 5,
    width: 13.5,
    grip: 0.98,
    topSpeed: 93,
    barrierOffset: 6.0,              // a temporary circuit: walls, but some run-off
    scenery: { grass: '#5f8a4a', sky: '#9fd4f2', skyTop: '#2f86d0', hills: '#3f7a46' },
    notes: 'A huge back straight, quick esses and one fiddly, walled chicane. Just short of Suzuka.',
    // Anticlockwise.
    segments: [
      { s: 560, fix: true },           // main straight
      { r: 40, a: -90 },               // T1 left
      { s: 120 },
      { r: 55, a: 60 }, { r: 55, a: -60 }, // quick esses
      { s: 300 },
      { r: 70, a: -75 },
      { s: 380 },
      { r: 24, a: -70 }, { r: 20, a: 70 }, // the tight, walled chicane
      { s: 180 },
      { r: 30, a: -105 },              // slow left onto the back straight
      { s: 900 },                      // the long back straight
      { r: 28, a: -90 },               // heavy braking at the end of it
      { s: 160 },
      { r: 60, a: 50 },
      { s: 200 },
      { r: 45, a: -50 },               // final left onto the straight
      { s: 150 },
    ],
  },

  {
    id: 'japan',
    name: 'Suzuka Highlands',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'medium',
    country: 'Japan',
    difficulty: 10,
    laps: 5,
    width: 13.5,
    grip: 0.99,
    topSpeed: 93,
    scenery: { grass: '#3f6b4a', sky: '#c8d8e4', skyTop: '#6e94b0', hills: '#35563a' },
    notes: 'Six linked esses, a long spoon and a flat-out kink. Rhythm is everything.',
    segments: [
      { s: 540, fix: true },
      { r: 100, a: 40 },               // long opening right...
      { r: 70, a: 45 },                // ...that keeps tightening
      { s: 140 },
      // The esses: six changes of direction, all taken at high speed.
      { r: 75, a: -50 }, { r: 75, a: 50 },
      { r: 70, a: -45 }, { r: 70, a: 45 },
      { r: 65, a: -40 }, { r: 65, a: 40 },
      { s: 180 },
      { r: 60, a: 70 },                // downhill right
      { s: 110 },
      { r: 45, a: 60 },                // tighter right, blind
      { s: 280 },
      { r: 32, a: 90 },                // hairpin
      { s: 360 },
      { r: 120, a: -50 },              // fast left
      { s: 230 },
      { r: 80, a: 55 },                // spoon, part one...
      { r: 70, a: 45 },                // ...and part two, much tighter
      { s: 640 },                      // back straight
      { r: 160, a: -45 },              // flat-out left kink
      { s: 280 },
      { r: 50, a: 50 },                // final chicane right
      { s: 180 },
    ],
  },

  {
    id: 'canada',
    name: 'Ile Saint Circuit',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'medium',
    country: 'Canada',
    difficulty: 11,
    laps: 5,
    width: 13,
    grip: 0.98,
    topSpeed: 95,
    barrierOffset: 4.0,              // a street circuit: the walls are right there
    scenery: { grass: '#4a6b4a', sky: '#b0c8dc', skyTop: '#5a84a8', hills: '#3a5440' },
    notes: 'Stop-and-go: long straights, hard chicanes, and a wall waiting at the last one.',
    segments: [
      { s: 320, fix: true },
      { r: 45, a: 90 }, { r: 45, a: -90 },   // opening chicane, right then left
      { s: 360 },
      { r: 60, a: -85 },
      { s: 230 },
      { r: 50, a: 95 },
      { s: 460 },
      { r: 35, a: -70 }, { r: 35, a: 70 },   // chicane
      { s: 420 },
      { r: 30, a: 180 },                     // full hairpin, slowest point of the lap
      { s: 820 },                            // long run back
      { r: 32, a: 65 }, { r: 32, a: -65 },   // chicane
      { s: 280 },
      { r: 55, a: 80 },
      { s: 180 },
      { r: 40, a: 90 },                      // final chicane - the wall is on the exit
      { s: 160 },
    ],
  },

  {
    id: 'monaco',
    name: 'Harbour Streets',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'medium',
    country: 'Monaco',
    difficulty: 12,
    laps: 5,
    width: 10.5,
    grip: 0.97,
    topSpeed: 78,
    barrierOffset: 2.6,              // barriers on both sides, all the way round
    scenery: { grass: '#6b6b5a', sky: '#bcd8e8', skyTop: '#4a8cc0', hills: '#7a7060', trees: false },
    notes: 'Narrow, walled, and slower than anywhere else. No room for a single mistake.',
    segments: [
      { s: 220, fix: true },
      { r: 32, a: 60 },                // right, out of the square
      { s: 260, g: 0.070 },            // climb to the top of the hill
      { r: 55, a: -85 },               // left at the crest
      { s: 90 },
      { r: 35, a: 55 },                // right past the casino
      { s: 130, g: -0.050 },           // dropping down again
      { r: 26, a: 50 },
      { s: 60 },
      { r: 12, a: 170 },               // the hairpin: walking pace, walls both sides
      { s: 80, g: -0.040 },
      { r: 30, a: 55 },
      { s: 340, g: -0.020 },           // the fast run along the water
      { r: 45, a: -60 }, { r: 45, a: 60 },   // chicane
      { s: 140 },
      { r: 60, a: -70 },               // quick left
      { s: 100 },
      // Around the swimming pool: left, right, left, right, all against the walls.
      { r: 35, a: -65 }, { r: 35, a: 65 }, { r: 30, a: -60 }, { r: 30, a: 60 },
      { s: 110 },
      { r: 22, a: 80 },                // slow right
      { s: 70 },
      { r: 35, a: 45 },                // final right onto the straight
      { s: 110 },
    ],
  },
  {
    id: 'toronto',
    name: 'Toronto',
    // How hot it runs: sets how fast the cars heat up (race/temperature.js).
    heat: 'high',
    country: 'Canada',
    difficulty: 13,
    laps: 5,
    width: 10,
    grip: 0.96,
    topSpeed: 80,
    barrierOffset: 2.4,              // walls on both sides, closer even than Monaco
    scenery: { grass: '#5e665a', sky: '#b8cfe0', skyTop: '#4c80ae', hills: '#4a5a4c', trees: false },
    notes: 'The hardest lap of all: narrower than Monaco, walls everywhere, and the tightest hairpin on the calendar.',
    segments: [
      { s: 260, fix: true },
      { r: 14, a: 95 },                // T1: a near-hairpin right, straight off the line
      { s: 150 },
      { r: 18, a: -85 },               // left
      { s: 220 },
      { r: 22, a: 90 },                // right
      { s: 120 },
      { r: 30, a: -60 }, { r: 30, a: 60 }, // chicane between the walls
      { s: 180 },
      { r: 11, a: 175 },               // the hairpin: slower than Monaco's
      { s: 300 },
      { r: 25, a: -70 }, { r: 25, a: 70 }, // chicane
      { s: 140 },
      { r: 16, a: 90 },
      { s: 100 },
      { r: 20, a: -80 },
      { s: 160 },
      { r: 18, a: 75 },                // final right onto the straight
      { s: 160 },
    ],
  },
];

export function findTrack(id) {
  return TRACKS.find((t) => t.id === id) || TRACKS[0];
}
