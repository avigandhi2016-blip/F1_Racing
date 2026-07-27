/**
 * Dumps a circuit section by section. Run: node tools/dumpTrack.mjs [trackId]
 * Shows where each authored segment ends up, and what the AI speed profile thinks
 * is possible there - the quickest way to spot a corner the profile has got wrong.
 */
import { Track } from '../src/track/trackGeometry.js';
import { TRACKS, findTrack } from '../src/data/tracks.js';

const track = new Track(findTrack(process.argv[2] || TRACKS[0].id));
const DEG = Math.PI / 180;

console.log(`\n=== ${track.name}: ${track.length.toFixed(0)} m, `
  + `theoretical lap ${track.estimatedLapTime().toFixed(2)} s ===\n`);
console.log('  seg  kind      from     to    len   radius   angle   profile km/h   line k');
console.log('  ' + '-'.repeat(78));

let s = 0;
track.segments.forEach((seg, i) => {
  const len = seg.s !== undefined ? seg.s : Math.abs(seg.a) * DEG * seg.r;
  const from = s, to = s + len;
  // Slowest point the profile allows within this segment.
  let minV = Infinity, maxV = 0, kAt = 0;
  for (let p = from; p < to; p += 2) {
    const node = track.lineAtS(p);
    minV = Math.min(minV, node.v);
    maxV = Math.max(maxV, node.v);
    if (Math.abs(node.k) > Math.abs(kAt)) kAt = node.k;
  }
  console.log(
    `  ${String(i).padStart(3)}  ${(seg.s !== undefined ? 'straight' : 'corner  ')}`
    + `${from.toFixed(0).padStart(7)}${to.toFixed(0).padStart(7)}${len.toFixed(0).padStart(7)}`
    + `${seg.r ? seg.r.toFixed(0).padStart(8) : '       -'}`
    + `${seg.a ? (seg.a > 0 ? '+' : '') + seg.a.toFixed(0).padStart(7) : '       -'}`
    + `   ${(minV * 3.6).toFixed(0).padStart(4)} - ${(maxV * 3.6).toFixed(0).padStart(4)}`
    + `   ${kAt.toFixed(4).padStart(8)}`
  );
  s = to;
});

// Where does the profile ask for the most lateral g?
console.log('\n  highest lateral demand along the racing line:');
const rows = track.racingLine.map((p) => ({
  s: p.s, k: p.k, v: p.v, g: (p.v * p.v * Math.abs(p.k)) / 9.81,
})).sort((a, b) => b.g - a.g);
for (const r of rows.slice(0, 6)) {
  console.log(`    s=${r.s.toFixed(0).padStart(5)} m  ${(r.v * 3.6).toFixed(0).padStart(4)} km/h  `
    + `k=${r.k.toFixed(4)}  radius ${(1 / Math.abs(r.k)).toFixed(0).padStart(4)} m  `
    + `${r.g.toFixed(2)} g`);
}
console.log('');
