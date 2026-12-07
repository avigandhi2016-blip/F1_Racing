/**
 * Car temperature and overheating.
 *
 * Every car carries its own temperature. Each circuit has a heat level (data/tracks.js
 * `heat`), and that, with how hard the car is being driven, sets the temperature the
 * car is heading towards. The car never jumps there: it drifts towards it, slowly when
 * heating and a little faster when cooling, so temperature builds over a stint and
 * falls away when the driver backs off.
 *
 *   - driving hard (throttle down at high speed) pushes the target up
 *   - lifting, braking and running slowly bring it down
 *   - in the pit lane the car cools; stationary in its box it cools faster
 *   - nothing ever resets it: a stop takes some heat out, it does not wipe it
 *
 * Above WARM the engine gives up power, smoothly, more the hotter it runs - so a hot
 * car is slower in a straight line and off the corners. Never below MIN_POWER, so even
 * a critical car can always be driven back to cool.
 *
 * No DOM, no three.js: the HUD and the tests read it as plain data.
 */

/** The heat levels a circuit can have, coolest first. */
export const HEAT_LEVELS = {
  // base: where an engine settles just ticking over here; rise: what driving flat out
  // the whole time would add on top. Real laps sit in between.
  veryLow: { name: 'Very Low', ambient: 14, base: 78, rise: 24 },
  low: { name: 'Low', ambient: 19, base: 82, rise: 26 },
  medium: { name: 'Medium', ambient: 24, base: 86, rise: 29 },
  high: { name: 'High', ambient: 29, base: 90, rise: 32 },
  veryHigh: { name: 'Very High', ambient: 33, base: 93, rise: 35 },
  extreme: { name: 'Extreme', ambient: 36, base: 96, rise: 39 },
};
export const HEAT_ORDER = ['veryLow', 'low', 'medium', 'high', 'veryHigh', 'extreme'];

export function heatLevelOf(def) {
  return HEAT_LEVELS[def?.heat] || HEAT_LEVELS.medium;
}

/**
 * The temperature stages, °C. A car is in the last stage whose `from` it has reached.
 * Warm costs nothing; power starts to go at HOT.
 */
export const STAGES = [
  { id: 'normal', name: 'Normal', from: -Infinity, color: '#4cd964' },
  { id: 'warm', name: 'Warm', from: 100, color: '#ffd23f' },
  { id: 'hot', name: 'Hot', from: 108, color: '#ff9a2e' },
  { id: 'overheating', name: 'Overheating', from: 116, color: '#ff3b30' },
  { id: 'critical', name: 'Critical', from: 124, color: '#ff1a1a' },
];

/** The scale the HUD bar covers. */
export const TEMP_MIN = 60;
export const TEMP_MAX = 135;

/** Power never falls below this, however hot: the car stays drivable. */
export const MIN_POWER = 0.68;

/**
 * Engine power at a temperature: a smooth curve through these points, flat at full
 * power up to the end of Warm.
 */
const POWER_CURVE = [
  [108, 1.00],   // start of Hot
  [116, 0.95],   // start of Overheating: a small loss so far
  [124, 0.85],   // start of Critical: noticeable
  [132, 0.72],   // deep in Critical: significant
  [140, MIN_POWER],
];

export function powerAt(temp) {
  if (temp <= POWER_CURVE[0][0]) return 1;
  for (let i = 1; i < POWER_CURVE.length; i++) {
    const [t1, p1] = POWER_CURVE[i];
    const [t0, p0] = POWER_CURVE[i - 1];
    if (temp <= t1) {
      const k = (temp - t0) / (t1 - t0);
      const e = k * k * (3 - 2 * k);           // smoothstep: no sudden steps
      return p0 + (p1 - p0) * e;
    }
  }
  return MIN_POWER;
}

export function stageAt(temp) {
  let stage = STAGES[0];
  for (const s of STAGES) if (temp >= s.from) stage = s;
  return stage;
}

/* How fast the temperature moves towards its target, as time constants in seconds. */
const TAU_HEAT = 34;
const TAU_COOL = 22;
const TAU_PIT_LANE = 20;
const TAU_PIT_BOX = 14;
/** What the pit lane and the box cool towards (fans and cooling packs in the box). */
const PIT_LANE_TARGET_OFFSET = -6;     // below the circuit's base
const PIT_BOX_TARGET = 70;
/** Speed, m/s, at which the airflow and the load count as "flat out". */
const FLAT_OUT = 88;

/** A fresh car on this circuit: warmed up, below the point where it costs anything. */
export function temperatureState(def) {
  const level = heatLevelOf(def);
  return {
    level,
    temp: level.base - 6,      // warmed up in the garage, not yet working
    target: level.base,
    intensity: 0,
    power: 1,
    stage: 'normal',
    peak: level.base - 6,
  };
}

/**
 * One physics step of one car.
 *
 * @param where  'track' | 'lane' (in the pit lane, moving) | 'box' (stopped in its box)
 * @param input  the controls this step, { throttle, brake }
 */
export function updateTemperature(t, dt, speed, input, where = 'track') {
  const level = t.level;
  const throttle = Math.max(0, Math.min(1, input?.throttle || 0));
  const brake = Math.max(0, Math.min(1, input?.brake || 0));
  const speedRatio = Math.min(1.15, Math.max(0, speed) / FLAT_OUT);

  // How hard the engine is working: throttle, weighted by speed (a car flat out at
  // 300 km/h is working far harder than one pulling away from a hairpin). Smoothed
  // over a second or so, so a single blip does not count as a stint.
  const work = throttle * (0.55 + 0.45 * speedRatio) * (1 - 0.5 * brake);
  t.intensity += (work - t.intensity) * Math.min(1, dt / 1.2);

  let tau;
  if (where === 'box') {
    t.target = PIT_BOX_TARGET;
    tau = TAU_PIT_BOX;
  } else if (where === 'lane') {
    t.target = level.base + PIT_LANE_TARGET_OFFSET;
    tau = TAU_PIT_LANE;
  } else {
    t.target = level.base + t.intensity * level.rise;
    tau = t.target > t.temp ? TAU_HEAT : TAU_COOL;
  }
  t.temp += (t.target - t.temp) * Math.min(1, dt / tau);
  t.power = powerAt(t.temp);
  t.stage = stageAt(t.temp).id;
  if (t.temp > t.peak) t.peak = t.temp;
  return t;
}

/**
 * How much an AI driver should back off to look after its engine: 0 when cool, rising
 * through Hot and Overheating. Used as a fraction of pace given up, plus lifting early
 * at the end of the straights - so the car really does cool rather than just suffer.
 */
export function aiCoolingEffort(temp) {
  if (temp <= 106) return 0;
  return Math.min(1, (temp - 106) / 16);
}
