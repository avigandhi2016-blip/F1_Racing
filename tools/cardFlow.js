/**
 * My Driver Card, end to end against the real game. Open tools/cardFlow.html, or:
 *   node tools/runBrowserTest.mjs cardFlow --screenshot card.png
 *
 * title -> My Driver Card -> account -> team -> number -> country -> picture (a real
 * uploaded photo, framed with zoom) -> the card; then an edit; then a real race result
 * recorded against the account moves the rating. Leaves the finished card on screen.
 */
import '../src/main.js';
import { driverRating, takenNumbers } from '../src/driverCard.js';

const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => {
  if (!/cancelled|home/.test(String(e.reason))) errors.push(String(e.reason));
});
function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}
const tick = () => new Promise((r) => setTimeout(r, 16));
async function frames(n) { for (let i = 0; i < n; i++) await tick(); }
async function until(pred, maxTicks = 600) {
  for (let i = 0; i < maxTicks; i++) { if (pred()) return true; await tick(); }
  return false;
}
function press(key) {
  for (const type of ['keydown', 'keyup']) {
    window.dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true }));
  }
}
const count = (sel) => document.querySelectorAll(sel).length;
const text = (sel) => document.querySelector(sel)?.textContent ?? '';
async function chooseWhere(sel, match, max = 120) {
  for (let i = 0; i < max; i++) {
    const f = document.querySelector(`${sel}.focused`);
    if (f && match(f)) { press('Enter'); await frames(3); return true; }
    press('ArrowRight');
    await frames(1);
  }
  return false;
}
const titled = (t) => (e) => (e.querySelector('.card-title, .country-name')?.textContent || e.textContent).includes(t);

/** A stand-in photograph: a face, hair and a blue T-shirt, as a real JPEG file. */
async function testPhoto() {
  const c = document.createElement('canvas');
  c.width = 400; c.height = 500;
  const g = c.getContext('2d');
  g.fillStyle = '#9fb7c9'; g.fillRect(0, 0, 400, 500);
  // The T-shirt: blue, lit from the left, with folds and a white logo on the chest.
  const shirt = g.createLinearGradient(40, 0, 360, 0);
  shirt.addColorStop(0, '#3f82ea'); shirt.addColorStop(1, '#1d4c9c');
  g.fillStyle = shirt;
  g.beginPath(); g.moveTo(40, 500); g.lineTo(60, 380); g.quadraticCurveTo(200, 340, 340, 380); g.lineTo(360, 500); g.fill();
  g.strokeStyle = 'rgba(10,30,70,0.45)'; g.lineWidth = 7;
  for (const fx of [140, 250, 300]) { g.beginPath(); g.moveTo(fx, 400); g.quadraticCurveTo(fx + 15, 450, fx - 5, 500); g.stroke(); }
  g.fillStyle = '#ffffff'; g.fillRect(110, 410, 60, 34);              // the old logo
  g.fillStyle = '#e8432f'; g.fillRect(122, 418, 36, 18);
  g.fillStyle = '#e2b08a'; g.fillRect(170, 300, 60, 70);             // neck
  g.beginPath(); g.ellipse(200, 220, 95, 120, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#3a2412'; g.beginPath(); g.ellipse(200, 130, 100, 60, 0, Math.PI, Math.PI * 2); g.fill();
  g.fillStyle = '#222';
  g.beginPath(); g.arc(165, 215, 10, 0, Math.PI * 2); g.arc(235, 215, 10, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#8a3b2a'; g.lineWidth = 6;
  g.beginPath(); g.arc(200, 270, 32, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  return new File([blob], 'me.jpg', { type: 'image/jpeg' });
}

(async () => {
  const game = window.__game;
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  // Another account already holding #7, to prove numbers are not shared.
  const rival = game.store.create('Rival');
  game.store.saveDriverCard(rival.id, { teamId: 'ferrari', number: 7, country: null, look: {}, photo: null });

  await until(() => count('.device-card') === 2, 300);
  await chooseWhere('.device-card', titled('Desktop'));
  await until(() => count('.mode-card') > 0, 300);
  log(await chooseWhere('.mode-card', titled('My Driver Card')), 'My Driver Card is on the main menu',
    'chose it');

  // Choose (make) an account.
  await until(() => count('.profile-card, .name-input') > 0, 300);
  log(text('.screen-header h1').includes('whose card'), 'first, choose your account', text('.screen-header h1'));
  const add = [...document.querySelectorAll('.card')].find((c) => /add|new/i.test(c.textContent));
  if (!document.querySelector('.name-input') && add) {
    await chooseWhere('.card', (e) => e === add);
  }
  await until(() => !!document.querySelector('.name-input'), 300);
  const input = document.querySelector('.name-input');
  input.value = 'Card Tester';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  // No card yet: the maker starts with the team.
  await until(() => count('.card-team') > 0, 600);
  log(count('.card-team') === 11, 'no card yet, so it starts with the team', `${count('.card-team')} teams, each in its suit`);
  await chooseWhere('.card-team', titled('McLaren'));

  await until(() => count('.number-tile') > 0, 300);
  const sevenTaken = document.querySelectorAll('.number-tile')[6].classList.contains('taken');
  const fortyFourFree = !document.querySelectorAll('.number-tile')[43].classList.contains('taken');
  log(sevenTaken && fortyFourFree, "another account's number is blocked, a real driver's is not",
    '#7 (Rival) greyed out; #44 (Hamilton) available');
  await chooseWhere('.number-tile', (e) => e.textContent === '44');

  await until(() => count('.country-tile') > 0, 300);
  await chooseWhere('.country-tile', titled('Great Britain'));

  await until(() => !!document.getElementById('card-photo-input'), 300);
  log(count('.swatch-option') > 0, 'no photo: a generated driver, with looks to choose', `${count('.swatch-option')} colour choices`);
  // Upload a photograph, the way the file picker would hand it over.
  const file = await testPhoto();
  const dt = new DataTransfer();
  dt.items.add(file);
  const fileInput = document.getElementById('card-photo-input');
  fileInput.files = dt.files;
  fileInput.dispatchEvent(new Event('change'));
  const framed = await until(() => [...document.querySelectorAll('.picture-option .card-title')].some((e) => e.textContent === 'Zoom in'), 600);
  const optionNames = [...document.querySelectorAll('.picture-option .card-title')].map((e) => e.textContent);
  log(framed && !optionNames.some((n) => /shirt/i.test(n)),
    'an uploaded photo gets framing controls only - nothing to change the photo', optionNames.filter(Boolean).join(' · '));
  const uploaded = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
  await chooseWhere('.picture-option', titled('Zoom in'));
  await until(() => !!document.getElementById('card-photo-input'), 300);
  await chooseWhere('.picture-option', titled('Done'));

  await until(() => !!document.querySelector('.driver-card-canvas'), 600);
  const me = game.store.list().find((p) => p.name === 'Card Tester');
  const card = game.store.driverCard(me.id);
  log(card?.teamId === 'mclaren' && card.number === 44 && card.country === 'GB' && !!card.photo?.data && card.photo.zoom > 1,
    'the card is saved to the account', `McLaren #44, GB, photo ${Math.round((card?.photo?.data.length || 0) / 1024)} KB, zoom ${card?.photo?.zoom.toFixed(2)}`);
  log(card?.photo?.data === uploaded, 'the photo is saved exactly as uploaded', `${uploaded.length} characters, byte for byte`);
  {
    // The card shows the photo's own pixels: compare it with the photo drawn on its own.
    const { renderCard, photoRect, PORTRAIT_BOX: B, CARD_W, CARD_H } = await import('../src/driverCard.js');
    const img = await new Promise((r) => { const im = new Image(); im.onload = () => r(im); im.src = uploaded; });
    const onCard = renderCard(document.createElement('canvas'), { profile: game.store.get(me.id), card, photoImg: img }, 1);
    const alone = document.createElement('canvas'); alone.width = CARD_W; alone.height = CARD_H;
    const actx = alone.getContext('2d');
    actx.imageSmoothingQuality = 'high';
    const r = photoRect(img, card.photo, B.x, B.y, B.w, B.h);
    actx.beginPath(); actx.rect(B.x, B.y, B.w, B.h); actx.clip();
    actx.drawImage(img, r.x, r.y, r.w, r.h);
    const px = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3);
    let worst = 0, n = 0;
    for (let y = Math.max(B.y, r.y) + 4; y < Math.min(B.y + B.h, r.y + r.h) - 4; y += 23) {
      for (let x = Math.max(B.x, r.x) + 4; x < Math.min(B.x + B.w, r.x + r.w) - 4; x += 23) {
        const a = px(onCard, x, y), b2 = px(alone, x, y);
        worst = Math.max(worst, ...a.map((v, i) => Math.abs(v - b2[i])));
        n++;
      }
    }
    log(n > 50 && worst <= 2, 'on the card the photo is unchanged: no shirt, no filter, no shading',
      `${n} points compared, largest difference ${worst}`);
  }
  log(text('.rating-big') === '0', 'a brand-new driver is rated low', `rating ${text('.rating-big')}`);
  log(!game.store.driverCard(rival.id)?.photo && game.store.driverCard(rival.id).number === 7,
    "each account keeps its own card", "Rival's card untouched");

  // Results count: a podium and a win go on the record, as a race would put them there.
  for (const position of [3, 1]) {
    game.store.recordRace(me.id, { trackId: 'silverstone', laps: 3, bestLap: 48, position, fieldSize: 22, tookFastestLap: false, practice: false });
  }
  const expected = driverRating(game.store.get(me.id)).rating;
  // Edit the team: the stats stay, the card changes colour.
  await chooseWhere('.action-card', titled('Change team'));
  await until(() => count('.card-team') > 0, 300);
  await chooseWhere('.card-team', titled('Williams'));
  await until(() => !!document.querySelector('.driver-card-canvas'), 600);
  await frames(5);
  const after = game.store.driverCard(me.id);
  log(after.teamId === 'williams' && after.number === 44 && !!after.photo,
    'changing team keeps the number and the photo', `now ${after.teamId} #${after.number}`);
  log(text('.rating-big') === String(expected) && expected > 0,
    'the rating moves with real results, and editing does not touch them',
    `rating ${text('.rating-big')} after a 3rd and a win; ${game.store.get(me.id).career.races} races on record`);
  log(takenNumbers(game.store, rival.id).has(44), 'the rival can no longer take #44', 'blocked for Rival');

  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  const failed = lines.filter((l) => l.includes('FAIL')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  // Leave the card visible for the screenshot.
  report.style.display = 'none';
  console.log(lines.join('\n').replace(/<[^>]+>/g, ''));
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__flowDone = true;
})().catch((e) => { log(false, 'flow crashed', e.stack || String(e)); report.style.display = ''; window.__flowDone = true; });
