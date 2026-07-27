/**
 * Authoring check for circuit layouts. Run: node tools/checkTracks.mjs
 *
 * Reports, per track: net turn (should be -360), how far the raw loop misses
 * closing on itself, lap length, estimated lap time and 5-lap race time
 * (spec requires at least 3 minutes), plus the slowest and fastest points.
 */
import { TRACKS } from '../src/data/tracks.js';
import { Track, measureClosure } from '../src/track/trackGeometry.js';

const fmtTime = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

for (const def of TRACKS) {
  const track = new Track(def);
  const m = measureClosure(def, track.segments);
  const lap = track.estimatedLapTime();
  const speeds = track.racingLine.map((p) => p.v);
  const w = track.bounds.maxX - track.bounds.minX;
  const h = track.bounds.maxZ - track.bounds.minZ;

  const closurePct = (m.error / m.length) * 100;
  const flag = (ok) => (ok ? 'ok  ' : 'FAIL');

  console.log(`\n=== ${def.name} (${def.country}) ===`);
  console.log(`  net turn       ${m.netTurn.toFixed(1)} deg      ${flag(Math.abs(Math.abs(m.netTurn) - 360) < 0.01)}`);
  console.log(`  closure error  ${m.error.toFixed(2)} m (${closurePct.toFixed(3)}% of lap)  ${flag(closurePct < 0.5)}`);
  console.log(`  solver         ${track.closure.errorBefore.toFixed(0)} m -> ${track.closure.errorAfter.toFixed(2)} m, `
    + `straights stretched up to ${(track.closure.maxStretch * 100).toFixed(0)}%`);
  console.log(`  elevation err  ${m.errorY.toFixed(1)} m`);
  console.log(`  lap length     ${track.length.toFixed(0)} m`);
  console.log(`  footprint      ${w.toFixed(0)} x ${h.toFixed(0)} m`);
  console.log(`  elevation      ${(track.bounds.maxY - track.bounds.minY).toFixed(1)} m`);
  console.log(`  est lap        ${fmtTime(lap)}`);
  console.log(`  est race (${track.laps})  ${fmtTime(lap * track.laps)}   ${flag(lap * track.laps >= 180)}`);
  console.log(`  speed range    ${(Math.min(...speeds) * 3.6).toFixed(0)} - ${(Math.max(...speeds) * 3.6).toFixed(0)} km/h`);
}
console.log('');
