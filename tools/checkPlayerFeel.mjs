/**
 * How hard is the car to drive on a keyboard?  Run: node tools/checkPlayerFeel.mjs
 *
 * Drives the car the way a person does - keys all the way on or off, with a reaction
 * delay - and reports, per steering setting: spins, time spent on the kerbs and in
 * the grass, how far sideways it got, how far wide it ran, and lap time.
 *
 * "Normal" is the default setting, and it should never spin, however clumsily it is
 * driven. The sharper settings are allowed to bite.
 */
import { STEERING_LEVELS } from '../src/physics/vehicle.js';
import { driveLaps } from './keyboardDriver.mjs';

const pad = (v, w) => String(v).padStart(w);
const time = (t) => (t ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : '   --   ');

// "beginner" pins the throttle, brakes far too late, and slams the wheel to full
// lock - the way most people actually play. That is the case that has to be safe.
const STYLE = process.argv[2] === 'beginner' ? 'beginner' : 'competent';
console.log(`\nDriving on a keyboard (${STYLE}): keys fully on or off, 0.16 s reaction\n`);
console.log('  sensitivity    spins    kerb    grass   slide   ran wide   best lap');
console.log('  ' + '-'.repeat(70));

for (const level of STEERING_LEVELS) {
  const r = driveLaps(level.id, 4, 0.16, STYLE);
  const notes = [];
  if (r.spins) notes.push('SPINS');
  if (r.onGrass > r.racingTime * 0.05) notes.push('IN THE GRASS');
  console.log(
    `  ${level.name.padEnd(13)}${pad(r.spins, 5)}${pad(r.onKerb.toFixed(1), 8)} s`
    + `${pad(r.onGrass.toFixed(1), 8)} s${pad(r.worstSlide.toFixed(0), 8)}d`
    + `${pad(r.worstWide.toFixed(1), 10)} m   ${time(r.best)}`
    + (notes.length ? '   <-- ' + notes.join(', ') : '')
  );
}

/* How well does the default hold up for a less practised driver? A slower reaction
 * means later, coarser corrections - the difference between someone who has driven
 * the track before and someone who has not. */
console.log('\n  "Normal" against slower reactions (a less practised driver)\n');
console.log('  reaction    spins    grass    slide   ran wide   best lap');
console.log('  ' + '-'.repeat(58));
for (const reaction of [0.12, 0.16, 0.22, 0.30, 0.40]) {
  const r = driveLaps('normal', 3, reaction, STYLE);
  console.log(
    `  ${pad((reaction * 1000).toFixed(0), 5)} ms${pad(r.spins, 8)}`
    + `${pad(r.onGrass.toFixed(1), 8)} s${pad(r.worstSlide.toFixed(0), 8)}d`
    + `${pad(r.worstWide.toFixed(1), 10)} m   ${time(r.best)}`
    + (r.spins ? '   <-- SPINS' : '')
  );
}
console.log('');
