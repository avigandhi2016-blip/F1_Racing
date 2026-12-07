/**
 * HUD (Product Spec section 8).
 *
 * Drawn to a single 2D canvas laid over the 3D view. Everything is drawn per
 * viewport rectangle and scaled by viewport height, so the same code serves full
 * screen and both halves of a split screen, and it stays up during replays.
 */
import { VIEW_LABELS } from '../render/cameras.js';
import { STAGES, stageAt, TEMP_MIN, TEMP_MAX } from '../race/temperature.js';
import { teamName } from '../data/teams.js';

const FONT = '"Segoe UI", Roboto, system-ui, sans-serif';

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
    const basis = Math.min(rect.h, rect.w * 0.62);
    const u = Math.max(0.58, Math.min(1.15, 0.5 + 0.5 * (basis / 1000)));
    const s = (v) => v * u;

    ctx.save();
    ctx.translate(rect.x, rect.y);
    ctx.beginPath();
    ctx.rect(0, 0, rect.w, rect.h);
    ctx.clip();
    ctx.textBaseline = 'middle';

    this.drawSpeedo(ctx, rect, s, car);
    this.drawTemperature(ctx, rect, s, car);
    this.drawLapAndPosition(ctx, rect, s, car, race);
    this.drawLeaderboard(ctx, rect, s, car, race);
    // On a phone the HUD is squeezed into the strip above the controls, and there is
    // not the height for both the mini-map and the speedometer down the right-hand
    // side. The speedometer wins: you need it constantly, the map only occasionally.
    if (rect.h >= 300) this.drawMinimap(ctx, rect, s, car, race);
    this.drawNearby(ctx, rect, s, car, race);
    this.drawTopSpeed(ctx, rect, s);
    this.drawPit(ctx, rect, s, car, race);
    this.drawMessages(ctx, rect, s);
    if (race.session && !state.isReplay) this.drawSessionClock(ctx, rect, s, race);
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

    // Time penalties still to be served at the flag, and any track-limits warnings,
    // beside the POSITION label so they are never out of sight.
    const pen = car.penalty;
    if (pen && (pen.seconds > 0 || pen.strikes > 0)) {
      const labelW = ctx.measureText('POSITION').width;
      ctx.font = `700 ${s(15)}px ${FONT}`;
      let px = x + Math.max(labelW, s(90)) + s(14);
      if (pen.seconds > 0) {
        const text = `+${pen.seconds}s PEN`;
        const w = ctx.measureText(text).width + s(12);
        ctx.fillStyle = 'rgba(220,40,40,0.88)';
        ctx.fillRect(px, posLabelY - s(15), w, s(20));
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, px + s(6), posLabelY);
        px += w + s(8);
      }
      if (pen.strikes > 0 && pen.settings.trackLimits) {
        ctx.fillStyle = '#ffcf4a';
        ctx.fillText(`TRACK LIMITS ${pen.strikes}/2`, px, posLabelY);
      }
    }

    // Lap counter on its own row.
    // A session has no lap count to race to - just the clock - so the total is left off.
    const shownLap = race.session
      ? Math.max(1, car.lapsCompleted + (car.started ? 1 : 0))
      : Math.min(race.laps, car.started ? car.lapsCompleted + 1 : 1);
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
    if (!race.session) {
      ctx.fillText(`/ ${race.laps}`, x + lapLabelW + lapNumW + s(16), lapRowY + s(5));
    }

    // Running lap time, and the best so far.
    const t = race.phase === 'countdown' ? 0 : race.time - car.lapStart;
    ctx.font = `600 ${s(23)}px ${FONT}`;
    // In practice and qualifying a lap that went off the track will not count: the
    // timer goes red and says so, so nobody pushes on for a time that is already gone.
    const invalid = race.session && car.lapInvalid && car.started;
    ctx.fillStyle = invalid ? '#ff5a4f' : '#ffffff';
    ctx.fillText(formatTime(car.started ? t : 0), x, lapTimeY);
    if (invalid) {
      const tw = ctx.measureText(formatTime(t)).width;
      ctx.font = `800 ${s(14)}px ${FONT}`;
      ctx.fillText('INVALID', x + tw + s(10), lapTimeY - s(2));
    }
    if (car.bestLap) {
      ctx.font = `600 ${s(15)}px ${FONT}`;
      ctx.fillStyle = '#8ef08e';
      ctx.fillText(`BEST ${formatTime(car.bestLap)}`, x, bestRowY);
    }
  }

  /* --------------------------- temperature -------------------------- */

  /**
   * Engine temperature, just above the speedometer: the reading in °C, the stage, and
   * a bar that fills as the car gets hotter, coloured by stage - green, yellow,
   * orange, red, and flashing red when critical. Small, and off to the side, so it
   * never sits over the road ahead.
   */
  drawTemperature(ctx, rect, s, car) {
    const t = car.temperature;
    if (!t) return;
    const w = s(232), h = s(48);
    const x = rect.w - s(150) - w / 2;
    const y = rect.h - s(120) - s(100) - s(26) - h;
    const stage = stageAt(t.temp);
    const critical = stage.id === 'critical';
    const flashOn = !critical || Math.floor(Date.now() / 250) % 2 === 0;

    ctx.fillStyle = critical && flashOn ? 'rgba(120,0,0,0.70)' : 'rgba(8,10,14,0.55)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, s(8));
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.font = `700 ${s(12)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText('ENGINE TEMP', x + s(10), y + s(13));
    ctx.textAlign = 'right';
    ctx.fillStyle = flashOn ? stage.color : 'rgba(255,255,255,0.35)';
    ctx.font = `800 ${s(12)}px ${FONT}`;
    ctx.fillText(stage.name.toUpperCase(), x + w - s(70), y + s(13));
    ctx.font = `800 ${s(17)}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${Math.round(t.temp)}°C`, x + w - s(10), y + s(14));

    // The bar, with faint marks where each stage begins.
    const bx = x + s(10), by = y + s(27), bw = w - s(20), bh = s(12);
    const at = (temp) => bx + bw * Math.max(0, Math.min(1, (temp - TEMP_MIN) / (TEMP_MAX - TEMP_MIN)));
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = flashOn ? stage.color : 'rgba(255,40,40,0.35)';
    ctx.fillRect(bx, by, at(t.temp) - bx, bh);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    for (const st of STAGES) {
      if (!Number.isFinite(st.from)) continue;
      ctx.fillRect(at(st.from) - s(1), by, s(2), bh);
    }
    ctx.textAlign = 'left';
  }

  /* -------------------------- session clock ------------------------- */

  /**
   * Practice and qualifying: the session name and the time left, top centre. Once the
   * clock reaches zero it shows the chequered flag - the lap under way still counts.
   */
  drawSessionClock(ctx, rect, s, race) {
    const w = s(250), h = s(66);
    const x = (rect.w - w) / 2, y = s(22);
    ctx.fillStyle = 'rgba(8,10,14,0.62)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, s(10));
    ctx.fill();
    ctx.fillStyle = race.session.kind === 'qualifying' ? '#d08bff' : '#ffd34d';
    ctx.fillRect(x, y, w, s(4));

    ctx.textAlign = 'center';
    ctx.font = `700 ${s(13)}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(race.session.name.toUpperCase(), x + w / 2, y + s(19));

    const left = Math.max(0, race.sessionTimeLeft);
    let text;
    if (race.flagOut) text = '🏁 FINAL LAP';
    else {
      const m = Math.floor(left / 60);
      const sec = Math.floor(left % 60);
      text = `${m}:${String(sec).padStart(2, '0')}`;
    }
    ctx.font = `800 ${s(29)}px ${FONT}`;
    ctx.fillStyle = !race.flagOut && left < 30 ? '#ff7a6a' : '#ffffff';
    ctx.fillText(text, x + w / 2, y + s(45));
    ctx.textAlign = 'left';
  }

  /* -------------------------- leaderboard --------------------------- */

  drawLeaderboard(ctx, rect, s, car, race) {
    const order = race.order;
    const myIndex = order.indexOf(car);

    /* No room for it at all - a phone in landscape with the controls taking the bottom
     * strip. Position and lap are in the readout underneath anyway, and the full order
     * is on the results screen. */
    if (rect.h < 220) {
      this.leaderboardBottom = s(24);
      return;
    }

    const x = s(24);
    const top = s(30);
    const w = s(268);
    const floor = rect.h - s(230);
    /* Rows close up - down to about two thirds of their full height - before anybody
     * is left off, so a split-screen pane still has room for the whole 22-car field. */
    const rowH = Math.max(s(20), Math.min(s(30), (floor - top) / Math.max(1, order.length)));
    const rowFont = Math.min(s(15), rowH * 0.6);
    const gapFont = Math.min(s(14), rowH * 0.56);

    /* THE WHOLE FIELD, whenever the whole field fits.
     *
     * Every place from first to last, so you can see the entire race at a glance
     * rather than guessing who is where. How many rows will actually go on the screen
     * is worked out rather than assumed, because this same code draws a full screen, a
     * half of a split screen, a quarter of a four-player one and the strip above a
     * phone's controls - and a list that runs off the bottom of a quarter-screen pane
     * is worse than a shorter one that fits.
     *
     * The floor leaves the bottom-left corner alone: the lap counter, the position and
     * the lap times are stacked up from there, and the leaderboard must not run into
     * them. */
    const fits = Math.max(1, Math.floor((floor - top) / rowH));

    let indices;
    if (fits >= order.length) {
      indices = order.map((_, i) => i);
    } else {
      /* Not enough room for everybody, so show the part of the order that matters:
       * the cars either side of you, and as much of the front of the field as is
       * left over. Whoever you are racing at this moment is worth more than the
       * leader when there is only room for one of them. */
      const show = new Set();
      for (let d = -1; d <= 1; d++) {
        const i = myIndex + d;
        if (i >= 0 && i < order.length) show.add(i);
      }
      for (let i = 0; i < order.length && show.size < fits; i++) show.add(i);
      indices = [...show].sort((a, b) => a - b).slice(0, fits);
    }

    let y = top;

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
      ctx.font = `700 ${rowFont}px ${FONT}`;
      ctx.fillText(String(i + 1).padStart(2), x + s(14), y + rowH * 0.45);
      ctx.fillText(entry.driver.code, x + s(44), y + rowH * 0.45);

      // Gap to the leader, or interval to the car ahead for the player. In practice
      // and qualifying the order is the timing screen, so each row shows its best lap.
      let gapText = '';
      if (race.session) {
        gapText = entry.bestLap != null ? formatTime(entry.bestLap) : 'NO TIME';
      } else if (i > 0) {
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
      ctx.font = `600 ${gapFont}px ${FONT}`;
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
    if (!race.hasPitStops) return;
    // This car's own next stop. Every car is on its own strategy now, so there is no
    // single lap the whole field comes in on to put on the screen.
    const due = race.nextPitLap ? race.nextPitLap(car) : null;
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

    // Slowing on the circuit for the pit entry, which has not been reached yet.
    if (car.pitState === 'approach') {
      ctx.font = `700 ${s(22)}px ${FONT}`;
      ctx.fillStyle = '#ff9d4d';
      ctx.fillText('PIT ENTRY AHEAD', cx, rect.h * 0.30);
      ctx.font = `600 ${s(15)}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.fillText('SLOWING FOR THE PIT LIMIT', cx, rect.h * 0.30 + s(22));
      return;
    }

    if (car.pitState) {
      ctx.font = `700 ${s(22)}px ${FONT}`;
      ctx.fillStyle = '#ffd34d';
      ctx.fillText('PIT LANE', cx, rect.h * 0.30);
      // The one thing worth saying here: the wheel is yours, the throttle is not.
      // Without it a player holds the accelerator down wondering why nothing happens.
      ctx.font = `600 ${s(15)}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.fillText('SPEED LIMITER ON · STEER TO PICK YOUR LINE', cx, rect.h * 0.30 + s(22));
      return;
    }

    /* Coming up: warn on the lap before, and again on the lap itself. Also says how
     * many stops are still owed, because with each team on its own strategy "one more
     * stop" and "two more" are very different races from here. */
    const lapNow = car.started ? car.lapsCompleted + 1 : 1;
    if (due !== null && lapNow >= due - 1 && lapNow <= due) {
      const left = race.remainingPitLaps ? race.remainingPitLaps(car).length : 1;
      ctx.font = `700 ${s(20)}px ${FONT}`;
      ctx.fillStyle = lapNow === due ? '#ff9d4d' : 'rgba(255,211,77,0.85)';
      ctx.fillText(lapNow === due ? 'PITTING THIS LAP' : `PIT ON LAP ${due}`,
        cx, rect.h * 0.30);
      if (left > 1) {
        ctx.font = `600 ${s(14)}px ${FONT}`;
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.fillText(`${left} stops still to come`, cx, rect.h * 0.30 + s(20));
      }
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
    const tight = rect.h < 220;
    const x = tight ? rect.w * 0.24 : s(24);
    /* Below the leaderboard, but never so far down that it runs into the speedometer
     * and the lap readout - with the whole field listed the board can be long, and a
     * message that lands underneath it all would be unreadable. */
    let y = tight ? s(16) : Math.min(
      (this.leaderboardBottom ?? s(210)) + s(14),
      Math.max(s(30), rect.h - s(200))
    );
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
