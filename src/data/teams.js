/**
 * Teams & drivers (Product Spec section 3).
 *
 * There are exactly 22 drivers across 11 teams, which is exactly the 22-car grid,
 * so "AI never uses a player's driver" falls out naturally: whichever driver a
 * player picks is simply removed from the AI pool.
 *
 * All visual assets (car shapes, logos, portraits) are generated in code from the
 * `livery` description below - nothing is traced from or copied off a real car.
 *
 * Set USE_FICTIONAL_NAMES to true to swap every team/driver name for an original
 * one (spec section 14, "no real-world branding"). Names are the only thing that
 * changes; colours, liveries and handling stay identical.
 */
export const USE_FICTIONAL_NAMES = false;

export const TEAMS = [
  {
    id: 'mercedes',
    name: 'Mercedes',
    alias: 'Argent Motorsport',
    short: 'MER',
    primary: '#00d7b6',
    secondary: '#c8ccd0',
    accent: '#0b1416',
    // Livery hints for the procedural car builder / logo:
    livery: { pattern: 'stripe', logo: 'star' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 2.92,
    drivers: [
      { id: 'russell', name: 'George Russell', alias: 'Gareth Ruskin', code: 'RUS', number: 63, skill: 0.95, aggression: 0.62, consistency: 0.90, helmet: 'chevron' },
      { id: 'antonelli', name: 'Kimi Antonelli', alias: 'Kimi Anselmo', code: 'ANT', number: 12, skill: 0.88, aggression: 0.70, consistency: 0.78, helmet: 'flame' },
    ],
  },
  {
    id: 'ferrari',
    name: 'Ferrari',
    alias: 'Scuderia Rossa',
    short: 'FER',
    primary: '#e8002d',
    secondary: '#ffe600',
    accent: '#2b0207',
    livery: { pattern: 'solid', logo: 'shield' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 3.50,
    drivers: [
      { id: 'leclerc', name: 'Charles Leclerc', alias: 'Camille Leclos', code: 'LEC', number: 16, skill: 0.97, aggression: 0.66, consistency: 0.88, helmet: 'split' },
      { id: 'hamilton', name: 'Lewis Hamilton', alias: 'Louis Hampton', code: 'HAM', number: 44, skill: 0.96, aggression: 0.64, consistency: 0.93, helmet: 'crown' },
    ],
  },
  {
    id: 'mclaren',
    name: 'McLaren',
    alias: 'Papaya Racing',
    short: 'MCL',
    primary: '#ff8000',
    secondary: '#0b1a2b',
    accent: '#00e0ff',
    livery: { pattern: 'wave', logo: 'swoosh' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 3.55,
    drivers: [
      { id: 'norris', name: 'Lando Norris', alias: 'Landon Norrie', code: 'NOR', number: 4, skill: 0.97, aggression: 0.68, consistency: 0.89, helmet: 'dots' },
      { id: 'piastri', name: 'Oscar Piastri', alias: 'Oskar Piasto', code: 'PIA', number: 81, skill: 0.96, aggression: 0.60, consistency: 0.92, helmet: 'chevron' },
    ],
  },
  {
    id: 'redbull',
    name: 'Red Bull',
    alias: 'Volt Energy',
    short: 'RBR',
    primary: '#1b2a6b',
    secondary: '#e8002d',
    accent: '#ffd000',
    livery: { pattern: 'diagonal', logo: 'bolt' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 3.08,
    drivers: [
      { id: 'verstappen', name: 'Max Verstappen', alias: 'Marek Verhoeven', code: 'VER', number: 1, skill: 1.0, aggression: 0.82, consistency: 0.95, helmet: 'flame' },
      { id: 'hadjar', name: 'Isack Hadjar', alias: 'Ishan Hadar', code: 'HAD', number: 6, skill: 0.86, aggression: 0.72, consistency: 0.74, helmet: 'split' },
    ],
  },
  {
    id: 'racingbull',
    name: 'Racing Bull',
    alias: 'Volt Junior',
    short: 'RBL',
    primary: '#6692ff',
    secondary: '#ffffff',
    accent: '#e8002d',
    livery: { pattern: 'diagonal', logo: 'bolt' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 2.50,
    drivers: [
      { id: 'lawson', name: 'Liam Lawson', alias: 'Logan Lawton', code: 'LAW', number: 30, skill: 0.85, aggression: 0.74, consistency: 0.76, helmet: 'dots' },
      { id: 'lindblad', name: 'Arvid Lindblad', alias: 'Arvid Lindby', code: 'LIN', number: 40, skill: 0.83, aggression: 0.70, consistency: 0.72, helmet: 'chevron' },
    ],
  },
  {
    id: 'alpine',
    name: 'Alpine',
    alias: 'Azure Alpine',
    short: 'ALP',
    primary: '#0093cc',
    secondary: '#ff4fa0',
    accent: '#0b1420',
    livery: { pattern: 'stripe', logo: 'peak' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 2.92,
    drivers: [
      { id: 'gasly', name: 'Pierre Gasly', alias: 'Pierre Gaslin', code: 'GAS', number: 10, skill: 0.87, aggression: 0.68, consistency: 0.82, helmet: 'split' },
      { id: 'colapinto', name: 'Franco Colapinto', alias: 'Franco Colante', code: 'COL', number: 43, skill: 0.82, aggression: 0.76, consistency: 0.70, helmet: 'flame' },
    ],
  },
  {
    id: 'haas',
    name: 'Haas',
    alias: 'Ridgeline Racing',
    short: 'HAA',
    primary: '#b6babd',
    secondary: '#e8002d',
    accent: '#14181c',
    livery: { pattern: 'wave', logo: 'ridge' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 3.08,
    drivers: [
      { id: 'ocon', name: 'Esteban Ocon', alias: 'Etienne Ocone', code: 'OCO', number: 31, skill: 0.86, aggression: 0.66, consistency: 0.84, helmet: 'crown' },
      { id: 'bearman', name: 'Oliver Bearman', alias: 'Oliver Barrow', code: 'BEA', number: 87, skill: 0.84, aggression: 0.71, consistency: 0.75, helmet: 'dots' },
    ],
  },
  {
    id: 'astonmartin',
    // Shown by its title sponsor, as requested: the Aston Martin Aramco team.
    name: 'Aramco',
    alias: 'Emerald Racing',
    short: 'AMR',
    primary: '#00594f',     // British racing green
    secondary: '#cedc00',   // lime
    accent: '#04201c',
    livery: { pattern: 'stripe', logo: 'wings' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 5.13,
    drivers: [
      { id: 'alonso', name: 'Fernando Alonso', alias: 'Fernan Alonzo', code: 'ALO', number: 14, skill: 0.93, aggression: 0.70, consistency: 0.92, helmet: 'crown' },
      { id: 'stroll', name: 'Lance Stroll', alias: 'Lance Strand', code: 'STR', number: 18, skill: 0.82, aggression: 0.64, consistency: 0.74, helmet: 'split' },
    ],
  },
  {
    id: 'williams',
    name: 'Williams',
    alias: 'Grove Racing',
    short: 'WIL',
    primary: '#1250c8',     // Williams blue
    secondary: '#00b4ff',
    accent: '#061633',
    livery: { pattern: 'wave', logo: 'wmark' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 4.86,
    drivers: [
      { id: 'albon', name: 'Alexander Albon', alias: 'Alex Albury', code: 'ALB', number: 23, skill: 0.89, aggression: 0.62, consistency: 0.87, helmet: 'dots' },
      { id: 'sainz', name: 'Carlos Sainz', alias: 'Carlos Sanz', code: 'SAI', number: 55, skill: 0.91, aggression: 0.66, consistency: 0.89, helmet: 'chevron' },
    ],
  },
  {
    id: 'cadillac',
    name: 'Cadillac',
    alias: 'Vanguard Racing',
    short: 'CAD',
    primary: '#16171a',     // gloss black
    secondary: '#f4f4f4',   // white
    accent: '#b9bec6',      // metallic silver
    livery: { pattern: 'stripe', logo: 'crest' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 4.80,
    // No car numbers are shown for this team (number: null).
    drivers: [
      { id: 'perez', name: 'Sergio Pérez', alias: 'Sergio Perales', code: 'PER', number: null, skill: 0.88, aggression: 0.66, consistency: 0.84, helmet: 'flame' },
      { id: 'bottas', name: 'Valtteri Bottas', alias: 'Valtteri Botter', code: 'BOT', number: null, skill: 0.87, aggression: 0.58, consistency: 0.88, helmet: 'chevron' },
    ],
  },
  {
    id: 'audi',
    name: 'Audi',
    alias: 'Quattro Werks',
    short: 'AUD',
    primary: '#8c9198',     // titanium grey
    secondary: '#e10600',   // red
    accent: '#111316',      // black
    livery: { pattern: 'diagonal', logo: 'blades' },
    // Average seconds the crew take over a stop, stationary. See pitStrategy.js.
    pitStopSeconds: 3.90,
    // No car numbers are shown for this team (number: null).
    drivers: [
      { id: 'hulkenberg', name: 'Nico Hülkenberg', alias: 'Nico Holberg', code: 'HUL', number: null, skill: 0.87, aggression: 0.62, consistency: 0.87, helmet: 'split' },
      { id: 'bortoleto', name: 'Gabriel Bortoleto', alias: 'Gabriel Bortello', code: 'BOR', number: null, skill: 0.84, aggression: 0.68, consistency: 0.76, helmet: 'dots' },
    ],
  },
];

/** Display name honouring the fictional-names toggle. */
export function teamName(team) {
  return USE_FICTIONAL_NAMES ? team.alias : team.name;
}
export function driverName(driver) {
  return USE_FICTIONAL_NAMES ? driver.alias : driver.name;
}

/** Flat list of all 22 entries: { team, driver } pairs, in team order. */
export function allEntries() {
  const out = [];
  for (const team of TEAMS) {
    for (const driver of team.drivers) out.push({ team, driver });
  }
  return out;
}

export function findTeam(teamId) {
  return TEAMS.find((t) => t.id === teamId) || null;
}

export function findEntry(driverId) {
  return allEntries().find((e) => e.driver.id === driverId) || null;
}

/* ---------------------------- custom drivers ---------------------------- */

/**
 * Turns a saved custom driver into a driver the game can actually field.
 *
 * A custom driver is a prize, so it is quick - but not the quickest car on the grid.
 * Beating Verstappen still has to be earned.
 *
 * @param custom { id, name, teamId } as stored on a profile
 * @returns { team, driver } or null if the team no longer exists
 */
export function customEntry(custom) {
  if (!custom) return null;
  const team = findTeam(custom.teamId);
  if (!team) return null;
  const name = String(custom.name || 'Custom').slice(0, 14);
  return {
    team,
    driver: {
      id: custom.id,
      name,
      alias: name,                 // an invented name either way
      code: driverCode(name),
      number: 0,                   // nobody else runs 0
      skill: 0.94,
      aggression: 0.66,
      consistency: 0.88,
      helmet: 'crown',
      custom: true,
    },
  };
}

/** Three letters for the timing screens, the way a real driver code is made. */
export function driverCode(name) {
  const letters = String(name).toUpperCase().replace(/[^A-Z]/g, '');
  if (letters.length >= 3) return letters.slice(0, 3);
  return (letters + 'XXX').slice(0, 3);
}

/**
 * The 22 entries for a race, with any custom drivers put in.
 *
 * The grid stays at 22: a custom driver takes a seat at their team rather than
 * being added on the end, so one of that team's regulars sits this one out. The
 * regular who is dropped is the slower of the two, and never one a player is
 * already driving.
 *
 * @param customs  [{ id, name, teamId }] - at most one per player
 * @param claimed  driver ids the players have picked from the regular field
 */
export function fieldWithCustoms(customs = [], claimed = []) {
  const entries = allEntries();
  for (const custom of customs) {
    const entry = customEntry(custom);
    if (!entry) continue;

    const seats = entries
      .filter((e) => e.team.id === entry.team.id && !e.driver.custom
        && !claimed.includes(e.driver.id))
      .sort((a, b) => a.driver.skill - b.driver.skill);

    // No spare seat at that team (both regulars are being driven by players), so the
    // custom driver joins as an extra car rather than pushing somebody out.
    const dropped = seats[0];
    if (dropped) entries.splice(entries.indexOf(dropped), 1, entry);
    else entries.push(entry);
  }
  return entries;
}
