/**
 * My Driver Card: each account's own F1 driver card.
 *
 *   - the RATING (0-100), worked out from the account's real career record - never
 *     stored, always recalculated, so it is up to date after every race and season
 *   - the racing NUMBER rules (no two accounts' cards share a number - accounts race
 *     in the same championships; real drivers' numbers are free to take)
 *   - the COUNTRY list and its flags, drawn in code
 *   - drawing the driver PORTRAIT (generated avatar, or the player's own photo framed
 *     into a team race suit) and the CARD itself
 *
 * The card's choices live on the account (profile.driverCard); the statistics are the
 * account's career, which the race and championship code already keep. Changing the
 * card never touches the statistics.
 */
import { TEAMS, teamName } from './data/teams.js';
import { teamBadgeCanvas } from './render/carModel.js';

/* ------------------------------ rating ------------------------------ */

/**
 * How much each part of a career counts towards the overall rating, out of 100.
 * Racing a lot counts most; then winning, podiums, awards, and championship titles.
 */
export const RATING_WEIGHTS = { races: 38, wins: 22, podiums: 20, championships: 5, awards: 15 };

/**
 * Win and podium percentages are counted as if every driver had already started
 * PRIOR_RACES races without a result. Without it, one race and one win would be a
 * 100% win rate on day one; with it, a rate has to be kept up over a career.
 */
const PRIOR_RACES = 5;
/** The rates (after the prior) that earn a category's full weight. */
const WIN_RATE_FULL = 0.5;
const PODIUM_RATE_FULL = 0.8;
/** Races completed for the full races share. */
export const RACES_FULL = 50;
/** Championship titles for the full championships share. */
export const TITLES_FULL = 3;
/** Award points (track records and fastest laps) for the full awards share. */
export const AWARD_POINTS = { trackRecord: 1.5, fastestLap: 0.5 };
const AWARD_POINTS_FULL = 20;

/** The real statistics the card shows, straight from the account. */
export function cardStats(profile) {
  const c = profile?.career || {};
  const titles = c.titles || 0;
  const records = profile?.achievements?.length || 0;
  const fastestLaps = c.fastestLaps || 0;
  return {
    wins: c.wins || 0,
    podiums: c.podiums || 0,
    races: c.races || 0,
    seasons: c.seasons || 0,
    titles,
    records,
    fastestLaps,
    // Awards: track records and fastest-lap awards. Titles are counted on their own.
    awards: records + fastestLaps,
  };
}

/**
 * The overall rating and how it was made up.
 * @returns { rating, parts: { races, wins, podiums, championships, awards } } - in points
 */
export function driverRating(profile) {
  const s = cardStats(profile);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const winRate = s.wins / (s.races + PRIOR_RACES);
  const podiumRate = s.podiums / (s.races + PRIOR_RACES);
  const awardPoints = s.records * AWARD_POINTS.trackRecord + s.fastestLaps * AWARD_POINTS.fastestLap;
  const parts = {
    races: RATING_WEIGHTS.races * clamp01(s.races / RACES_FULL),
    wins: RATING_WEIGHTS.wins * clamp01(winRate / WIN_RATE_FULL),
    podiums: RATING_WEIGHTS.podiums * clamp01(podiumRate / PODIUM_RATE_FULL),
    championships: RATING_WEIGHTS.championships * clamp01(s.titles / TITLES_FULL),
    awards: RATING_WEIGHTS.awards * clamp01(awardPoints / AWARD_POINTS_FULL),
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { rating: Math.max(0, Math.min(100, Math.round(total))), parts };
}

/** The card's finish, by rating - as a card game would grade it. */
export function cardTier(rating) {
  if (rating >= 90) return { id: 'icon', name: 'Icon', color: '#c7a2ff', light: '#efe4ff' };
  if (rating >= 75) return { id: 'gold', name: 'Gold', color: '#e8c35a', light: '#fff1c2' };
  if (rating >= 50) return { id: 'silver', name: 'Silver', color: '#cfd6df', light: '#f4f7fa' };
  return { id: 'bronze', name: 'Bronze', color: '#c58a54', light: '#f3d6bb' };
}

/* ------------------------------ numbers ----------------------------- */

export const NUMBER_MIN = 1;
export const NUMBER_MAX = 99;

/**
 * Numbers this account may not have: those on other accounts' cards, since accounts
 * race in the same championships. A real driver's number is fine to share - a player
 * can run 44 or 1 if they like.
 * @returns Map number -> the account that has it
 */
export function takenNumbers(store, exceptProfileId = null) {
  const taken = new Map();
  for (const p of store.list()) {
    if (p.id === exceptProfileId) continue;
    const n = p.driverCard?.number;
    if (Number.isInteger(n)) taken.set(n, p.name);
  }
  return taken;
}

export function firstFreeNumber(store, exceptProfileId = null) {
  const taken = takenNumbers(store, exceptProfileId);
  for (let n = NUMBER_MIN; n <= NUMBER_MAX; n++) if (!taken.has(n)) return n;
  return null;
}

/* ----------------------------- countries ---------------------------- */

/**
 * Countries and how to draw their flags. Kinds:
 *   v / h       vertical / horizontal stripes (weights optional)
 *   nordic      a cross set towards the hoist
 *   special     drawn by name in drawFlag
 */
export const COUNTRIES = [
  { code: 'GB', name: 'Great Britain', kind: 'special' },
  { code: 'US', name: 'United States', kind: 'special' },
  { code: 'FR', name: 'France', kind: 'v', colors: ['#0055a4', '#ffffff', '#ef4135'] },
  { code: 'IT', name: 'Italy', kind: 'v', colors: ['#009246', '#ffffff', '#ce2b37'] },
  { code: 'DE', name: 'Germany', kind: 'h', colors: ['#000000', '#dd0000', '#ffce00'] },
  { code: 'ES', name: 'Spain', kind: 'h', colors: ['#aa151b', '#f1bf00', '#aa151b'], weights: [1, 2, 1] },
  { code: 'NL', name: 'Netherlands', kind: 'h', colors: ['#ae1c28', '#ffffff', '#21468b'] },
  { code: 'BE', name: 'Belgium', kind: 'v', colors: ['#000000', '#fdda24', '#ef3340'] },
  { code: 'AT', name: 'Austria', kind: 'h', colors: ['#ed2939', '#ffffff', '#ed2939'] },
  { code: 'MC', name: 'Monaco', kind: 'h', colors: ['#ce1126', '#ffffff'] },
  { code: 'IE', name: 'Ireland', kind: 'v', colors: ['#169b62', '#ffffff', '#ff883e'] },
  { code: 'PL', name: 'Poland', kind: 'h', colors: ['#ffffff', '#dc143c'] },
  { code: 'HU', name: 'Hungary', kind: 'h', colors: ['#cd2a3e', '#ffffff', '#436f4d'] },
  { code: 'UA', name: 'Ukraine', kind: 'h', colors: ['#0057b7', '#ffd700'] },
  { code: 'DK', name: 'Denmark', kind: 'nordic', colors: ['#c8102e', '#ffffff'] },
  { code: 'SE', name: 'Sweden', kind: 'nordic', colors: ['#006aa7', '#fecc00'] },
  { code: 'FI', name: 'Finland', kind: 'nordic', colors: ['#ffffff', '#002f6c'] },
  { code: 'NO', name: 'Norway', kind: 'nordic', colors: ['#ba0c2f', '#ffffff', '#00205b'] },
  { code: 'JP', name: 'Japan', kind: 'special' },
  { code: 'CN', name: 'China', kind: 'special' },
  { code: 'IN', name: 'India', kind: 'special' },
  { code: 'TH', name: 'Thailand', kind: 'h', colors: ['#a51931', '#f4f5f8', '#2d2a4a', '#f4f5f8', '#a51931'], weights: [1, 1, 2, 1, 1] },
  { code: 'ID', name: 'Indonesia', kind: 'h', colors: ['#ce1126', '#ffffff'] },
  { code: 'AU', name: 'Australia', kind: 'special' },
  { code: 'NZ', name: 'New Zealand', kind: 'special' },
  { code: 'CA', name: 'Canada', kind: 'special' },
  { code: 'MX', name: 'Mexico', kind: 'v', colors: ['#006847', '#ffffff', '#ce1126'] },
  { code: 'BR', name: 'Brazil', kind: 'special' },
  { code: 'AR', name: 'Argentina', kind: 'special' },
  { code: 'CO', name: 'Colombia', kind: 'h', colors: ['#fcd116', '#003893', '#ce1126'], weights: [2, 1, 1] },
  { code: 'NG', name: 'Nigeria', kind: 'v', colors: ['#008751', '#ffffff', '#008751'] },
  { code: 'ZA', name: 'South Africa', kind: 'special' },
];

export function findCountry(code) {
  return COUNTRIES.find((c) => c.code === code) || null;
}

function stripes(ctx, x, y, w, h, colors, weights, vertical) {
  const ws = weights || colors.map(() => 1);
  const total = ws.reduce((a, b) => a + b, 0);
  let at = 0;
  colors.forEach((col, i) => {
    ctx.fillStyle = col;
    const size = (ws[i] / total) * (vertical ? w : h);
    if (vertical) ctx.fillRect(x + at, y, size + 0.5, h);
    else ctx.fillRect(x, y + at, w, size + 0.5);
    at += size;
  });
}

function star(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function unionJack(ctx, x, y, w, h) {
  ctx.fillStyle = '#012169';
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const line = (x1, y1, x2, y2, width, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const t = h / 6;
  line(x, y, x + w, y + h, t, '#ffffff');
  line(x + w, y, x, y + h, t, '#ffffff');
  line(x, y, x + w, y + h, t / 3, '#c8102e');
  line(x + w, y, x, y + h, t / 3, '#c8102e');
  line(x + w / 2, y, x + w / 2, y + h, t * 1.7, '#ffffff');
  line(x, y + h / 2, x + w, y + h / 2, t * 1.7, '#ffffff');
  line(x + w / 2, y, x + w / 2, y + h, t, '#c8102e');
  line(x, y + h / 2, x + w, y + h / 2, t, '#c8102e');
  ctx.restore();
}

/** Draws a country's flag into a rectangle. */
export function drawFlag(ctx, code, x, y, w, h) {
  const c = findCountry(code);
  if (!c) return;
  ctx.save();
  if (c.kind === 'v' || c.kind === 'h') {
    stripes(ctx, x, y, w, h, c.colors, c.weights, c.kind === 'v');
  } else if (c.kind === 'nordic') {
    ctx.fillStyle = c.colors[0];
    ctx.fillRect(x, y, w, h);
    const cx = x + w * 0.36;
    const t = h * 0.24;
    ctx.fillStyle = c.colors[1];
    ctx.fillRect(cx - t / 2, y, t, h);
    ctx.fillRect(x, y + h / 2 - t / 2, w, t);
    if (c.colors[2]) {
      const t2 = t * 0.5;
      ctx.fillStyle = c.colors[2];
      ctx.fillRect(cx - t2 / 2, y, t2, h);
      ctx.fillRect(x, y + h / 2 - t2 / 2, w, t2);
    }
  } else {
    switch (c.code) {
      case 'GB': unionJack(ctx, x, y, w, h); break;
      case 'US': {
        stripes(ctx, x, y, w, h,
          Array.from({ length: 13 }, (_, i) => (i % 2 ? '#ffffff' : '#b22234')), null, false);
        ctx.fillStyle = '#3c3b6e';
        ctx.fillRect(x, y, w * 0.4, h * 7 / 13);
        ctx.fillStyle = '#ffffff';
        for (let r = 0; r < 4; r++) {
          for (let k = 0; k < 5; k++) {
            ctx.fillRect(x + w * 0.04 + k * w * 0.075, y + h * 0.06 + r * h * 0.12, w * 0.025, w * 0.025);
          }
        }
        break;
      }
      case 'JP':
        ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#bc002d';
        ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, h * 0.3, 0, Math.PI * 2); ctx.fill();
        break;
      case 'CN':
        ctx.fillStyle = '#ee1c25'; ctx.fillRect(x, y, w, h);
        star(ctx, x + w * 0.17, y + h * 0.27, h * 0.17, '#ffff00');
        for (const [sx, sy] of [[0.33, 0.1], [0.4, 0.2], [0.4, 0.35], [0.33, 0.45]]) {
          star(ctx, x + w * sx, y + h * sy, h * 0.06, '#ffff00');
        }
        break;
      case 'IN':
        stripes(ctx, x, y, w, h, ['#ff9933', '#ffffff', '#138808'], null, false);
        ctx.strokeStyle = '#000080'; ctx.lineWidth = Math.max(1, h * 0.04);
        ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, h * 0.13, 0, Math.PI * 2); ctx.stroke();
        break;
      case 'AU':
      case 'NZ':
        ctx.fillStyle = '#012169'; ctx.fillRect(x, y, w, h);
        unionJack(ctx, x, y, w / 2, h / 2);
        for (const [sx, sy] of [[0.75, 0.25], [0.65, 0.5], [0.85, 0.45], [0.75, 0.8]]) {
          star(ctx, x + w * sx, y + h * sy, h * 0.07, c.code === 'NZ' ? '#c8102e' : '#ffffff');
        }
        if (c.code === 'AU') star(ctx, x + w * 0.25, y + h * 0.75, h * 0.1, '#ffffff');
        break;
      case 'CA':
        stripes(ctx, x, y, w, h, ['#d52b1e', '#ffffff', '#d52b1e'], [1, 2, 1], true);
        // The leaf, simplified to a star-like shape that reads as one at this size.
        star(ctx, x + w / 2, y + h / 2, h * 0.3, '#d52b1e');
        break;
      case 'BR':
        ctx.fillStyle = '#009c3b'; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#ffdf00';
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y + h * 0.1); ctx.lineTo(x + w * 0.92, y + h / 2);
        ctx.lineTo(x + w / 2, y + h * 0.9); ctx.lineTo(x + w * 0.08, y + h / 2);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#002776';
        ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, h * 0.22, 0, Math.PI * 2); ctx.fill();
        break;
      case 'AR':
        stripes(ctx, x, y, w, h, ['#74acdf', '#ffffff', '#74acdf'], null, false);
        ctx.fillStyle = '#f6b40e';
        ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, h * 0.1, 0, Math.PI * 2); ctx.fill();
        break;
      case 'ZA':
        stripes(ctx, x, y, w, h, ['#e03c31', '#ffffff', '#007749', '#ffffff', '#001489'], [2, 0.4, 1.2, 0.4, 2], false);
        ctx.fillStyle = '#007749';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w * 0.45, y + h / 2); ctx.lineTo(x, y + h); ctx.fill();
        ctx.fillStyle = '#000000';
        ctx.beginPath(); ctx.moveTo(x, y + h * 0.2); ctx.lineTo(x + w * 0.3, y + h / 2); ctx.lineTo(x, y + h * 0.8); ctx.fill();
        break;
      default: break;
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.restore();
}

/* ------------------------------ looks ------------------------------- */

/** The generated avatar's options, when there is no photo. */
export const SKIN_TONES = ['#f6d3b8', '#e8b48f', '#c98d62', '#a0673f', '#6e4426'];
export const HAIR_COLOURS = ['#1b1410', '#4a2e1a', '#8a5a2b', '#d8b46a', '#b8b8b8'];
export const HAIR_STYLES = ['short', 'swept', 'curly', 'buzz'];
export const DEFAULT_LOOK = { skin: 1, hair: 1, style: 0 };

export function normaliseLook(look) {
  const l = { ...DEFAULT_LOOK, ...(look || {}) };
  l.skin = Math.max(0, Math.min(SKIN_TONES.length - 1, l.skin | 0));
  l.hair = Math.max(0, Math.min(HAIR_COLOURS.length - 1, l.hair | 0));
  l.style = Math.max(0, Math.min(HAIR_STYLES.length - 1, l.style | 0));
  return l;
}

/** A blank card for an account that has not made one yet. */
export function newCard(store, profileId) {
  return {
    teamId: TEAMS[0].id,
    number: firstFreeNumber(store, profileId),
    country: null,
    look: { ...DEFAULT_LOOK },
    // { data: the uploaded photo, exactly as it was; zoom, dx, dy: how it is framed }
    photo: null,
    created: Date.now(),
  };
}

/* ----------------------------- portrait ----------------------------- */

/** Where the picture sits on the card: clear of the rating column and the name. */
export const PORTRAIT_BOX = { x: 96, y: 24, w: 248, h: 300 };

/**
 * The driver's picture.
 *
 * With a photo, it is the photo exactly as it was uploaded: nothing recoloured,
 * filtered or replaced. At zoom 1 the whole picture fits the frame, scaled the same
 * both ways; the player can zoom in and move it. Without one, a generated driver of
 * the chosen look, in the team's race suit.
 *
 * @param photoImg a loaded image for card.photo, or null
 */
export function drawPortrait(ctx, x, y, w, h, team, card, photoImg = null) {
  const look = normaliseLook(card?.look);
  const cx = x + w / 2;
  const headW = w * 0.34, headH = h * 0.42;
  const headY = y + h * 0.08;
  const shoulderY = y + h * 0.66;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  /* --- your own photo, exactly as uploaded --- */
  if (photoImg && card?.photo) {
    const r = photoRect(photoImg, card.photo, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photoImg, r.x, r.y, r.w, r.h);
    ctx.restore();
    return;
  }

  /* --- a generated driver: head and neck --- */
  {
    const skin = SKIN_TONES[look.skin];
    const hair = HAIR_COLOURS[look.hair];
    // Neck.
    ctx.fillStyle = skin;
    ctx.fillRect(cx - headW * 0.22, headY + headH * 0.75, headW * 0.44, headH * 0.4);
    // Ears.
    ctx.beginPath();
    ctx.ellipse(cx - headW * 0.5, headY + headH * 0.5, headW * 0.09, headH * 0.11, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + headW * 0.5, headY + headH * 0.5, headW * 0.09, headH * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();
    // Face.
    ctx.beginPath();
    ctx.ellipse(cx, headY + headH * 0.48, headW * 0.5, headH * 0.47, 0, 0, Math.PI * 2);
    ctx.fill();
    // Hair.
    ctx.fillStyle = hair;
    const style = HAIR_STYLES[look.style];
    ctx.beginPath();
    if (style === 'buzz') {
      ctx.ellipse(cx, headY + headH * 0.3, headW * 0.5, headH * 0.28, 0, Math.PI, Math.PI * 2);
    } else if (style === 'curly') {
      for (let i = 0; i < 7; i++) {
        const a = Math.PI + (i / 6) * Math.PI;
        ctx.moveTo(cx + Math.cos(a) * headW * 0.45, headY + headH * 0.3 + Math.sin(a) * headH * 0.3);
        ctx.arc(cx + Math.cos(a) * headW * 0.45, headY + headH * 0.3 + Math.sin(a) * headH * 0.3,
          headW * 0.16, 0, Math.PI * 2);
      }
      ctx.ellipse(cx, headY + headH * 0.26, headW * 0.48, headH * 0.22, 0, 0, Math.PI * 2);
    } else {
      ctx.ellipse(cx, headY + headH * 0.3, headW * 0.54, headH * 0.32, 0, Math.PI, Math.PI * 2);
      ctx.lineTo(cx + headW * 0.54, headY + headH * 0.38);
      if (style === 'swept') {
        ctx.quadraticCurveTo(cx + headW * 0.1, headY + headH * 0.12, cx - headW * 0.54, headY + headH * 0.42);
      } else {
        ctx.lineTo(cx - headW * 0.54, headY + headH * 0.38);
      }
    }
    ctx.fill();
    // Eyes, brows and a confident half-smile.
    ctx.fillStyle = '#1a1a1a';
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + sx * headW * 0.19, headY + headH * 0.5, headW * 0.05, headH * 0.035, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hair;
      ctx.fillRect(cx + sx * headW * 0.19 - headW * 0.1, headY + headH * 0.41, headW * 0.2, headH * 0.03);
      ctx.fillStyle = '#1a1a1a';
    }
    ctx.strokeStyle = 'rgba(80,30,20,0.75)';
    ctx.lineWidth = Math.max(1, w * 0.008);
    ctx.beginPath();
    ctx.arc(cx, headY + headH * 0.62, headW * 0.16, Math.PI * 0.2, Math.PI * 0.8);
    ctx.stroke();
  }

  /* --- the race suit --- */
  const suitTop = shoulderY;
  ctx.fillStyle = team.primary;
  ctx.beginPath();
  ctx.moveTo(x - w * 0.02, y + h);
  ctx.lineTo(x + w * 0.04, suitTop + h * 0.12);
  ctx.quadraticCurveTo(x + w * 0.08, suitTop, cx - headW * 0.55, suitTop - h * 0.02);
  ctx.lineTo(cx + headW * 0.55, suitTop - h * 0.02);
  ctx.quadraticCurveTo(x + w * 0.92, suitTop, x + w * 0.96, suitTop + h * 0.12);
  ctx.lineTo(x + w * 1.02, y + h);
  ctx.closePath();
  ctx.fill();

  // Side panels in the team's second colour, swept down from the shoulders.
  ctx.fillStyle = team.secondary;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + side * headW * 0.95, suitTop + h * 0.01);
    ctx.lineTo(cx + side * w * 0.47, suitTop + h * 0.13);
    ctx.lineTo(cx + side * w * 0.5, y + h);
    ctx.lineTo(cx + side * w * 0.36, y + h);
    ctx.closePath();
    ctx.fill();
  }
  // A stripe across the chest, for the sponsor band.
  ctx.fillStyle = team.accent;
  ctx.fillRect(x + w * 0.12, suitTop + h * 0.17, w * 0.76, h * 0.05);
  ctx.fillStyle = team.secondary;
  ctx.font = `800 ${Math.round(h * 0.034)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(teamName(team).toUpperCase(), cx, suitTop + h * 0.197);

  // The high, padded collar of a race suit - closing over the chin of a photo.
  ctx.fillStyle = team.accent;
  ctx.beginPath();
  ctx.ellipse(cx, suitTop - h * 0.005, headW * 0.42, h * 0.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = team.secondary;
  ctx.lineWidth = Math.max(1, h * 0.008);
  ctx.stroke();
  // Zip.
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = Math.max(1, w * 0.006);
  ctx.beginPath();
  ctx.moveTo(cx, suitTop + h * 0.04);
  ctx.lineTo(cx, y + h);
  ctx.stroke();
  // Team badge on the chest.
  const badge = teamBadgeCanvas(team, Math.max(16, Math.round(w * 0.13)));
  try {
    ctx.drawImage(badge, x + w * 0.62, suitTop + h * 0.25, w * 0.13, w * 0.13);
  } catch { /* a stub canvas in tests */ }

  ctx.restore();
}

/* ------------------------------- card ------------------------------- */

export const CARD_W = 360;
export const CARD_H = 520;

function cardShape(ctx, w, h, inset = 0) {
  const r = 26 - inset;
  const x0 = inset, y0 = inset, x1 = w - inset, y1 = h - inset;
  ctx.beginPath();
  ctx.moveTo(x0 + r, y0);
  ctx.lineTo(x1 - r, y0);
  ctx.quadraticCurveTo(x1, y0, x1, y0 + r);
  ctx.lineTo(x1, y1 - 70);
  ctx.quadraticCurveTo(x1, y1 - 40, w / 2 + 40, y1 - 14);
  ctx.quadraticCurveTo(w / 2, y1 + 4, w / 2 - 40, y1 - 14);
  ctx.quadraticCurveTo(x0, y1 - 40, x0, y1 - 70);
  ctx.lineTo(x0, y0 + r);
  ctx.quadraticCurveTo(x0, y0, x0 + r, y0);
  ctx.closePath();
}

/**
 * Draws the whole card into a canvas (sized CARD_W x CARD_H times `scale`).
 *
 * @param info { name, profile, card, photoImg }
 */
export function renderCard(canvas, info, scale = 1) {
  const { profile, card } = info;
  const team = TEAMS.find((t) => t.id === card.teamId) || TEAMS[0];
  const { rating } = driverRating(profile);
  const stats = cardStats(profile);
  const tier = cardTier(rating);
  const W = CARD_W, H = CARD_H;
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.setTransform?.(scale, 0, 0, scale, 0, 0);
  ctx.clearRect?.(0, 0, W, H);

  ctx.save();
  cardShape(ctx, W, H);
  ctx.clip();

  // The team's colours make the card.
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, team.primary);
  bg.addColorStop(0.55, team.primary);
  bg.addColorStop(1, team.accent);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Speed stripes in the second colour.
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = team.secondary;
  for (let i = -2; i < 7; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 70, 0);
    ctx.lineTo(i * 70 + 26, 0);
    ctx.lineTo(i * 70 - 150, H);
    ctx.lineTo(i * 70 - 176, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // The racing number, huge and faint behind the driver.
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 230px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (card.number != null) ctx.fillText(String(card.number), W * 0.62, H * 0.33);
  ctx.globalAlpha = 1;

  // The driver.
  const B = PORTRAIT_BOX;
  const photo = !!(info.photoImg && card.photo);
  drawPortrait(ctx, B.x, B.y, B.w, B.h, team, card, info.photoImg || null);

  // A darker band underneath for the name and the numbers. A photo is left exactly
  // as it is - the band starts below its frame, not across it.
  const shadeTop = photo ? B.y + B.h : H * 0.58;
  const shade = ctx.createLinearGradient(0, shadeTop, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(0.18, 'rgba(0,0,0,0.55)');
  shade.addColorStop(1, 'rgba(0,0,0,0.78)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, shadeTop, W, H - shadeTop);
  ctx.restore();
  if (photo) {
    // A thin frame, so the photo sits neatly in its own space.
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(B.x - 0.75, B.y - 0.75, B.w + 1.5, B.h + 1.5);
  }

  /* --- the left column: rating, team, flag, number --- */
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 72px system-ui, sans-serif';
  ctx.fillText(String(rating), 58, 98);
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillStyle = tier.light;
  ctx.fillText('OVR', 58, 120);
  ctx.shadowBlur = 0;

  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillRect(30, 132, 56, 2);
  const badge = teamBadgeCanvas(team, 96);
  try { ctx.drawImage(badge, 34, 144, 48, 48); } catch { /* stub canvas */ }
  if (card.country) drawFlag(ctx, card.country, 33, 204, 50, 32);
  const numY = card.country ? 280 : 236;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 6;
  if (card.number != null) ctx.fillText(`#${card.number}`, 58, numY);
  ctx.shadowBlur = 0;

  /* --- name and team --- */
  const name = String(info.name || profile?.name || 'Driver').toUpperCase();
  ctx.fillStyle = '#ffffff';
  let size = 34;
  ctx.font = `900 ${size}px system-ui, sans-serif`;
  while (size > 16 && (ctx.measureText(name).width || 0) > W - 50) {
    size -= 2;
    ctx.font = `900 ${size}px system-ui, sans-serif`;
  }
  ctx.fillText(name, W / 2, 356);
  ctx.fillStyle = team.secondary;
  ctx.fillRect(W / 2 - 110, 368, 220, 2);
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.fillText(`${teamName(team).toUpperCase()}  ·  ${tier.name.toUpperCase()}`, W / 2, 388);

  /* --- the five statistics behind the rating: three on top, two below --- */
  const cells = [
    [stats.races, 'RAC'], [stats.wins, 'WIN'], [stats.podiums, 'POD'],
    [stats.titles, 'CHP'], [stats.awards, 'AWD'],
  ];
  cells.forEach(([value, label], i) => {
    const row = i < 3 ? 0 : 1;
    const inRow = row === 0 ? 3 : 2;
    const col = row === 0 ? i : i - 3;
    const cx = W / 2 + (col - (inRow - 1) / 2) * 100;
    const cy = 422 + row * 34;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 25px system-ui, sans-serif';
    ctx.fillText(String(value), cx + 2, cy);
    ctx.textAlign = 'left';
    ctx.fillStyle = tier.light;
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.fillText(label, cx + 8, cy);
  });

  /* --- the finish: a tier-coloured frame --- */
  cardShape(ctx, W, H, 3);
  ctx.strokeStyle = tier.color;
  ctx.lineWidth = 6;
  ctx.stroke();
  cardShape(ctx, W, H, 11);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  return canvas;
}

/**
 * Where a photo is drawn in a w x h frame. Zoom 1 fits the whole picture inside
 * (never cropped, never stretched); more zoom fills more of the frame, and dx, dy
 * move it by fractions of the frame.
 */
export function photoRect(img, photo, x, y, w, h) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.min(w / iw, h / ih) * (photo?.zoom || 1);
  const dw = iw * scale, dh = ih * scale;
  return {
    x: x + (w - dw) / 2 + (photo?.dx || 0) * w,
    y: y + (h - dh) / 2 + (photo?.dy || 0) * h,
    w: dw,
    h: dh,
  };
}

/** Loads a saved photo into an image, ready to draw (null when there is none). */
export function loadPhoto(photo) {
  if (!photo?.data || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = photo.data;
  });
}

/**
 * The most a saved photo may take, in characters of its data URL. Every account
 * lives in one browser storage entry of about five million characters, and a photo
 * that pushed it over would stop anything at all being saved.
 */
export const MAX_PHOTO_CHARS = 900000;

/**
 * Reads an uploaded picture. The file is kept exactly as it was uploaded - the same
 * bytes - whenever it fits the browser's storage. Only a picture too big to keep is
 * made smaller, the same amount both ways and no more than it has to be, at high
 * quality: never cropped, filtered or otherwise changed.
 *
 * @returns { data, original: true when these are the uploaded bytes, width, height }
 */
export function readPhotoFile(file, maxChars = MAX_PHOTO_CHARS) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.onload = () => {
      const original = String(reader.result);
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not a picture the browser can open.'));
      img.onload = () => {
        const width = img.naturalWidth || img.width, height = img.naturalHeight || img.height;
        if (original.length <= maxChars) {
          resolve({ data: original, original: true, width, height });
          return;
        }
        // Too big to keep: step the size down until it fits.
        const png = /^data:image\/png/.test(original) && original.length < maxChars * 3;
        for (let side = Math.min(2400, Math.max(width, height)); side >= 160; side = Math.round(side * 0.85)) {
          const k = Math.min(1, side / Math.max(width, height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(width * k));
          c.height = Math.max(1, Math.round(height * k));
          const cx = c.getContext('2d');
          cx.imageSmoothingQuality = 'high';
          cx.drawImage(img, 0, 0, c.width, c.height);
          const data = png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.92);
          if (data.length <= maxChars) {
            resolve({ data, original: false, width: c.width, height: c.height });
            return;
          }
        }
        reject(new Error('That picture is too large to keep with the account.'));
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
  });
}
