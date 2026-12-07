/**
 * Drives the real game to check the corner buttons and the new camera view.
 *
 * Three things are hard to be sure of anywhere but a real browser:
 *
 *   - pause actually stops the cars, rather than just putting a word on the screen;
 *   - home gets out of a race AND out of a menu, and leaves nothing behind holding
 *     the keyboard - the failure that matters most, because an abandoned screen
 *     stealing the arrow keys only shows up on the screen AFTER the one you left;
 *   - the looking-behind view renders like any other view.
 *
 * Run: node tools/runBrowserTest.mjs controlsFlow
 */
import '../src/main.js';
import { VIEWS } from '../src/render/cameras.js';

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
async function frames(n) { for (let i = 0; i < n; i++) await tick(); }

const count = (sel) => document.querySelectorAll(sel).length;
const shown = (sel) => {
  const el = document.querySelector(sel);
  return !!el && !el.classList.contains('hidden');
};
const tap = (sel) => {
  const el = document.querySelector(sel);
  if (el) el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return !!el;
};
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
/**
 * A whole key press, down AND up.
 *
 * The camera key is edge-triggered on purpose - holding it must not cycle through
 * the views - so a test that only ever presses down gets exactly one view change and
 * then nothing, which looks like a broken camera rather than a broken test.
 */
const key = (k) => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true }));
};

/** Menus -> a race, so there is something to pause. */
async function driveToRace(game, players = 1) {
  await until(() => count('.device-card') === 2, 400);
  tapCard('.device-card', 'Desktop');
  await until(() => count('.mode-card') > 0, 400);
  tapCard('.mode-card', players === 2 ? '2 Players' : '1 Player');

  /* One "who's driving" screen per player, then one driver choice per player.
   * Always the first account that is still free: player two cannot take player one's,
   * and a card that is already spoken for has no click handler at all, so aiming at
   * one by name simply hangs. */
  for (let i = 0; i < players; i++) {
    await until(() => count('.profile-card:not(.taken):not(.add-card)') > 0, 400);
    document.querySelector('.profile-card:not(.taken):not(.add-card)')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await tick();
  }
  await until(() => count('.event-card') > 0, 400);
  tapCard('.event-card', 'Single race');
  for (let i = 0; i < players; i++) {
    await until(() => count('.driver-card:not(.taken)') > 0, 400);
    document.querySelector('.driver-card:not(.taken)')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await tick();
  }
  await until(() => count('.track-card') > 0, 400);
  document.querySelector('.track-card').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return until(() => !!game.race, 900);
}

(async () => {
  const game = window.__game;
  for (const p of [...game.store.list()]) game.store.remove(p.id);
  game.store.clearChampionship();
  // Two accounts, because a two-player race needs one each.
  game.store.create('Tester');
  game.store.create('Tester 2');

  /* --- the home button is offered where it should be --- */
  await until(() => count('.device-card') === 2, 400);
  log(!shown('#home-button'),
    'no home button on the very first screen', 'that screen IS home');

  tapCard('.device-card', 'Desktop');
  await until(() => count('.mode-card') > 0, 400);
  log(shown('#home-button'), 'home appears once past the device screen',
    'shown on the mode-selection screen');

  /* --- the awards page, from the mode screen --- */
  // Give somebody a record to have won, so the page has something on it.
  const tester = game.store.list()[0];
  game.store.data.records = {};
  game.store.recordRace(tester.id, {
    trackId: 'austria', laps: 3, bestLap: 48.5, position: 1, practice: false,
  });

  const opened = tapCard('.mode-card', 'Awards');
  const onAwards = await until(() => count('.awards-screen') > 0, 400);
  log(opened && onAwards, 'the Awards button opens the awards page',
    onAwards ? 'the awards page is showing' : 'never opened');

  const awardCards = count('.award-card');
  const carPics = count('.award-car');
  const timeText = document.querySelector('.award-time')?.textContent || '';
  log(awardCards >= 1 && carPics >= awardCards && timeText.includes('48.500'),
    'it shows the award with its time and an F1 picture',
    `${awardCards} award(s), ${carPics} car picture(s), time "${timeText}"`);
  log(count('.setting-option') >= 1, 'it lets you choose whose awards to see',
    `${count('.setting-option')} account(s) to pick from`);

  // Back out of the awards, and the mode screen is there again.
  tapCard('.action-card', 'Back');
  const returned = await until(() => count('.mode-card') > 0, 400);
  log(returned, 'leaving the awards returns to the menu',
    returned ? 'the mode screen is back' : 'did not come back');

  /* --- the back button goes one page back, not all the way out --- */
  /* On the mode screen the page behind really is the device screen, so back is
   * offered there and does the same thing home does. That is not a clash: back
   * always means one page, and here one page happens to be all of them. */
  log(shown('#back-button'), 'back is offered wherever there is a page behind you',
    'shown on the mode screen, whose previous page is the device screen');
  tap('#back-button');
  const toDevice = await until(() => count('.device-card') === 2, 400);
  log(toDevice, 'back from the mode screen reaches the device screen',
    toDevice ? 'one page back is the device screen' : 'did not go back');
  tapCard('.device-card', 'Desktop');
  await until(() => count('.mode-card') > 0, 400);

  tapCard('.mode-card', '1 Player');
  await until(() => count('.profile-card') > 0, 400);
  log(shown('#back-button'), 'back appears once there is a page behind you',
    'shown on the who-is-driving screen');

  tap('#back-button');
  const wentBack = await until(() => count('.mode-card') > 0, 400);
  log(wentBack && count('.device-card') === 0,
    'back goes ONE page, not all the way to the start',
    wentBack ? 'returned to the mode screen, not the device screen' : 'did not go back');

  /* --- and two pages in, back still only undoes one --- */
  tapCard('.mode-card', '1 Player');
  await until(() => count('.profile-card') > 0, 400);
  document.querySelector('.profile-card:not(.taken):not(.add-card)')
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const onEvent = await until(() => count('.event-card') > 0, 400);
  tap('#back-button');
  const backToProfiles = await until(() => count('.profile-card') > 0, 400);
  log(onEvent && backToProfiles && count('.mode-card') === 0,
    'from two pages in, back returns to the page before',
    backToProfiles ? 'event screen -> who is driving' : 'did not return');

  // Out to the menu again for the rest of the run.
  tap('#home-button');
  await until(() => count('.device-card') === 2, 400);
  tapCard('.device-card', 'Desktop');
  await until(() => count('.mode-card') > 0, 400);

  /* --- home from the multiplayer / driver screens --- */
  tapCard('.mode-card', '2 Players');
  await until(() => count('.profile-card') > 0, 400);
  log(shown('#home-button'), 'home is offered while choosing who is playing',
    'shown on the profile screen');

  tap('#home-button');
  const backHome = await until(() => count('.device-card') === 2, 400);
  log(backHome, 'home from a menu returns to the device screen',
    backHome ? 'device screen is showing again' : 'never got back');

  /* --- and nothing is left holding the keyboard --- */
  // The abandoned screen used to keep its keydown listener. If it still had it, the
  // arrow keys would move a highlight on a screen that is no longer on display, and
  // Enter would fire its choice - so the count of focused cards is the tell.
  key('ArrowRight');
  key('ArrowRight');
  await frames(4);
  const focused = count('.focused');
  log(focused <= 1, 'the abandoned screen let go of the keyboard',
    `${focused} card(s) highlighted across the whole page`);

  /* --- get into a race --- */
  const racing = await driveToRace(game);
  log(racing, 'a race starts', racing ? `${game.race.cars.length} cars` : 'never started');
  log(shown('#pause-button') && shown('#home-button'),
    'both buttons are in the corner during gameplay',
    `pause ${shown('#pause-button')}, home ${shown('#home-button')}`);

  // Let the lights go out and the cars actually get going.
  await until(() => game.race && game.race.phase === 'racing', 900);
  await frames(30);

  /* --- pause freezes it --- */
  const before = game.race.cars.map((c) => ({ x: c.vehicle.x, z: c.vehicle.z }));
  const timeBefore = game.race.time;
  tap('#pause-button');
  await frames(30);
  const moved = game.race.cars.reduce((most, c, i) =>
    Math.max(most, Math.hypot(c.vehicle.x - before[i].x, c.vehicle.z - before[i].z)), 0);
  log(game.paused && moved < 0.01, 'the pause button freezes the race',
    `furthest any car moved in 30 frames: ${moved.toFixed(4)} m`);
  log(game.race.time === timeBefore, 'the race clock stops too',
    `still ${game.race.time.toFixed(2)}s`);

  /* --- and it starts again --- */
  tap('#pause-button');
  await frames(30);
  const resumed = game.race.cars.reduce((most, c, i) =>
    Math.max(most, Math.hypot(c.vehicle.x - before[i].x, c.vehicle.z - before[i].z)), 0);
  log(!game.paused && resumed > 0.5, 'pressing it again carries on',
    `cars moved ${resumed.toFixed(1)} m after resuming`);

  // P does the same thing.
  key('p');
  await frames(3);
  const pausedByKey = game.paused;
  key('p');
  await frames(3);
  log(pausedByKey && !game.paused, 'P pauses and unpauses as well as the button',
    'toggled twice from the keyboard');

  /* --- every camera view, including the new one --- */
  const seen = new Set();
  for (let i = 0; i < VIEWS.length; i++) {
    seen.add(game.rigs[0].view);
    key('Shift');
    await frames(8);
    const p = game.rigs[0].camera.position;
    if (![p.x, p.y, p.z].every(Number.isFinite)) {
      errors.push(`camera went non-finite in ${game.rigs[0].view}`);
    }
  }
  log(seen.size === VIEWS.length && seen.has('rear'),
    'every camera view renders, looking behind included', [...seen].join(', '));

  /* --- the classic-view switch, player 1, on his own --- */
  game.rigs[0].setView('bird');
  await frames(3);
  key('r');
  await frames(6);
  const fromBird = game.rigs[0].view;
  key('r');
  await frames(6);
  const thenRear = game.rigs[0].view;
  key('r');
  await frames(6);
  const backToCockpit = game.rigs[0].view;
  log(fromBird === 'cockpit' && thenRear === 'rear' && backToCockpit === 'cockpit',
    'R steps player 1 through the classic views',
    `bird -> ${fromBird} -> ${thenRear} -> ${backToCockpit}`);

  // Holding it must not flick back and forth many times a second.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
  await frames(3);
  const afterPress = game.rigs[0].view;
  await frames(30);
  const stillThere = game.rigs[0].view === afterPress;
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'r', bubbles: true }));
  log(stillThere, 'holding R does not keep switching',
    `stayed on ${afterPress} for 30 frames with the key down`);

  /* --- home walks out of a race --- */
  tap('#home-button');
  const leftRace = await until(() => count('.device-card') === 2, 600);
  log(leftRace && !game.race, 'home leaves a race and returns to the device screen',
    leftRace ? 'device screen showing, race torn down' : 'never got back');
  log(!shown('#pause-button'), 'the pause button goes away with the race',
    'hidden once there is nothing to pause');

  /* --- and the game still works afterwards --- */
  const raceAgain = await driveToRace(game, 2);
  log(raceAgain, 'a new race can be started after going home',
    raceAgain ? `${game.race.cars.length} cars back on the grid` : 'could not start again');

  /* --- two players, each on their own key, neither touching the other --- */
  if (raceAgain && game.rigs.length === 2) {
    game.rigs[0].setView('chase');
    game.rigs[1].setView('bird');
    await frames(3);

    key('r');
    await frames(6);
    log(game.rigs[0].view === 'cockpit' && game.rigs[1].view === 'bird',
      'R moves player 1 only',
      `P1 ${game.rigs[0].view}, P2 ${game.rigs[1].view}`);

    key('Enter');
    await frames(6);
    log(game.rigs[1].view === 'cockpit' && game.rigs[0].view === 'cockpit',
      'Enter moves player 2 to the cockpit, leaving player 1 where he was',
      `P1 ${game.rigs[0].view}, P2 ${game.rigs[1].view}`);

    key('Enter');
    await frames(6);
    log(game.rigs[1].view === 'rear' && game.rigs[0].view === 'cockpit',
      'a second Enter takes player 2 on to looking behind, alone',
      `P1 ${game.rigs[0].view}, P2 ${game.rigs[1].view}`);
  }

  /* --- Movie mode, from the results screen of a two-player race --- */
  /* Bring the flag forward with the game's own code rather than pretending, so
   * everything after it - the celebration, the results, the film - runs exactly as it
   * does in a real race. Let it run a few seconds first so there is a race to watch
   * back. The running order is only recalculated while the race is being stepped, so
   * it is re-sorted before the flag. */
  await frames(180);
  report.classList.add('away');
  /* Give the players a lap time before the flag. Three seconds of racing is not a
   * lap, so nobody would have one - and a track record is a lap time, so without this
   * there would be nothing for the achievement to be about. */
  game.store.data.records = {};
  game.race.players.forEach((car, i) => { car.bestLap = 48.5 + i; });
  game.race.updateOrder();
  game.race.finishRace();
  // How long the race actually lasted, so the film can be checked against the race
  // it came from rather than against a number picked out of the air.
  const raceLasted = game.race.time;
  const gotResults = await until(() => count('.results-row') > 1, 1800);
  report.classList.remove('away');

  const movieCard = [...document.querySelectorAll('.action-card')]
    .find((c) => c.querySelector('.card-title')?.textContent === 'Movie');
  log(gotResults && !!movieCard, 'the results screen offers a Movie button',
    movieCard ? 'a card labelled "Movie" is on the results screen' : 'no Movie button');

  if (movieCard) {
    movieCard.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const inMovie = await until(() => game.state === 'movie' && !!game.movie, 400);
    log(inMovie, 'the Movie button plays the film',
      inMovie ? 'movie mode running' : 'never entered movie mode');

    if (inMovie) {
      const movie = game.movie;
      log(shown('#movie-bar'), 'the transport bar is on screen',
        'play, wind, camera and exit are all real buttons');

      /* The film is the whole race, not a minute of highlights.
       *
       * Measured against how long this race actually lasted. It is allowed to run a
       * few seconds PAST the flag and usually does: the cars carry on to the end of
       * their cool-down lap and the recording carries on with them, so the film ends
       * where the cars stopped rather than mid-corner on the last lap. What it must
       * never be is short of the flag. */
      const covered = movie.duration - raceLasted;
      log(covered > -0.1 && covered < 10, 'the film is the whole race',
        `${movie.duration.toFixed(1)}s of film for a ${raceLasted.toFixed(1)}s race`);

      // It plays.
      const startedAt = movie.time;
      await frames(20);
      log(movie.time > startedAt, 'it plays forwards',
        `advanced ${(movie.time - startedAt).toFixed(2)}s of race`);

      // Pause holds it.
      tap('#movie-bar .movie-button:nth-child(3)');
      await frames(2);
      const heldAt = movie.time;
      await frames(20);
      log(movie.paused && movie.time === heldAt, 'the pause button holds it still',
        `still at ${movie.time.toFixed(2)}s`);

      /* Fast forward and rewind. Wound back near the start first: at eight times
       * speed the film covers a lot of race in a few frames, and running off the end
       * legitimately pauses it - which would look like fast forward not working. */
      movie.seekFraction(0.15);
      movie.play();
      const half = movie.time;
      for (let i = 0; i < 3; i++) tap('#movie-bar .movie-button:nth-child(4)');
      await frames(10);
      log(movie.rate > 1 && movie.time > half, 'fast forward runs it on faster',
        `running at ${movie.rate}x`);

      const beforeRewind = movie.time;
      for (let i = 0; i < 6; i++) tap('#movie-bar .movie-button:nth-child(2)');
      await frames(12);
      log(movie.rate < 0 && movie.time < beforeRewind, 'rewind winds it back',
        `running at ${movie.rate}x, back to ${movie.time.toFixed(1)}s`);

      // Every camera view, the new one included.
      movie.pause();
      const views = new Set();
      for (let i = 0; i < VIEWS.length; i++) {
        views.add(game.rigs[0].view);
        key('Shift');
        await frames(6);
      }
      log(views.size === VIEWS.length && views.has('rear') && views.has('cockpit'),
        'every camera view works in the film', [...views].join(', '));

      // Both players can be watched back.
      const first = movie.followed;
      tap('#movie-bar .movie-button:nth-child(8)');
      await frames(4);
      log(movie.followed !== first && movie.followable.length >= 2,
        'the film can follow either player in a shared race',
        `${movie.followable.length} cars followable`);

      // And it closes cleanly back to the results.
      tap('#movie-bar .movie-button:nth-child(9)');
      const back = await until(() => count('.results-row') > 1, 600);
      log(back && game.state !== 'movie' && !shown('#movie-bar'),
        'closing the film returns to the results screen',
        back ? 'results are showing again, bar hidden' : 'did not come back');
    }
  }

  /* --- a record lap earns an achievement on the results screen --- */
  // Back to the results (the film was closed above), where the report strip lives.
  const recordBox = document.querySelector('.report-record');
  const holder = game.store.list().find((p2) => (p2.achievements || []).length);
  log(!!holder, 'a record lap earns an achievement',
    holder
      ? `${holder.name} holds ${holder.achievements.length} record(s), `
        + `first at "${holder.achievements[0].trackId}" in ${holder.achievements[0].time.toFixed(3)}s`
      : 'nobody was credited with a track record');
  log(!!recordBox, 'the results screen says so',
    recordBox ? recordBox.textContent.replace(/s+/g, ' ').trim() : 'no record panel on screen');

  // And the achievement survives somebody else taking the record off them.
  if (holder) {
    const kept = holder.achievements.length;
    const other = game.store.list().find((p2) => p2.id !== holder.id);
    const before = game.store.trackRecord(holder.achievements[0].trackId).time;
    game.store.recordRace(other.id, {
      trackId: holder.achievements[0].trackId, laps: 3,
      bestLap: before - 0.5, position: 1, practice: false,
    });
    const stillHas = game.store.achievements(holder.id).length === kept;
    const otherGot = game.store.achievements(other.id).length > 0;
    log(stillHas && otherGot, 'the old holder keeps theirs and the new one is paid',
      `${holder.name} still has ${kept}, ${other.name} now has `
      + `${game.store.achievements(other.id).length}`);
  }

  log(errors.length === 0, 'no uncaught errors', errors.join(' | ') || 'clean');

  const failed = lines.filter((l) => l.includes('>FAIL<')).length;
  lines.push(`\n<b>${lines.length - failed}/${lines.length} passed</b>`);
  report.innerHTML = lines.join('\n');
  document.title = failed ? `FAILED ${failed}` : 'ALL PASSED';
  window.__flowDone = true;
})();
