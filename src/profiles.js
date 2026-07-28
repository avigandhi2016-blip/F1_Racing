/**
 * Player profiles.
 *
 * One profile per person who plays. Each remembers their settings, their best lap on
 * every circuit, and a career record. Two people racing split-screen each pick their
 * own, so their records stay separate.
 *
 * Everything is kept in the browser's own storage on this computer. There are no
 * passwords, nothing is sent anywhere, and no internet connection is involved - a
 * "profile" here is just a name to keep somebody's times under.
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
  };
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
      return { version: FORMAT_VERSION, profiles: [], lastUsed: [null, null] };
    }
    for (const p of parsed.profiles) {
      p.settings = p.settings || { steering: null, driverId: null, laps: null };
      p.bestLaps = p.bestLaps || {};
      p.career = {
        races: 0, wins: 0, podiums: 0, fastestLaps: 0, bestFinish: null,
        practiceLaps: 0, seasons: 0, titles: 0, ...(p.career || {}),
      };
    }
    parsed.lastUsed = Array.isArray(parsed.lastUsed) ? parsed.lastUsed : [null, null];
    return parsed;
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

  remove(id) {
    const before = this.data.profiles.length;
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id);
    this.data.lastUsed = this.data.lastUsed.map((v) => (v === id ? null : v));
    if (this.data.profiles.length !== before) this.save();
    return this.data.profiles.length !== before;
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
  rememberSettings(id, { steering, driverId, laps }) {
    const p = this.get(id);
    if (!p) return;
    if (steering !== undefined && steering !== null) p.settings.steering = steering;
    if (driverId !== undefined && driverId !== null) p.settings.driverId = driverId;
    if (laps !== undefined && laps !== null) p.settings.laps = laps;
    this.save();
  }

  bestLap(id, trackId) {
    const p = this.get(id);
    return p ? (p.bestLaps[trackId] ?? null) : null;
  }

  /**
   * Files the outcome of a race.
   *
   * @param result { trackId, bestLap, position, fieldSize, tookFastestLap, practice }
   * @returns what changed, so the results screen can celebrate it
   */
  recordRace(id, result) {
    const p = this.get(id);
    if (!p) return { personalBest: false };

    const { trackId, bestLap, position, tookFastestLap, practice } = result;

    let personalBest = false;
    let previousBest = p.bestLaps[trackId] ?? null;
    if (typeof bestLap === 'number' && isFinite(bestLap) && bestLap > 0) {
      if (previousBest === null || bestLap < previousBest) {
        p.bestLaps[trackId] = bestLap;
        personalBest = true;
      }
    }

    if (practice) {
      p.career.practiceLaps++;
    } else {
      p.career.races++;
      if (position === 1) p.career.wins++;
      if (position <= 3) p.career.podiums++;
      if (tookFastestLap) p.career.fastestLaps++;
      if (p.career.bestFinish === null || position < p.career.bestFinish) {
        p.career.bestFinish = position;
      }
    }

    this.save();
    return { personalBest, previousBest, bestLap };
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

  /** Adds a championship win to somebody's record. */
  recordChampionship(id, { teamName: team, driverName: driver, teamChampion }) {
    const p = this.get(id);
    if (!p) return;
    p.career.seasons = (p.career.seasons || 0) + 1;
    if (teamChampion) p.career.titles = (p.career.titles || 0) + 1;
    p.career.lastTitle = teamChampion ? { team, driver, at: Date.now() } : p.career.lastTitle;
    this.save();
  }
}

/** Ordinal suffix for a finishing position: 1st, 2nd, 3rd, 4th. */
export function ordinal(n) {
  if (n === null || n === undefined) return '-';
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}
