# Apex Grand Prix

A realistic Formula-style racing game that runs in your web browser.
Built from [Product_specification.md](Product_specification.md).

---

## How to play it

**Double-click `Play_Game.bat`.**

That's it. A small black window opens (that's the game's server — leave it open) and
the game appears in your browser. When you're finished, close the black window.

If nothing happens, you need Node.js installed once, from <https://nodejs.org> —
take the big green "LTS" button and accept all the defaults.

### Controls

| | 1 Player | 2 Players — Player 1 | 2 Players — Player 2 |
|---|---|---|---|
| Accelerate | ↑ | W | ↑ |
| Brake / reverse | ↓ | S | ↓ |
| Steer left | ← | A | ← |
| Steer right | → | D | → |
| Change camera | Shift | C | Shift |

In the menus: **arrow keys** to move, **Enter** to choose, **Esc** to go back.
**M** mutes the sound. Reverse engages after the car has come to a stop.

There are four camera views — back of car, cockpit, roof, and bird's-eye — and you
can switch between them at any time, including during a replay.

In two-player mode the screen splits **top and bottom** — player 1 above, player 2
below — and each half has its own camera, its own HUD and its own lighting.

### Steering sensitivity

Set it **in the game**, on the same screen where you pick your driver. Five levels,
from *Very calm* to *Very sharp*; *Normal* is the default. Use the arrow keys to move
onto a level and press Enter — the screen stays open so you can then pick your
driver. Your choice is remembered for the next race.

In two-player mode each player sets their own on their own screen, so one of you can
run *Very calm* while the other runs *Sharp*.

This only affects human players. The AI always gets the car's full steering response,
so no setting here can make the AI drive badly. If you want to change what the five
levels actually do, they are `STEERING_LEVELS` in `src/physics/vehicle.js`.

---

## What's in it right now

- **7 teams, 14 drivers**, exactly filling the 14-car grid. Whichever driver you
  pick is removed from the AI pool, so no AI car is ever your driver.
- **1 circuit**: Alpine Ring (Austria) — 2.87 km, 9 corners, 51 m of elevation
  change, 5 laps, about 4 minutes of racing.
- **Realistic physics**: engine torque curve through an 8-speed gearbox, aerodynamic
  drag, downforce, tyre slip angles, weight transfer, and a friction circle. No
  boosts, no scripted drifting, no slow-motion.
- **13 AI drivers** who follow a racing line, brake properly for corners, overtake,
  defend, occasionally overdrive a corner and spin, and recover afterwards.
- **Marshals**: any car that beaches itself against a barrier is returned to the
  track after a few seconds, so nobody is ever stranded for the rest of the race.
- **Slipstreaming** — tucking in behind another car really does reduce your drag.
  This is the honest way overtaking works, not a boost button.
- **Full HUD**: speedometer, gear, rev bar, lap counter, position, running lap time,
  best lap, mini-leaderboard with gaps, section mini-map, nearby-car warnings, and a
  top-speed flash.
- **Split-screen 2-player**, stacked top and bottom, each half with its own camera,
  its own HUD and its own steering sensitivity.
- **1-minute replay** of your best moments — spins, top speeds, overtakes, close
  battles and the finish — in the order they happened, with the HUD still up, ending
  on the final classification.
- **Results screen** with finishing positions, race time, fastest lap, average
  speed, top speed, overtakes and spins.
- **All sound synthesised in code** — engine note that tracks your rpm, tyre scrub,
  impacts, and a crowd that reacts. No music, as specified.

### Still to come

The other 8 circuits: Italy, Belgium, Spain, England, USA, Japan, Canada, Monaco.
Everything needed to build them already exists — see below.

---

## Things you might want to change

You don't need to be a programmer for any of these. Open the file in Notepad,
change the number, save, and reload the browser page.

| What | Where | Look for |
|---|---|---|
| Laps per race | `src/data/tracks.js` | `laps: 5` |
| How hard the AI push | `src/ai/aiDriver.js` | `basePace` |
| How forgiving the car is | `src/physics/vehicle.js` | `ASSIST_PRESETS.forgiving` |
| What the steering levels do | `src/physics/vehicle.js` | `STEERING_LEVELS` |
| Replay length | `src/replay/replayManager.js` | `REPLAY_DURATION` |
| Team names and colours | `src/data/teams.js` | `TEAMS` |
| Driver names | `src/data/teams.js` | `USE_FICTIONAL_NAMES` |

### A note on names

Your spec asks for real team and driver names (section 3) but also for no
real-world branding (section 14). Those pull in opposite directions, so:

- **All artwork is original.** Cars, helmets, team badges and driver portraits are
  all generated in code from colour palettes. Nothing is traced from, or copied
  from, any real car, logo or photograph.
- **The names are the spec's names**, as written.
- If you'd rather have invented names too, open `src/data/teams.js` and change
  `USE_FICTIONAL_NAMES` to `true`. Every team and driver has an original name ready
  to go; nothing else about the game changes.

### Making the car easier or harder to drive

In `src/physics/vehicle.js`:

```js
forgiving: { tractionControl: 0.95, steerAssist: 0.55, stabilityControl: 0.45 },
```

Lower numbers = more of a handful, more realistic, easier to spin. All three can go
down to `0` for the raw car. Traction control is the fraction of the grip left over
after cornering that the engine may use, so it can sit high without causing spins;
below about `0.5` you will start lighting up the rear wheels out of slow corners.

---

## Adding a circuit

A circuit is described the way real ones are measured: a run of straights and
corners. Add an entry to `TRACKS` in `src/data/tracks.js`:

```js
{
  id: 'italy',
  name: 'Velocità Park',
  country: 'Italy',
  difficulty: 2,
  laps: 5,
  width: 15,
  grip: 1.0,
  topSpeed: 94,
  scenery: { grass: '#4a7a3a', sky: '#9fd0ee', skyTop: '#4a8ccc', hills: '#3f6b34' },
  notes: 'Enormous straights and heavy braking.',
  segments: [
    { s: 900, g: 0.0 },      // a 900 m straight, flat
    { r: 40, a: 90 },        // a 90-degree right-hand corner of 40 m radius
    // ...
  ],
}
```

- `s` is a straight, in metres. `r`/`a` is a corner: radius in metres, angle in
  degrees. **Positive angle turns right, negative turns left.**
- `g` is the gradient (`0.05` = climbing 5%). Optional.
- The corner angles must add up to `+360` (a clockwise lap) or `-360`
  (anticlockwise).
- **You don't have to make the lap join up.** The builder solves that for you: it
  nudges the straight lengths and corner radii by the smallest amount that closes
  the loop exactly, and never touches your corner angles.

Then check your work:

```
node tools/checkTracks.mjs
```

It reports whether the lap closes, how long it is, the estimated lap time, and
whether five laps clear the 3-minute minimum from the spec.

---

## Checking everything still works

Test tools, all run from a terminal in this folder. Run them after any change.

```
node tools/checkPhysics.mjs      Car behaviour vs published real F1 figures
node tools/checkTracks.mjs       Circuit geometry, lap length, race duration
node tools/checkAI.mjs           One AI car alone: lap times, spins, off-track time
node tools/simulateRace.mjs      A full 14-car race, headlessly, in under a second
node tools/smokeTest.mjs         21 checks over the browser-side code
node tools/traceAI.mjs           Frame-by-frame trace of one AI car, for debugging
node tools/dumpTrack.mjs         A circuit section by section, against its speed profile
```

`checkPhysics` currently reports 0–100 km/h in 2.59 s (real F1: ~2.6 s), a 330 km/h
top speed, 55 m to stop from 200 km/h, and cornering grip rising from 2.2 g at
100 km/h to 4.2 g at 280 km/h as downforce builds — all in real F1 territory.

`checkAI` reports a solo AI lapping in 47.0 s with no spins and no time off the
track; `simulateRace` finishes a 14-car race in about 4:15 with the order well
shuffled from the grid.

There are also three browser test pages, which need the server running
(`node server.cjs`):

- `/tools/browserTest.html` — 9 checks using real WebGL
- `/tools/playthrough.html` — drives the actual game through the menus and races it
- `/tools/screenshot.html` — all four camera views side by side, for eyeballing
- `/tools/splitscreen.html` — the two-player split (add `?far=1` to put the players
  at opposite ends of the circuit, which is when lighting problems show up)
- `/tools/menu.html?screen=driver` — one menu screen on its own, for checking layout

---

## How the code is arranged

```
Play_Game.bat            double-click this to play
server.cjs               tiny local web server
index.html, styles.css   the page and the menu styling
vendor/                  three.js (the 3D library)

src/
  main.js                boots everything, runs the game loop, split-screen
  input.js               keyboard handling and the control scheme
  data/teams.js          7 teams, 14 drivers, colours
  data/tracks.js         circuit definitions
  track/trackGeometry.js segments -> centreline, racing line, speed profile
  track/trackMesh.js     the visible road, kerbs, barriers, terrain, scenery
  physics/vehicle.js     the car
  ai/aiDriver.js         the 13 AI drivers
  race/raceState.js      grid, laps, positions, contact, stats, replay recording
  replay/replayManager.js  the 1-minute highlight reel
  render/carModel.js     the cars, helmets, badges, portraits - all drawn in code
  render/cameras.js      the four camera views
  ui/hud.js              the in-race display
  ui/screens.js          menus and the results table
  audio/audio.js         all sound, synthesised
tools/                   the test scripts above
```

Two ideas do most of the work and are worth knowing about:

**The circuit builder solves for closure.** Where a lap ends up is a straightforward
linear function of its straight lengths and corner radii, so closing the loop is a
small least-squares problem rather than hours of hand-tuning coordinates.

**The AI drives the same car you do.** It has no extra grip and no rubber-banding.
It knows how fast each corner can be taken because the track pre-computes a speed
profile using the same physics constants as the car, then works backwards from every
corner to find its braking point.
