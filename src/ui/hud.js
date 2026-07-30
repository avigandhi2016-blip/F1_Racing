/**
 * HUD (Product Spec section 8).
 *
 * Drawn to a single 2D canvas laid over the 3D view. Everything is drawn per
 * viewport rectangle and scaled by viewport height, so the same code serves full
 * screen and both halves of a split screen, and it stays up during replays.
 */
import { VIEW_LABELS } from '../render/cameras.js';
import { teamName } from '../data/teams.js';
import { STAGE_H } from './layout.js';

const FONT = '"Segoe UI", Roboto, system-ui, sans-serif';

/*
 * How much of the stage's height a pane has, as a fraction, and what fits in it.
 *
 * A full pane is the whole 360. Half that is a split screen, and a phone loses the
 * bottom strip to the on-screen controls. Written as fractions of the stage rather
 * than as pixel counts, so they still mean something if the stage size ever changes.
 */
const FULL_HEIGHT = 0.83;   // above this: the mini-map fits and the board can be full
const BOARD_MIN = 0.61;     // below this: no room for a leaderboard at all

export function formatTime(t, showMinutes = true) {
  if (t === null || t === undefined || !isFinite(t)) return '--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  if (!showMinutes && m === 0) return s.toFixed(3);
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function formatGap(g) {
  if (g === null || g === undefined) return '';
  return (g < 0 ? '-' : '+') + Math.abs(g).toFixed(1);
}

export class Hud {
  constructor(track) {
    this.track = track;
    this.buildMinimap();
    this.topSpeedFlash = 0;
    this.topSpeedValue = 0;
    this.messages = [];
  }

  /**
   * Normalised track outline, computed once, for the mini-map.
   *
   * World +X is mirrored onto the map, because +X renders on the LEFT of the 3D
   * view; without the flip the map is a mirror image of the circuit you can see
   * out of the windscreen, and turns appear to go the wrong way on it.
   */
  buildMinimap() {
    const b = this.track.bounds;
    const w = b.maxX - b.minX, h = b.maxZ - b.minZ;
    const span = Math.max(w, h);
    const scale = 1 / span;
    this.mapProject = (x, z) => ({
      x: (b.maxX - x - (w - span) / 2) * scale,
      y: (z - b.minZ - (h - span) / 2) * scale,
    });
    this.mapPoints = [];
    const step = Math.max(1, Math.floor(this.track.samples.length / 260));
    for (let i = 0; i < this.track.samples.length; i += step) {
      const s = this.track.samples[i];
      this.mapPoints.push(this.mapProject(s.x, s.z));
    }
  }

  /** Called when a player sets a new top speed, to flash the number (spec 8). */
  flashTopSpeed(kmh) {
    this.topSpeedValue = kmh;
    this.topSpeedFlash = 2.2;
  }

  /**
   * Adds a message.
   *
   * By default it goes into the small feed down the left-hand side, deliberately out
   * of the way: overtake notices arrive exactly when you are wheel-to-wheel with
   * somebody, which is the worst possible moment to put text across the middle of the
   * screen.
   *
   * `big: true` is for the two or three moments that really are worth the middle of
   * the screen - the start and the chequered flag - and nothing else.
   *
   * `tone` tints the marker: 'good' for something you did, 'bad' for something done
   * to you, 'warn' for the marshals and the pits.
   */
  addMessage(text, seconds = 2.6, { big = false, tone = 'neutral' } = {}) {
    this.messages.push({ text, t: seconds, life: seconds, big, tone });
  }

  update(dt) {
    this.topSpeedFlash = Math.max(0, this.topSpeedFlash - dt);
    this.messages = this.messages.filter((m) => (m.t -= dt) > 0);
  }

  /**
   * @param ctx    2D context of the overlay canvas
   * @param rect   { x, y, w, h } viewport in css pixels
   * @param state  { car, race, cameraView, isReplay, splitScreen, label }
   */
  draw(ctx, rect, state) {
    const { car, race } = state;
    // One scale factor drives every size, so the HUD shrinks cleanly for split-screen.
    // Deliberately compressed rather than linear: a half-size split-screen pane gets a
    // HUD about three quarters the size, not half, or the text becomes too small to
    // read (spec section 8: must scale for split-screen).
    //
    // Width counts as well as height. A side-by-side split halves the width while
    // leaving the height alone, and sizing on height only would let the speedometer
    // and the leaderboard overrun the edges of a narrow pane.
    // Every size below is written against a 720-unit-tall reference and scaled to the
    // pane, so a full 360-tall stage pane comes out at half size. The floor matters:
    // a split-screen pane is only 180 tall, and text below about seven pixels stops
    // being readable once the stage is blown up, however big the screen is.
    const basis = Math.min(rect.h, rect.w * 0.62);
    const u = Math.max(0.34, Math.min(0.55, basis / 720));
    const s = (v) => v * u;

    ctx.save();
    ctx.translate(rect.x, rect.y);
    ctx.beginPath();
    ctx.rect(0, 0, rect.w, rect.h);
    ctx.clip();
    ctx.textBaseline = 'middle';

    this.drawSpeedo(ctx, rect, s, car);
    this.drawLapAndPosition(ctx, rect, s, car, race);
    this.drawLeaderboard(ctx, rect, s, car, race);
    // On a phone the HUD is squeezed into the strip above the controls, and there is
    // not the height for both the mini-map and the speedometer down the right-hand
    // side. The speedometer wins: you need it constantly, the map only occasionally.
    if (rect.h >= STAGE_H * FULL_HEIGHT) this.drawMinimap(ctx, rect, s, car, race);
    this.drawNearby(ctx, rect, s, car, race);
    this.drawTopSpeed(ctx, rect, s);
    this.drawPit(ctx, rect, s, car, race);
    this.drawMessages(ctx, rect, s);
    this.drawCornerLabels(ctx, rect, s, state);

    ctx.restore();
  }

  /* ------------------------------ speedo ---------------------------- */

  drawSpeedo(ctx, rect, s, car) {
    const v = car.vehicle;
    const cx = rect.w - s(150);
    const cy = rect.h - s(120);
    const r = s(100);

    const start = Math.PI * 0.75;
    const end = Math.PI * 2.35;
    const frac = Math.min(1, v.speedKmh / 340);

    // Dial background.
    ctx.lineWidth = s(14);
    ctx.strokeStyle = 'rgba(8,10,14,0.55)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, end);
    ctx.stroke();

    // Filled arc, turning red near the top of the range.
    const grad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
    grad.addColorStop(0, '#4fd2ff');
    grad.addColorStop(0.62, '#7cf07c');
    grad.addColorStop(1, '#ff4d4d');
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + (end - start) * frac);
    ctx.stroke();

    // Rev bar just inside the dial.
    const rev = Math.min(1, v.rpm / 15200);
    ctx.lineWidth = s(5);
    ctx.strokeStyle = rev > 0.92 ? '#ff3b3b' : 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.arc(cx, cy, r - s(14), start, start + (end - start) * rev);
    ctx.stroke();

    // Numbers.
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `700 ${s(58)}px ${FONT}`;
    ctx.fillText(String(Math.round(v.speedKmh)), cx, cy - s(4));
    ctx.font = `600 ${s(19)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText('km/h', cx, cy + s(32));

    // Gear.
    ctx.font = `700 ${s(34)}px ${FONT}`;
    ctx.fillStyle = '#ffe27a';
    const gearText = v.reversing ? 'R' : (v.speedKmh < 1 && v.throttle < 0.05 ? 'N' : String(v.gear));
    ctx.fillText(gearText, cx, cy + s(70));

    // Slipstream marker: the one legitimate "you are gaining" cue.
    if (v.drafting) {
      ctx.font = `700 ${s(16)}px ${FONT}`;
      ctx.fillStyle = '#7cf0ff';
      ctx.fillText('SLIPSTREAM', cx, cy - s(66));
    }
  }

  /* -------------------------- lap / position ------------------------ */

  /**
   * Bottom-left block: position, lap, lap times. Laid out as a stack of rows with
   * explicit heights measured from the bottom of the viewport, so nothing collides
   * with the name plate beneath it however small the split-screen pane gets.
   */
  drawLapAndPosition(ctx, rect, s, car, race) {
    const x = s(26);
    // Rows are stacked upward from just above the driver name plate.
    const bottom = rect.h - s(56);
    const bestRowY = bottom - s(6);
    const lapTimeY = bestRowY - s(26);
    const lapRowY = lapTimeY - s(32);
    const posRowY = lapRowY - s(50);
    const posLabelY = posRowY - s(38);

    ctx.textAlign = 'left';

    // POSITION label and the big number.
    ctx.font = `600 ${s(15)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText('POSITION', x, posLabelY);

    ctx.font = `800 ${s(62)}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    const posText = String(car.position);
    ctx.fillText(posText, x, posRowY);
    const posW = ctx.measureText(posText).width;
    ctx.font = `700 ${s(20)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(`/ ${race.cars.length}`, x + posW + s(8), posRowY + s(14));

    // Lap counter on its own row.
    const shownLap = Math.min(race.laps, car.started ? car.lapsCompleted + 1 : 1);
    ctx.font = `600 ${s(15)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText('LAP', x, lapRowY);
    const lapLabelW = ctx.measureText('LAP').width;
    ctx.font = `800 ${s(30)}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${shownLap}`, x + lapLabelW + s(10), lapRowY);
    const lapNumW = ctx.measureText(`${shownLap}`).width;
    ctx.font = `700 ${s(17)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(`/ ${race.laps}`, x + lapLabelW + lapNumW + s(16), lapRowY + s(5));

    // Running lap time, and the best so far.
    const t = race.phase === 'countdown' ? 0 : race.time - car.lapStart;
    ctx.font = `600 ${s(23)}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(formatTime(car.started ? t : 0), x, lapTimeY);
    if (car.bestLap) {
      ctx.font = `600 ${s(15)}px ${FONT}`;
      ctx.fillStyle = '#8ef08e';
      ctx.fillText(`BEST ${formatTime(car.bestLap)}`, x, bestRowY);
    }
  }

  /* -------------------------- leaderboard --------------------------- */

  drawLeaderboard(ctx, rect, s, car, race) {
    const rows = [];
    const order = race.order;
    const myIndex = order.indexOf(car);
    // Show the top few, plus the player's own neighbourhood if they are further back.
    //
    // On a phone the HUD only has the strip above the controls, and six rows run
    // straight into the lap and position readout below them. There, the cars either
    // side of you are what matter - the leader is on the results screen afterwards.
    // Below this there is no room for it at all - a phone in landscape with the
    // controls taking the bottom strip. Position and lap are in the readout underneath
    // anyway, and the full order is on the results screen.
    if (rect.h < STAGE_H * BOARD_MIN) {
      this.leaderboardBottom = s(24);
      return;
    }

    const short = rect.h < STAGE_H * FULL_HEIGHT;
    const show = new Set(short ? [] : [0, 1, 2]);
    for (let d = -1; d <= 1; d++) {
      const i = myIndex + d;
      if (i >= 0 && i < order.length) show.add(i);
    }
    const indices = [...show].sort((a, b) => a - b);

    const x = s(24);
    let y = s(30);
    const rowH = s(30);
    const w = s(268);

    ctx.font = `600 ${s(15)}px ${FONT}`;
    ctx.textAlign = 'left';

    let prev = -2;
    for (const i of indices) {
      const entry = order[i];
      if (!entry) continue;
      if (prev >= 0 && i > prev + 1) {
        // Gap in the list.
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillText('•  •  •', x + s(14), y + rowH * 0.5);
        y += rowH * 0.7;
      }
      prev = i;

      const isMe = entry === car;
      ctx.fillStyle = isMe ? 'rgba(255,255,255,0.20)' : 'rgba(8,10,14,0.48)';
      ctx.fillRect(x, y, w, rowH - s(3));

      // Team colour flash.
      ctx.fillStyle = entry.team.primary;
      ctx.fillRect(x, y, s(5), rowH - s(3));

      ctx.fillStyle = isMe ? '#ffffff' : 'rgba(255,255,255,0.85)';
      ctx.font = `700 ${s(15)}px ${FONT}`;
      ctx.fillText(String(i + 1).padStart(2), x + s(14), y + rowH * 0.45);
      ctx.fillText(entry.driver.code, x + s(44), y + rowH * 0.45);

      // Gap to the leader, or interval to the car ahead for the player.
      let gapText = '';
      if (i > 0) {
        const target = order[0];
        // Measured in metres, not by comparing lap counters. The moment the leader
        // crosses the line their counter jumps, and a car half a second behind would
        // read "+1L" until it crossed too - which is most of the field, every lap.
        const metres = Math.max(0, target.progress - entry.progress);
        const lapsBehind = Math.floor(metres / this.track.length + 0.02);
        if (lapsBehind >= 1) gapText = `+${lapsBehind}L`;
        else gapText = `+${(metres / Math.max(28, entry.vehicle.speed)).toFixed(1)}`;
      } else {
        gapText = 'LEADER';
      }
      ctx.font = `600 ${s(14)}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.textAlign = 'right';
      ctx.fillText(gapText, x + w - s(10), y + rowH * 0.45);
      ctx.textAlign = 'left';

      y += rowH;
    }

    // Where the message feed starts, so it always sits under the last row however
    // many rows the leaderboard happens to be showing.
    this.leaderboardBottom = y;
  }

  /* ---------------------------- mini-map ---------------------------- */

  drawMinimap(ctx, rect, s, car, race) {
    const size = s(190);
    const x = rect.w - size - s(28);
    const y = s(28);
    const pad = s(16);

    ctx.fillStyle = 'rgba(8,10,14,0.45)';
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, s(10));
    ctx.fill();

    const inner = size - pad * 2;
    const px = (p) => x + pad + p.x * inner;
    const py = (p) => y + pad + p.y * inner;

    // Track outline.
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = s(4);
    ctx.beginPath();
    this.mapPoints.forEach((p, i) => {
      if (i === 0) ctx.moveTo(px(p), py(p));
      else ctx.lineTo(px(p), py(p));
    });
    ctx.closePath();
    ctx.stroke();

    // Highlight the section the player is in.
    const total = this.track.length;
    const sectionCount = 6;
    const mySection = Math.floor((car.loc.s / total) * sectionCount) % sectionCount;
    ctx.strokeStyle = '#ffd34d';
    ctx.lineWidth = s(5);
    ctx.beginPath();
    const from = Math.floor((mySection / sectionCount) * this.mapPoints.length);
    const to = Math.floor(((mySection + 1) / sectionCount) * this.mapPoints.length);
    for (let i = from; i <= to; i++) {
      const p = this.mapPoints[i % this.mapPoints.length];
      if (i === from) ctx.moveTo(px(p), py(p));
      else ctx.lineTo(px(p), py(p));
    }
    ctx.stroke();

    // Every car as a dot; the player's is larger and outlined.
    for (const other of race.cars) {
      const p = this.mapProject(other.vehicle.x, other.vehicle.z);
      const isMe = other === car;
      ctx.beginPath();
      ctx.arc(px(p), py(p), isMe ? s(6) : s(4), 0, 7);
      ctx.fillStyle = other.team.primary;
      ctx.fill();
      if (isMe || other.isPlayer) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = s(2);
        ctx.stroke();
      }
    }

    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = `600 ${s(13)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(`SECTION ${mySection + 1}/${sectionCount}`, x + size / 2, y + size - s(7));
  }

  /* ------------------------- nearby cars ---------------------------- */

  /** Warns about a car alongside, which the mirrors would otherwise have to do. */
  drawNearby(ctx, rect, s, car, race) {
    const v = car.vehicle;
    const sinY = Math.sin(v.yaw), cosY = Math.cos(v.yaw);

    for (const other of race.cars) {
      if (other === car) continue;
      const dx = other.vehicle.x - v.x, dz = other.vehicle.z - v.z;
      if (dx * dx + dz * dz > 400) continue;             // within 20 m
      // Into the player's own frame. +lx is along world +X, which renders on the
      // LEFT of the screen, so the marker side is flipped to match what is seen.
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;
      if (Math.abs(lx) < 1.2 && Math.abs(lz) > 7) continue;

      const side = lx > 0 ? -1 : 1;
      const closeness = 1 - Math.min(1, Math.hypot(lx, lz) / 20);
      const cx = side > 0 ? rect.w - s(40) : s(40);
      const cy = rect.h * 0.5 + Math.max(-1, Math.min(1, -lz / 18)) * rect.h * 0.22;

      ctx.globalAlpha = 0.35 + closeness * 0.6;
      ctx.fillStyle = Math.abs(lz) < 5.5 ? '#ff5a4d' : other.team.primary;
      ctx.beginPath();
      ctx.moveTo(cx + side * s(16), cy);
      ctx.lineTo(cx - side * s(10), cy - s(18));
      ctx.lineTo(cx - side * s(10), cy + s(18));
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  /* --------------------------- top speed ---------------------------- */

  drawTopSpeed(ctx, rect, s) {
    if (this.topSpeedFlash <= 0) return;
    const a = Math.min(1, this.topSpeedFlash / 0.5);
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    const cx = rect.w * 0.5;
    const cy = rect.h * 0.22;

    ctx.font = `600 ${s(20)}px ${FONT}`;
    ctx.fillStyle = '#ffd34d';
    ctx.fillText('TOP SPEED', cx, cy - s(30));
    ctx.font = `800 ${s(66)}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${Math.round(this.topSpeedValue)}`, cx, cy + s(16));
    ctx.font = `700 ${s(22)}px ${FONT}`;
    ctx.fillStyle = '#ffd34d';
    ctx.fillText('km/h', cx, cy + s(52));
    ctx.globalAlpha = 1;
  }

  /**
   * Pit stop: a warning on the lap before, then the stop itself with a countdown,
   * plus how worn the tyres are once a stop is part of the race.
   */
  drawPit(ctx, rect, s, car, race) {
    if (race.pitLap === null || race.pitLap === undefined) return;
    const cx = rect.w * 0.5;
    ctx.textAlign = 'center';

    if (car.pitState === 'stopped') {
      const left = Math.max(0, car.pitTimer);
      ctx.fillStyle = 'rgba(8,10,14,0.8)';
      ctx.beginPath();
      ctx.roundRect(cx - s(150), rect.h * 0.30, s(300), s(96), s(10));
      ctx.fill();
      ctx.font = `800 ${s(30)}px ${FONT}`;
      ctx.fillStyle = '#ffd34d';
      ctx.fillText('PIT STOP', cx, rect.h * 0.30 + s(34));
      ctx.font = `700 ${s(38)}px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(left.toFixed(1) + 's', cx, rect.h * 0.30 + s(74));
      return;
    }

    if (car.pitState) {
      ctx.font = `700 ${s(22)}px ${FONT}`;
      ctx.fillStyle = '#ffd34d';
      ctx.fillText('PIT LANE', cx, rect.h * 0.30);
      return;
    }

    // Coming up: warn on the lap before, and again on the lap itself.
    const lapNow = car.started ? car.lapsCompleted + 1 : 1;
    if (!car.hasPitted && lapNow >= race.pitLap - 1 && lapNow <= race.pitLap) {
      ctx.font = `700 ${s(20)}px ${FONT}`;
      ctx.fillStyle = lapNow === race.pitLap ? '#ff9d4d' : 'rgba(255,211,77,0.85)';
      ctx.fillText(lapNow === race.pitLap ? 'PITTING THIS LAP' : `PIT ON LAP ${race.pitLap}`,
        cx, rect.h * 0.30);
    }

    // Tyre condition, next to the lap counter.
    const wear = Math.max(0, Math.min(1, car.tyreAge / 9));
    const bx = s(26), by = rect.h - s(96), bw = s(96), bh = s(7);
    ctx.textAlign = 'left';
    ctx.font = `600 ${s(13)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText('TYRES', bx, by - s(9));
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = wear > 0.75 ? '#ff6b4d' : (wear > 0.45 ? '#ffd34d' : '#8ef08e');
    ctx.fillRect(bx, by, bw * (1 - wear), bh);
  }

  /**
   * The message feed, down the left-hand side under the leaderboard, plus the rare
   * big banner across the middle.
   *
   * Everything is left-aligned in a narrow column so it never crosses the part of the
   * screen you are actually looking through, and each line is small enough to read at
   * a glance without demanding attention.
   */
  drawMessages(ctx, rect, s) {
    const TONE = {
      good: '#8ef08e',
      bad: '#ff8f6b',
      warn: '#ffd34d',
      neutral: 'rgba(255,255,255,0.5)',
    };

    // Normally sits below the leaderboard, which is drawn first and reports where it
    // ended. On a phone there is no leaderboard and the far-left column belongs to the
    // lap and position readout, so the feed moves along into the empty top-middle -
    // still out of the driving view, still off to one side.
    const tight = rect.h < STAGE_H * BOARD_MIN;
    const x = tight ? rect.w * 0.24 : s(24);
    let y = tight ? s(16) : (this.leaderboardBottom ?? s(210)) + s(14);
    const rowH = s(24);
    const pad = s(9);
    let shown = 0;
    const maxRows = tight ? 2 : 5;

    ctx.textBaseline = 'middle';
    for (const m of this.messages) {
      if (m.big) continue;
      if (shown++ >= maxRows) break;
      // Fades in quickly and out over the last third of its life, so a line arriving
      // in the middle of a fight does not flick on hard.
      const age = (m.life ?? m.t) - m.t;
      ctx.globalAlpha = Math.min(1, age / 0.12) * Math.min(1, m.t / 0.45);

      ctx.font = `600 ${s(14)}px ${FONT}`;
      const w = ctx.measureText(m.text).width + pad * 2 + s(8);

      ctx.fillStyle = 'rgba(8,10,14,0.62)';
      ctx.beginPath();
      ctx.roundRect(x, y, w, rowH, s(5));
      ctx.fill();
      ctx.fillStyle = TONE[m.tone] || TONE.neutral;
      ctx.fillRect(x, y + s(4), s(3), rowH - s(8));

      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillText(m.text, x + pad + s(6), y + rowH * 0.5);

      y += rowH + s(5);
    }

    // The banner: the start and the finish, and nothing else.
    for (const m of this.messages) {
      if (!m.big) continue;
      ctx.globalAlpha = Math.min(1, m.t / 0.4);
      ctx.textAlign = 'center';
      ctx.font = `800 ${s(30)}px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = 'rgba(0,0,0,0.65)';
      ctx.lineWidth = s(5);
      ctx.strokeText(m.text, rect.w * 0.5, rect.h * 0.34);
      ctx.fillText(m.text, rect.w * 0.5, rect.h * 0.34);
    }
    ctx.globalAlpha = 1;
  }

  /** Driver name plate and the current camera view. */
  drawCornerLabels(ctx, rect, s, state) {
    const { car } = state;
    const x = s(24);
    // Kept clear of the very bottom edge: this is the lowest thing on the screen, and
    // in a split screen it sits right on the join.
    const y = rect.h - s(42);
    ctx.textAlign = 'left';

    ctx.fillStyle = car.team.primary;
    ctx.fillRect(x, y - s(13), s(4), s(26));
    ctx.font = `700 ${s(17)}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    const name = `${car.driver.code}  ${state.label || ''}`.trim();
    ctx.fillText(name, x + s(12), y);
    ctx.font = `600 ${s(13)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(teamName(car.team), x + s(12), y + s(18));

    ctx.textAlign = 'right';
    ctx.font = `600 ${s(14)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(VIEW_LABELS[state.cameraView] || '', rect.w - s(24), y + s(16));
  }
}
