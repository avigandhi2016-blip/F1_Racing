/**
 * Audio (Product Spec section 12).
 *
 * Everything is synthesised with the Web Audio API - no sound files, so nothing to
 * download and no licensing questions. Engine note is built from a stack of
 * harmonics whose pitch follows real rpm through the gearbox, so it rises and falls
 * with the car and drops on every gearshift.
 *
 * Engine, tyre scrub, collisions and crowd. No music, during the race or the replay.
 */

/** A synthesised engine: harmonic stack plus induction noise, shaped by a filter. */
class EngineVoice {
  constructor(ctx, destination, rich) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 1800;
    this.filter.Q.value = 1.1;
    this.filter.connect(this.out);

    // Harmonics of the firing frequency. A V6 fires three times per revolution.
    this.partials = [];
    const spec = rich
      ? [[1, 0.34, 'sawtooth'], [2, 0.22, 'square'], [3, 0.14, 'sawtooth'], [0.5, 0.18, 'sine']]
      : [[1, 0.30, 'sawtooth'], [2, 0.16, 'square']];
    for (const [mult, gain, type] of spec) {
      const osc = ctx.createOscillator();
      osc.type = type;
      const g = ctx.createGain();
      g.gain.value = gain;
      osc.connect(g).connect(this.filter);
      osc.start();
      this.partials.push({ osc, mult, base: gain, gain: g });
    }

    // Induction roar.
    if (rich) {
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(ctx, 2);
      noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 620;
      bp.Q.value = 0.7;
      this.noiseGain = ctx.createGain();
      this.noiseGain.gain.value = 0.06;
      noise.connect(bp).connect(this.noiseGain).connect(this.filter);
      noise.start();
      this.noise = noise;
    }
  }

  /**
   * @param rpm       engine speed
   * @param throttle  0..1
   * @param volume    0..1 overall level for this voice
   */
  set(rpm, throttle, volume) {
    const now = this.ctx.currentTime;
    // Firing frequency of a V6: three power strokes per revolution.
    const f = Math.max(20, (rpm / 60) * 3);
    for (const p of this.partials) {
      p.osc.frequency.setTargetAtTime(f * p.mult, now, 0.02);
      // On the throttle the upper harmonics come alive; off it, the note softens.
      const bite = 0.45 + throttle * 0.55;
      p.gain.gain.setTargetAtTime(p.base * bite, now, 0.05);
    }
    this.filter.frequency.setTargetAtTime(900 + (rpm / 15000) * 4200 + throttle * 1400, now, 0.04);
    if (this.noiseGain) {
      this.noiseGain.gain.setTargetAtTime(0.03 + throttle * 0.10, now, 0.05);
    }
    this.out.gain.setTargetAtTime(volume, now, 0.05);
  }

  silence() {
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }
}

function makeNoiseBuffer(ctx, seconds) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    // Slightly pink: smoother and less hissy than pure white noise.
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5 + white * 0.35;
  }
  return buf;
}

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.ready = false;
    this.voices = [];
    this.packVoices = [];
  }

  /** Web Audio may only start after a user gesture, so this is called on first input. */
  start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { this.enabled = false; return; }
    const ctx = new Ctx();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.master.connect(ctx.destination);

    // Gentle limiter so a pile-up cannot clip horribly.
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -12;
    this.comp.ratio.value = 6;
    this.comp.connect(this.master);

    /* --- tyre scrub --- */
    this.skid = ctx.createGain();
    this.skid.gain.value = 0;
    const skidSrc = ctx.createBufferSource();
    skidSrc.buffer = makeNoiseBuffer(ctx, 2);
    skidSrc.loop = true;
    this.skidFilter = ctx.createBiquadFilter();
    this.skidFilter.type = 'bandpass';
    this.skidFilter.frequency.value = 1500;
    this.skidFilter.Q.value = 3.2;
    skidSrc.connect(this.skidFilter).connect(this.skid).connect(this.comp);
    skidSrc.start();

    /* --- rolling / wind --- */
    this.wind = ctx.createGain();
    this.wind.gain.value = 0;
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = makeNoiseBuffer(ctx, 2);
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.6;
    windSrc.connect(windFilter).connect(this.wind).connect(this.comp);
    windSrc.start();

    /* --- crowd --- */
    this.crowd = ctx.createGain();
    this.crowd.gain.value = 0;
    const crowdSrc = ctx.createBufferSource();
    crowdSrc.buffer = makeNoiseBuffer(ctx, 4);
    crowdSrc.loop = true;
    const crowdFilter = ctx.createBiquadFilter();
    crowdFilter.type = 'bandpass';
    crowdFilter.frequency.value = 900;
    crowdFilter.Q.value = 0.8;
    crowdSrc.connect(crowdFilter).connect(this.crowd).connect(this.comp);
    crowdSrc.start();
    this.crowdBase = 0.02;
    this.cheerLevel = 0;

    this.ready = true;
  }

  /** One rich engine per player, plus a few thin ones for the cars around them. */
  allocateVoices(playerCount) {
    if (!this.ready) return;
    this.voices = [];
    for (let i = 0; i < playerCount; i++) {
      this.voices.push(new EngineVoice(this.ctx, this.comp, true));
    }
    this.packVoices = [];
    for (let i = 0; i < 3; i++) {
      this.packVoices.push(new EngineVoice(this.ctx, this.comp, false));
    }
  }

  /**
   * @param players  the player cars (or the followed car during a replay)
   * @param allCars  every car, for the surrounding engine noise
   */
  update(dt, players, allCars) {
    if (!this.ready || !this.enabled) return;
    const now = this.ctx.currentTime;

    let skidAmount = 0;
    let windAmount = 0;

    players.forEach((car, i) => {
      const voice = this.voices[i];
      if (!voice || !car) return;
      const v = car.vehicle;
      voice.set(v.rpm, v.throttle, 0.28 / Math.max(1, players.length * 0.7));
      skidAmount = Math.max(skidAmount, v.slipRatio);
      windAmount = Math.max(windAmount, Math.min(1, v.speed / 95));
      if (v.surface === 'grass') skidAmount = Math.max(skidAmount, 0.35);
    });

    // Nearby cars: the three closest to the first player.
    const ref = players[0];
    if (ref) {
      const near = allCars
        .filter((c) => c !== ref)
        .map((c) => ({
          c,
          d: Math.hypot(c.vehicle.x - ref.vehicle.x, c.vehicle.z - ref.vehicle.z),
        }))
        .sort((a, b) => a.d - b.d)
        .slice(0, this.packVoices.length);

      this.packVoices.forEach((voice, i) => {
        const entry = near[i];
        if (!entry || entry.d > 60) { voice.silence(); return; }
        const vol = 0.16 * (1 - entry.d / 60) ** 2;
        voice.set(entry.c.vehicle.rpm, entry.c.vehicle.throttle, vol);
      });
    }

    this.skid.gain.setTargetAtTime(Math.min(0.30, skidAmount * 0.34), now, 0.06);
    this.skidFilter.frequency.setTargetAtTime(1100 + skidAmount * 1400, now, 0.08);
    this.wind.gain.setTargetAtTime(windAmount * 0.075, now, 0.1);

    // Crowd: a constant murmur that swells after something happens.
    this.cheerLevel = Math.max(0, this.cheerLevel - dt * 0.42);
    this.crowd.gain.setTargetAtTime(this.crowdBase + this.cheerLevel * 0.20, now, 0.25);
  }

  /** Cheering, triggered on key moments (spec section 12). */
  cheer(amount = 1) {
    if (!this.ready) return;
    this.cheerLevel = Math.min(1.4, this.cheerLevel + amount);
  }

  setCrowdBase(level) {
    this.crowdBase = level;
  }

  /** Impact: a noise burst plus a low thump, scaled by how hard the hit was. */
  collision(force) {
    if (!this.ready || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const strength = Math.min(1, force / 22);

    const src = ctx.createBufferSource();
    src.buffer = makeNoiseBuffer(ctx, 0.4);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400 + Math.random() * 900;
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28 * strength + 0.04, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22 + strength * 0.2);
    src.connect(bp).connect(g).connect(this.comp);
    src.start(now);
    src.stop(now + 0.5);

    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(150, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.30 * strength, now);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    thump.connect(tg).connect(this.comp);
    thump.start(now);
    thump.stop(now + 0.3);
  }

  /** Short UI blip for menus and the countdown. */
  blip(freq = 660, length = 0.09, gain = 0.14) {
    if (!this.ready || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + length);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + length + 0.02);
  }

  silenceEngines() {
    for (const v of [...this.voices, ...this.packVoices]) v.silence();
  }

  setMuted(muted) {
    this.enabled = !muted;
    if (this.ready) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.1);
    }
  }
}
