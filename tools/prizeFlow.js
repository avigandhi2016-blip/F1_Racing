/**
 * Prize points, the custom driver, and the celebration - against the real game.
 *
 *   node tools/runBrowserTest.mjs prizeFlow
 *   node tools/runBrowserTest.mjs prizeFlow --query device=mobile
 *
 * Walks the whole prize story: earn 100 points, spend them on a driver, take that
 * driver into a race, finish on the podium, see the confetti and the message, and
 * find the driver gone afterwards with fresh points banked.
 *
 * The race itself is not driven - the flag is brought forward with the real
 * finishRace(), so every step AFTER the flag runs exactly as it does in a real race
 * without waiting four minutes for one. tools/simulateSeason.mjs covers the racing.
 *
 * Add ?device=mobile to run the same story with the touch controls, because all of
 * this has to work in both.
 */
import '../src/main.js';
import { PRIZE_COST, podiumPointsFor, TITLE_POINTS } from '../src/profiles.js';
import { CELEBRATION_SECONDS } from '../src/ui/screens.js';
import { TEAMS } from '../src/data/teams.js';

const params = new URLSearchParams(location.search);
const wantMobile = params.get('device') === 'mobile';
const wantSeason = params.get('event') === 'season';

const report = document.getElementById('report');
const lines = [];
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

function log(ok, name, detail) {
  lines.push(`<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name}\n    ${detail}`);
  report.innerHTML = lines.join('\n');
}

const tick = () => new Promise((r) => setTimeout(r, 16));
async function until(pred, max = 900) {
  for (let i = 0; i < max; i++) {
    if (pred()) return true;
    await tick();
  }
  return false;
}

const count = (sel) => document.querySelectorAll(sel).length;
const text = (sel) => document.querySelector(sel)?.textContent ?? '';

function tapCard(sel, title) {
  for (const card of document.querySelectorAll(sel)) {
    const label = card.querySelector('.card-title, .team-name, .driver-name, .profile-name');
    if (label && label.textContent.includes(title)) {
      card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return true;
    }
  }
  return false;
}
const tapFirst = (sel) => {
  const el = document.querySelector(sel);
  if (el) el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return !!el;
};

(async () => {
  const game = window.__game;
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  game.store.clearChampionship();

  // Somebody who has already earned their prize - three podiums' worth and more.
  // Set up before the menus start, because the game checks for a prize the moment a
  // profile is chosen, and that is the behaviour being tested.
  const me = game.store.create('Prizewinner');
  game.store.addPrizePoints(me.id, PRIZE_COST);

  /* --- device --- */
  await until(() => count('.device-card') === 2, 400);
  tapCard('.device-card', wantMobile ? 'Mobile' : 'Desktop');
  await until(() => count('.mode-card') > 0, 400);
  log(game.device === (wantMobile ? 'mobile' : 'desktop'), 'device chosen',
    `running as ${game.device}`);
  tapCard('.mode-card', wantMobile ? 'Start racing' : '1 Player');

  /* --- who's playing: the prize is checked as soon as this is answered --- */
  await until(() => count('.profile-card') > 0, 400);
  const banner = text('.profile-prize');
  log(banner.includes('won'), 'the profile card says a prize is waiting', `"${banner}"`);
  tapCard('.profile-card', 'Prizewinner');

  const sawPrize = await until(() => count('.prize-team') > 0, 400);
  log(sawPrize, 'the prize screen appears once 100 points are earned',
    sawPrize ? `${count('.prize-team')} teams to choose from` : 'it never appeared');

  if (sawPrize) {
    const nameBox = document.querySelector('.prize-name');
    nameBox.value = 'Blaze';
    tapCard('.prize-team', 'Ferrari');
    tapCard('.action-card', 'Create my driver');

    await until(() => !!game.store.customDriver(me.id), 400);
    const made = game.store.customDriver(me.id);
    log(!!made && made.name === 'Blaze' && made.teamId === 'ferrari',
      'the driver is created as asked',
      made ? `${made.name} at ${made.teamId}` : 'nothing was created');
    log(game.store.prizePoints(me.id) === 0, 'the 100 points are spent',
      `${game.store.prizePoints(me.id)} points left`);
  }

  /* --- take it racing --- */
  await until(() => count('.event-card') > 0, 400);
  if (wantSeason) { await season(game, me); return; }
  tapCard('.event-card', 'Single race');

  await until(() => count('.driver-card') > 0, 400);
  const customCards = count('.custom-driver');
  log(customCards === 1, 'the prize driver is offered on the team screen',
    `${customCards} prize card among ${count('.driver-card')} drivers`);
  tapFirst('.custom-driver');

  await until(() => count('.track-card') > 0, 400);
  tapFirst('.track-card');

  const racing = await until(() => game.race && game.state === 'racing', 3000);
  const race = game.race;
  log(racing && !!race, 'the race starts', race ? `${race.cars.length} cars` : 'no race');
  if (!race) { finish(); return; }

  const mine = race.players[0];
  log(race.cars.length === TEAMS.length * 2 && mine.driver.custom === true && mine.team.id === 'ferrari',
    'you are in your own car and the grid is still full',
    `${race.cars.length} cars, you are ${mine.driver.code} for ${mine.team.name}`);

  const botsInPrizeCars = race.cars.filter((c) => !c.isPlayer && c.driver.custom).length;
  const ferrari = race.cars.filter((c) => c.team.id === 'ferrari');
  log(botsInPrizeCars === 0 && ferrari.length === 2, 'no bot is given the prize driver',
    `${botsInPrizeCars} bots in prize cars, Ferrari fields ${ferrari.length}`);

  /* --- bring the flag forward and watch what happens after it --- */
  report.classList.add('away');
  const pointsBefore = game.store.prizePoints(me.id);

  // Put the player at the front, so this is a podium finish, then wave the flag with
  // the game's own code rather than pretending. The running order has to be re-sorted
  // first: it is only recalculated while the race is being stepped.
  mine.progress = 9e6;
  race.updateOrder();
  race.finishRace();

  const celebrated = await until(() => count('.celebration-text') > 0, 900);
  const message = text('.celebration-text');
  const bits = count('.confetti-bit');
  log(celebrated && message === 'Congrats, you got on the podium!',
    'a podium finish gets the podium message', `"${message}"`);
  log(bits >= 20, 'a podium finish gets confetti', `${bits} pieces falling`);
  // What a podium pays depends on how long the race was, so ask the race.
  const worth = podiumPointsFor(race.laps);
  log(text('.celebration-sub').includes(`+${worth}`),
    'the message says what was earned',
    `"${text('.celebration-sub')}" for a ${race.laps}-lap race`);

  // It must hold for three seconds, and the results must not be up yet.
  const resultsEarly = count('.results-row') > 0;
  const goneBy = await until(() => count('.results-row') > 0, 900);
  log(!resultsEarly && goneBy, 'the results wait until the message has had its time',
    `results appeared after the ${CELEBRATION_SECONDS}s message, not before it`);

  log(game.store.prizePoints(me.id) === pointsBefore + worth,
    'the podium pays prize points for the length of the race',
    `${pointsBefore} -> ${game.store.prizePoints(me.id)} (+${worth} for ${race.laps} laps)`);

  /* --- and the driver is handed back --- */
  tapCard('.action-card', 'Back to menu');
  await until(() => !game.store.customDriver(me.id), 600);
  log(!game.store.customDriver(me.id), 'the prize driver is used up after its one race',
    'it is gone, and another 100 points are needed for the next one');

  await until(() => count('.driver-card') > 0 || count('.mode-card') > 0, 900);

  report.classList.remove('away');
  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  finish();
})();

/**
 * The championship story: the prize driver is kept for the WHOLE season, the title is
 * worth 25 points, and only then is the driver handed back.
 *
 * The calendar is cut to a single round so the season can actually be finished here;
 * everything else - scoring, the celebration, the payout, the retirement - is the
 * game's own code running normally.
 */
async function season(game, me) {
  tapCard('.event-card', 'Championship');

  await until(() => count('.driver-card') > 0, 400);
  const offered = count('.custom-driver');
  log(offered === 1, 'the prize driver is offered for a championship too',
    `${offered} prize card`);
  tapFirst('.custom-driver');

  await until(() => count('.calendar-item') > 0, 400);
  tapCard('.action-card', 'Start the season');

  const racing = await until(() => game.race && game.state === 'racing', 3000);
  const champ = game.championship;
  log(racing && !!champ, 'the season starts with your driver in it',
    champ ? `round ${champ.round} of ${champ.total}` : 'no season');
  if (!champ) { finish(); return; }

  const custom = game.store.customDriver(me.id);
  log(champ.customs.some((c) => c.id === custom?.id),
    'the season knows about the prize driver',
    `${champ.customs.length} custom driver(s) registered with the season`);
  log(custom?.usedFor === 'championship' && custom.seasonId === champ.id,
    'the driver is tied to this season, not to one race',
    `used for "${custom?.usedFor}"`);

  // A one-round season, so it can be finished here. The rest is the real thing.
  champ.rounds = [champ.nextTrackId];

  report.classList.add('away');
  const race = game.race;
  const mine = race.players[0];
  const mate = race.cars.find((c) => c.team.id === 'ferrari' && c !== mine);
  // 1st and 2nd for Ferrari, so the constructors' title is not in doubt.
  mine.progress = 9e6;
  mate.progress = 8e6;
  race.updateOrder();
  race.finishRace();

  // First the race message, then the results, then the championship message.
  await until(() => count('.celebration-text') > 0, 900);
  await until(() => count('.results-row') > 0, 900);
  tapCard('.action-card', 'Championship points');

  const crowned = await until(() =>
    text('.celebration-text').includes('Champions'), 900);
  log(crowned, 'winning the championship gets the champions message',
    `"${text('.celebration-text')}"`);
  log(count('.confetti-bit') >= 20, 'the championship gets confetti',
    `${count('.confetti-bit')} pieces falling`);

  await until(() => count('.standings-row') > 0, 900);
  const points = game.store.prizePoints(me.id);
  log(points >= TITLE_POINTS, 'the title pays 25 prize points',
    `${points} points banked (a podium in the race pays as well)`);

  log(!game.store.customDriver(me.id),
    'the prize driver is handed back once the season is over',
    'gone, as it should be after its one championship');

  report.classList.remove('away');
  log(errors.length === 0, 'no uncaught errors', errors.length ? errors.join(' | ') : 'clean');
  finish();
}

function finish() {
  report.classList.remove('away');
  const failed = lines.filter((l) => l.includes('FAIL')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__flowDone = true;
}
