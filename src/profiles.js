/**
 * Player profiles.
 *
 * One profile per person who plays. Each remembers their settings, their best lap on
 * every circuit, and a career record. Two people racing split-screen each pick their
 * own, so their records stay separate.
 *
 * Everything is kept in the browser's own storage on this computer. Nothing is sent
 * anywhere and no internet connection is involved - a "profile" here is just a name
 * to keep somebody's times under.
 *
 * There is one password, and it belongs to the computer rather than to any one
 * person. It is never needed to play: it is asked for only when somebody wants to
 * rename an account, change the password, or delete an account and the records that
 * go with it. See `scramble` for exactly how much protection that is.
 *
 * Deliberately free of any DOM or three.js: storage is passed in, so the whole thing
 * can be exercised from node.
 */

const STORAGE_KEY = 'apex-grand-prix.profiles';
const FORMAT_VERSION = 1;

/**
 * Falls back to an in-memory store when the browser has storage disabled - private
 * browsing, or a locked-down setting. The game still plays; it just cannot remember
 * anyone afterwards, and says so rather than losing records silently.
 */
function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      // A read AND a write, because some browsers allow the read then throw on save.
      const probe = `${STORAGE_KEY}.probe`;
      localStorage.setItem(probe, '1');
      const ok = localStorage.getItem(probe) === '1';
      localStorage.removeItem(probe);
      // Note: never assign a property onto localStorage to flag it - that writes a
      // real storage key. The memory fallback carries the flag instead.
      if (ok) return localStorage;
    }
  } catch { /* fall through to memory */ }
  const memory = new Map();
  return {
    __apexMemoryOnly: true,
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: (k) => memory.delete(k),
  };
}

export const MAX_NAME = 14;

/** Short enough for a child to remember, long enough not to be typed by accident. */
export const PASSWORD_MIN = 4;
export const PASSWORD_MAX = 32;

/* ---------------------------- the password -------------------------- */

/**
 * Scrambles a password so that what gets written to storage is not the password.
 *
 * Be clear about what this is: a lock on a bedroom door, not a bank vault. Every
 * record lives in this browser, and anybody who knows their way around a computer
 * could clear the storage and start from nothing. What it does do is stop the
 * password being read straight out of the saved data by somebody having a poke
 * around, and stop it being guessed quickly - the work is repeated thousands of
 * times, so trying a whole dictionary takes real effort rather than an instant.
 *
 * Written by hand and kept synchronous on purpose. The browser's own crypto is
 * asynchronous and missing outside a secure page, and this file is meant to run
 * unchanged in node so the rules below can be tested without a browser at all.
 */
const SCRAMBLE_ROUNDS = 3000;

function scramble(text, salt) {
  const input = `${salt}:${text}`;
  let h1 = 0x811c9dc5;
  let h2 = 0xc2b2ae35;
  for (let round = 0; round < SCRAMBLE_ROUNDS; round++) {
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i) + round;
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (h1 >>> 13), 0x85ebca6b) >>> 0;
      h1 = (h1 + (h2 >>> 7)) >>> 0;
    }
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Said in the same words every time, so it is never mistaken for a different fault. */
const WRONG_PASSWORD = 'That password is not right.';
const NEEDS_PASSWORD = 'Set a password for this computer first.';

function makeSalt() {
  return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

/** Trims a typed password and says why it is no good, if it is no good. */
function checkNewPassword(raw) {
  const password = String(raw ?? '');
  if (password.trim().length < PASSWORD_MIN) {
    return { ok: false, error: `Please choose a password of at least ${PASSWORD_MIN} characters.` };
  }
  if (password.length > PASSWORD_MAX) {
    return { ok: false, error: `That is too long - ${PASSWORD_MAX} characters at most.` };
  }
  return { ok: true, password };
}

/** What a custom driver costs, and what a title is worth. */
export const PRIZE_COST = 100;
export const TITLE_POINTS = 25;

/**
 * What a podium is worth, by how long the race was.
 *
 * A longer race is worth more, because a longer race asks more of you: more laps to
 * keep it on the road for, a pit stop to come back from, and more chances to throw it
 * away. Three laps and ten laps both ending in a trophy should not bank the same
 * points, or there is never a reason to run anything but the shortest race.
 *
 * Keyed by the lap count, which is what every race is identified by elsewhere - see
 * RACE_LENGTHS in race/raceState.js. Practice has no entry and pays nothing: there is
 * nobody to finish ahead of.
 */
export const PODIUM_POINTS_BY_LAPS = {
  3: 5,
  5: 7,
  7: 10,
  10: 20,
};

/** What the shortest race pays, used for any length not in the table. */
export const PODIUM_POINTS = PODIUM_POINTS_BY_LAPS[3];

/**
 * What a podium in a race of this length is worth.
 *
 * An unknown length falls back to the smallest award rather than to nothing, so a
 * race length added later still pays something until somebody prices it properly.
 */
export function podiumPointsFor(laps) {
  const points = PODIUM_POINTS_BY_LAPS[laps];
  return typeof points === 'number' ? points : PODIUM_POINTS;
}

/** Trims a typed name down to something sensible, or null if it is unusable. */
export function cleanName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  return name.length ? name : null;
}

function emptyProfile(name) {
  return {
    id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name,
    created: Date.now(),
    settings: { steering: null, driverId: null, laps: null },
    // Best lap per circuit id, in seconds.
    bestLaps: {},
    career: {
      races: 0, wins: 0, podiums: 0, fastestLaps: 0,
      bestFinish: null, practiceLaps: 0,
      seasons: 0, titles: 0,
    },
    // Prize points, earned by finishing on the podium and by winning championships.
    // Nothing to do with championship points - these are yours, and they carry on
    // building across every race and every session until you spend them.
    prize: { points: 0, earned: 0, spent: 0, driversMade: 0 },
    // The one custom driver a prize buys, or null. See ProfileStore.makeCustomDriver.
    customDriver: null,
    /* Track records this person has taken, oldest first. Never removed, not even when
     * somebody takes the record back off them - see ProfileStore.recordRace. */
    achievements: [],
  };
}

/**
 * Every account, best first, for the rankings screen.
 *
 * Ranked on what they have won, most important first: championship titles, then
 * race wins, podiums, fastest laps, track records, and finally races started - so two
 * people level on everything else are split by who has raced more. Accounts still
 * level on all of it share a place.
 *
 * @returns [{ rank, profile, titles, wins, podiums, fastestLaps, records, races, bestFinish }]
 */
export function rankProfiles(profiles) {
  const rows = profiles.map((profile) => {
    const c = profile.career || {};
    return {
      profile,
      titles: c.titles || 0,
      wins: c.wins || 0,
      podiums: c.podiums || 0,
      fastestLaps: c.fastestLaps || 0,
      records: profile.achievements?.length || 0,
      races: c.races || 0,
      bestFinish: c.bestFinish ?? null,
    };
  });
  const keys = ['titles', 'wins', 'podiums', 'fastestLaps', 'records', 'races'];
  const compare = (a, b) => {
    for (const k of keys) if (a[k] !== b[k]) return b[k] - a[k];
    return 0;
  };
  rows.sort((a, b) => compare(a, b) || a.profile.name.localeCompare(b.profile.name));
  rows.forEach((row, i) => {
    row.rank = i > 0 && compare(row, rows[i - 1]) === 0 ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

export class ProfileStore {
  constructor(storage = defaultStorage()) {
    this.storage = storage;
    // False when the browser will not keep anything after the window closes.
    this.persistent = !storage.__apexMemoryOnly;
    this.data = this.read();
  }

  read() {
    let parsed = null;
    try {
      parsed = JSON.parse(this.storage.getItem(STORAGE_KEY) || 'null');
    } catch { parsed = null; }

    // Anything unreadable or from a future version starts fresh rather than throwing:
    // a corrupt save must never stop the game from loading.
    if (!parsed || parsed.version !== FORMAT_VERSION || !Array.isArray(parsed.profiles)) {
      return { version: FORMAT_VERSION, profiles: [], lastUsed: [null, null], records: {} };
    }
    for (const p of parsed.profiles) {
      p.settings = p.settings || { steering: null, driverId: null, laps: null };
      p.bestLaps = p.bestLaps || {};
      p.career = {
        races: 0, wins: 0, podiums: 0, fastestLaps: 0, bestFinish: null,
        practiceLaps: 0, seasons: 0, titles: 0, ...(p.career || {}),
      };
      p.prize = { points: 0, earned: 0, spent: 0, driversMade: 0, ...(p.prize || {}) };
      if (p.customDriver === undefined) p.customDriver = null;
      p.achievements = Array.isArray(p.achievements) ? p.achievements : [];
      // My Driver Card (driverCard.js): the account's own card, or null until made.
      if (p.driverCard === undefined) p.driverCard = null;
    }
    parsed.lastUsed = Array.isArray(parsed.lastUsed) ? parsed.lastUsed : [null, null];
    // The standing track records, shared by everybody who plays on this computer.
    parsed.records = (parsed.records && typeof parsed.records === 'object')
      ? parsed.records : {};
    this.backfillAchievements(parsed);
    return parsed;
  }

  /**
   * Gives people credit for records they already held before any of this existed.
   *
   * Best laps have been saved per person since the beginning; track records and the
   * achievements that go with them are new. Without this, somebody who has held the
   * fastest lap at a circuit for months opens the game after the update and is told
   * they have never taken a record - which is both wrong and the sort of thing that
   * makes an achievement worthless.
   *
   * So on the first load after the update, the fastest saved lap at each circuit is
   * treated as the standing record and its owner is credited with it.
   *
   * What it deliberately does NOT do is invent history. Only the CURRENT holder is
   * credited, because that is the only thing the saved data actually proves. Best laps
   * were never timestamped, so there is no way to know who led a circuit before being
   * beaten, and awarding those on a guess would be making achievements up. Anyone who
   * held a record and lost it before today gets nothing, and that is the honest
   * answer rather than a flattering one.
   *
   * Runs once. A circuit that already has a record entry is left alone, so this never
   * fires twice for the same one and never duplicates an achievement.
   */
  backfillAchievements(data) {
    // Which circuits are already accounted for, and which have saved laps at all.
    const fastest = new Map();
    for (const p of data.profiles) {
      for (const [trackId, lap] of Object.entries(p.bestLaps || {})) {
        if (data.records[trackId]) continue;             // already has a record holder
        if (typeof lap !== 'number' || !isFinite(lap) || lap <= 0) continue;
        const best = fastest.get(trackId);
        if (!best || lap < best.lap) fastest.set(trackId, { profile: p, lap });
      }
    }

    for (const [trackId, { profile, lap }] of fastest) {
      profile.achievements.push({
        id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        kind: 'trackRecord',
        trackId,
        time: lap,
        // Best laps were never dated, so the closest honest answer is when this
        // account was made. The flag below stops anything claiming more than that.
        at: profile.created || Date.now(),
        previous: null,
        // Worked out from a saved best lap rather than watched happening.
        backfilled: true,
      });
      data.records[trackId] = {
        time: lap,
        profileId: profile.id,
        name: profile.name,
        at: profile.created || Date.now(),
      };
    }

    // Written straight back, so the reconstruction is done once and then simply read.
    if (fastest.size) {
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch { /* storage is blocked; the game still plays, it just re-runs this */ }
    }
  }

  save() {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      return false;   // storage full or blocked - the race can still be played
    }
  }

  list() { return this.data.profiles; }
  get(id) { return this.data.profiles.find((p) => p.id === id) || null; }

  /** @returns the new profile, or null if the name was empty. */
  create(rawName) {
    const name = cleanName(rawName);
    if (!name) return null;
    const profile = emptyProfile(this.uniqueName(name));
    this.data.profiles.push(profile);
    this.save();
    return profile;
  }

  /** Two people called "Sam" would be impossible to tell apart on the screen. */
  uniqueName(name) {
    const taken = new Set(this.data.profiles.map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; n < 99; n++) {
      const candidate = `${name} ${n}`.slice(0, MAX_NAME + 3);
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return name;
  }

  /**
   * Takes a profile off the list, no questions asked.
   *
   * The way in from the game is `deleteProfile`, which asks for the password first.
   * This one exists underneath it so the test harnesses can wipe the slate clean.
   */
  remove(id) {
    const before = this.data.profiles.length;
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id);
    this.data.lastUsed = this.data.lastUsed.map((v) => (v === id ? null : v));
    if (this.data.profiles.length !== before) this.save();
    return this.data.profiles.length !== before;
  }

  /* ------------------------- account management ------------------------- */

  /** Has anybody set this computer's password yet? */
  hasPassword() { return !!this.data.security?.hash; }

  /**
   * Sets the password for the first time.
   *
   * Refuses if there already is one - changing it goes through `changePassword`,
   * which asks for the current one, so nobody can walk up to an unattended game and
   * quietly lock everyone else out of their own records.
   */
  setPassword(raw) {
    if (this.hasPassword()) {
      return { ok: false, error: 'This computer already has a password.' };
    }
    const checked = checkNewPassword(raw);
    if (!checked.ok) return checked;

    const salt = makeSalt();
    this.data.security = { salt, hash: scramble(checked.password, salt), created: Date.now() };
    if (!this.save()) {
      // Storage is blocked, so the password would be forgotten the moment the window
      // closes. Better to say so than to let somebody rely on a lock that is not there.
      delete this.data.security;
      return { ok: false, error: 'This browser will not let the game save anything, so a password cannot be kept.' };
    }
    return { ok: true };
  }

  /** @returns true only if a password has been set AND this is it. */
  checkPassword(raw) {
    const security = this.data.security;
    if (!security?.hash || !security.salt) return false;
    return scramble(String(raw ?? ''), security.salt) === security.hash;
  }

  changePassword(current, next) {
    if (!this.hasPassword()) return this.setPassword(next);
    if (!this.checkPassword(current)) return { ok: false, error: WRONG_PASSWORD };

    const checked = checkNewPassword(next);
    if (!checked.ok) return checked;
    if (this.checkPassword(checked.password)) {
      return { ok: false, error: 'That is already the password. Please choose a different one.' };
    }

    const salt = makeSalt();
    this.data.security = { salt, hash: scramble(checked.password, salt), created: Date.now() };
    this.save();
    return { ok: true };
  }

  /**
   * Renames somebody, keeping every record they have built up.
   *
   * The password is needed because a name is how a person finds their own times: a
   * renamed account is, to the person it belonged to, a lost one.
   */
  renameProfile(id, rawName, password) {
    const profile = this.get(id);
    if (!profile) return { ok: false, error: 'That account is no longer here.' };
    if (!this.hasPassword()) return { ok: false, error: NEEDS_PASSWORD };
    if (!this.checkPassword(password)) return { ok: false, error: WRONG_PASSWORD };

    const name = cleanName(rawName);
    if (!name) return { ok: false, error: 'Please type a name.' };
    if (name.toLowerCase() === profile.name.toLowerCase()) {
      // Only the capitals changed, which is a rename worth allowing but not one that
      // can clash with anybody.
      profile.name = name;
      this.renameInRecords(id, name);
      this.save();
      return { ok: true, name };
    }
    const clash = this.data.profiles.some(
      (p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase());
    if (clash) {
      return { ok: false, error: 'Somebody on this computer is already called that.' };
    }

    profile.name = name;
    this.renameInRecords(id, name);
    this.save();
    return { ok: true, name };
  }

  /**
   * Deletes an account and everything under it - best laps, career record and any
   * prize points saved up. There is no way back, which is exactly why it asks.
   */
  deleteProfile(id, password) {
    const profile = this.get(id);
    if (!profile) return { ok: false, error: 'That account is no longer here.' };
    if (!this.hasPassword()) return { ok: false, error: NEEDS_PASSWORD };
    if (!this.checkPassword(password)) return { ok: false, error: WRONG_PASSWORD };

    this.remove(id);
    return { ok: true, name: profile.name };
  }

  /** Who was playing as player 1 / player 2 last time. */
  lastUsed(playerIndex) {
    const id = this.data.lastUsed[playerIndex];
    return id ? this.get(id) : null;
  }

  setLastUsed(playerIndex, id) {
    this.data.lastUsed[playerIndex] = id;
    this.save();
  }

  /** Remembers the choices this person made, so next time is already set up. */
  rememberSettings(id, { steering, driverId, laps, penalties, eventTime }) {
    const p = this.get(id);
    if (!p) return;
    if (steering !== undefined && steering !== null) p.settings.steering = steering;
    if (driverId !== undefined && driverId !== null) p.settings.driverId = driverId;
    if (laps !== undefined && laps !== null) p.settings.laps = laps;
    // Which race penalties this person races with (see race/penalties.js).
    if (penalties && typeof penalties === 'object') p.settings.penalties = { ...penalties };
    if (eventTime) p.settings.eventTime = eventTime;
    this.save();
  }

  bestLap(id, trackId) {
    const p = this.get(id);
    return p ? (p.bestLaps[trackId] ?? null) : null;
  }

  /**
   * Files the outcome of a race.
   *
   * @param result { trackId, laps, bestLap, position, fieldSize, tookFastestLap,
   *                 practice }
   *                `laps` is how long the race was, which is what a podium in it is
   *                worth - see PODIUM_POINTS_BY_LAPS.
   * @returns what changed, so the results screen can celebrate it
   */
  recordRace(id, result) {
    const p = this.get(id);
    if (!p) return { personalBest: false };

    const { trackId, laps, bestLap, position, tookFastestLap, practice } = result;

    let personalBest = false;
    let previousBest = p.bestLaps[trackId] ?? null;
    if (typeof bestLap === 'number' && isFinite(bestLap) && bestLap > 0) {
      if (previousBest === null || bestLap < previousBest) {
        p.bestLaps[trackId] = bestLap;
        personalBest = true;
      }
    }

    /* A track record is the fastest lap anybody on this computer has ever done here,
     * so beating it is beating everyone, not just yourself. Practice counts: it is
     * still a lap of this circuit, and shutting a practice lap out would mean the
     * fastest time on the computer was not the record. */
    const achievement = this.claimTrackRecord(p, trackId, bestLap);

    let prizeGained = 0;
    if (practice) {
      p.career.practiceLaps++;
    } else {
      p.career.races++;
      if (position === 1) p.career.wins++;
      if (position <= 3) {
        p.career.podiums++;
        // Every podium is worth points towards a custom driver, and a longer race is
        // worth more of them.
        const won = podiumPointsFor(laps);
        p.prize.points += won;
        p.prize.earned += won;
        prizeGained = won;
      }
      if (tookFastestLap) p.career.fastestLaps++;
      if (p.career.bestFinish === null || position < p.career.bestFinish) {
        p.career.bestFinish = position;
      }
    }

    this.save();
    return {
      personalBest, previousBest, bestLap,
      podium: !practice && position <= 3,
      prizeGained,
      prizePoints: p.prize.points,
      // The track record, if this lap took it. null the rest of the time.
      achievement,
    };
  }

  /* --------------------------- track records ---------------------------- */

  /**
   * The fastest lap anybody on this computer has done at a circuit, or null.
   *
   * One record per circuit, shared by every account - which is what makes it worth
   * having. Beating your own best is a personal best; beating THIS is a record.
   */
  trackRecord(trackId) {
    return this.data.records?.[trackId] || null;
  }

  /** Every record this person has ever taken, oldest first. */
  achievements(id) {
    return this.get(id)?.achievements || [];
  }

  /**
   * Takes the track record, if this lap is quick enough, and writes the achievement.
   *
   * The rule that matters: an achievement is a record of something that HAPPENED, so
   * it is never taken away. Somebody who takes the record off you later gets their
   * own; yours stays exactly as it was, with the time you did and the date you did
   * it, because you really did hold the record that day. That applies when the person
   * beating you is you - a second record at the same circuit is a second achievement,
   * not an edit of the first.
   *
   * @returns the achievement earned, or null if the lap was not quick enough
   */
  claimTrackRecord(profile, trackId, lap) {
    if (!trackId) return null;
    if (typeof lap !== 'number' || !isFinite(lap) || lap <= 0) return null;

    const standing = this.trackRecord(trackId);
    if (standing && lap >= standing.time) return null;

    const achievement = {
      id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      kind: 'trackRecord',
      trackId,
      time: lap,
      at: Date.now(),
      // Who held it before, so the achievement can say what was beaten and by how
      // much. null the first time anybody laps this circuit.
      previous: standing
        ? { name: standing.name, time: standing.time, own: standing.profileId === profile.id }
        : null,
    };

    profile.achievements.push(achievement);
    this.data.records[trackId] = {
      time: lap,
      profileId: profile.id,
      name: profile.name,
      at: achievement.at,
    };
    return achievement;
  }

  /**
   * Keeps the standing records pointing at the right name after a rename.
   *
   * The achievements themselves are untouched: they record what happened, and the
   * name on them at the time is part of that.
   */
  renameInRecords(id, name) {
    for (const record of Object.values(this.data.records || {})) {
      if (record.profileId === id) record.name = name;
    }
  }

  /* --------------------------- prize points ----------------------------- */

  /**
   * Adds prize points and returns the new total.
   *
   * Kept separate from the championship's points on purpose: championship points
   * belong to the 14 cars and reset every season, while these belong to the person
   * holding the keyboard and build up for as long as they keep playing.
   */
  addPrizePoints(id, amount, reason = '') {
    const p = this.get(id);
    if (!p || !amount) return null;
    p.prize.points += amount;
    p.prize.earned += amount;
    this.save();
    return { points: p.prize.points, gained: amount, reason };
  }

  prizePoints(id) { return this.get(id)?.prize.points ?? 0; }

  /** Enough points for a custom driver, and no unused one already sitting there. */
  canMakeCustomDriver(id) {
    const p = this.get(id);
    return !!p && p.prize.points >= PRIZE_COST && !p.customDriver;
  }

  /**
   * Spends 100 points on a custom driver.
   *
   * It lasts for ONE outing: the next single race, or a whole championship if that is
   * what gets started next. `retireCustomDriver` takes it away again afterwards, and
   * the points must be earned all over again.
   *
   * @returns the driver, or null if it could not be made
   */
  makeCustomDriver(id, { name, teamId }) {
    const p = this.get(id);
    if (!p || p.customDriver || p.prize.points < PRIZE_COST) return null;
    const clean = cleanName(name);
    if (!clean || !teamId) return null;

    p.prize.points -= PRIZE_COST;
    p.prize.spent += PRIZE_COST;
    p.prize.driversMade++;
    p.customDriver = {
      id: `custom-${p.id}-${p.prize.driversMade}`,
      name: clean,
      teamId,
      created: Date.now(),
      // null until it is taken out: then 'single' or 'championship'.
      usedFor: null,
      // Which season it belongs to, so resuming that season still offers it.
      seasonId: null,
    };
    this.save();
    return p.customDriver;
  }

  customDriver(id) { return this.get(id)?.customDriver || null; }

  /** Notes that the driver has been taken out, and what for. */
  useCustomDriver(id, usedFor, seasonId = null) {
    const p = this.get(id);
    if (!p?.customDriver) return;
    p.customDriver.usedFor = usedFor;
    p.customDriver.seasonId = seasonId;
    this.save();
  }

  /** Takes the driver away once its one outing is over. */
  retireCustomDriver(id) {
    const p = this.get(id);
    if (!p?.customDriver) return false;
    p.customDriver = null;
    this.save();
    return true;
  }

  /* ------------------------- season in progress ------------------------- */

  /**
   * The half-finished championship, if there is one. Kept alongside the profiles
   * rather than inside one of them, because a season belongs to the whole grid -
   * both players share it, and the AI cars score points too.
   */
  championship() { return this.data.championship || null; }

  saveChampionship(json) {
    this.data.championship = json;
    this.save();
  }

  clearChampionship() {
    delete this.data.championship;
    this.save();
  }

  /** The Championship-mode season (full race weekends), kept apart from the above. */
  weekendChampionship() { return this.data.weekendChampionship || null; }

  saveWeekendChampionship(json) {
    this.data.weekendChampionship = json;
    this.save();
  }

  clearWeekendChampionship() {
    delete this.data.weekendChampionship;
    this.save();
  }

  /** Adds a championship win to somebody's record, and pays out for a title. */
  /* ---------------------------- driver card ---------------------------- */

  /** This account's driver card, or null if they have not made one. */
  driverCard(id) { return this.get(id)?.driverCard || null; }

  /**
   * Saves the card's choices - team, number, country, picture. Only the card: the
   * career record it shows is the account's own and is never touched here.
   */
  saveDriverCard(id, card) {
    const p = this.get(id);
    if (!p) return null;
    const before = p.driverCard;
    p.driverCard = { ...(p.driverCard || {}), ...card, updated: Date.now() };
    // Storage full (a big photo): put the card back as it was rather than lose it -
    // and everything else saved with it - when the page is closed.
    if (!this.save()) {
      p.driverCard = before;
      return null;
    }
    return p.driverCard;
  }

  recordChampionship(id, { teamName: team, driverName: driver, teamChampion }) {
    const p = this.get(id);
    if (!p) return { prizeGained: 0 };
    p.career.seasons = (p.career.seasons || 0) + 1;
    let prizeGained = 0;
    if (teamChampion) {
      p.career.titles = (p.career.titles || 0) + 1;
      p.career.lastTitle = { team, driver, at: Date.now() };
      p.prize.points += TITLE_POINTS;
      p.prize.earned += TITLE_POINTS;
      prizeGained = TITLE_POINTS;
    }
    this.save();
    return { prizeGained, prizePoints: p.prize.points };
  }
}

/** Ordinal suffix for a finishing position: 1st, 2nd, 3rd, 4th. */
export function ordinal(n) {
  if (n === null || n === undefined) return '-';
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}
