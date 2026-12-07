/**
 * Event times: when in the day the race is run.
 *
 * The menu shows `name` and `blurb`; everything else is the lighting recipe that
 * track/trackMesh.js (buildEnvironment) turns into a sky, fog and lights, and that
 * render/carModel.js reads to keep the cars visible after dark.
 *
 * Kept free of three.js so the menus and node tools can read it.
 */
export const EVENT_TIMES = [
  {
    id: 'day',
    name: 'Day',
    blurb: 'Bright daylight under a clear sky',
  },
  {
    id: 'evening',
    name: 'Evening',
    blurb: 'Sunset: an orange sky and long shadows',
  },
  {
    id: 'night',
    name: 'Night',
    blurb: 'Under floodlights, against a dark sky',
  },
];

export const DEFAULT_EVENT_TIME = 'day';

export function findEventTime(id) {
  return EVENT_TIMES.find((t) => t.id === id) || EVENT_TIMES[0];
}

/** A valid event time id from whatever was saved (or nothing). */
export function normaliseEventTime(id) {
  return findEventTime(id).id;
}
