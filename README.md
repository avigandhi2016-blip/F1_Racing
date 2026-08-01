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

### Players

The first thing the game asks is who is driving. Each person gets their own profile:
their steering setting, their best lap on every circuit, and their record of races,
wins, podiums and fastest laps. Pick yours, or choose **Add player** and type a name.

In a shared race you each pick your own, so your records stay separate.

Profiles are saved **on this computer only** — in the browser's own storage. There
are no passwords, no accounts to sign up for, and nothing is sent anywhere. To remove
someone, highlight them and press Delete twice.

Close the window and everyone is still there next time. Two things to know:

- The browser files saved players under the game's address, `http://127.0.0.1:5173`,
  so the game always uses that exact address. If something else on your computer is
  already using it, `Play_Game.bat` opens the game that is already running rather
  than moving to another address and losing sight of the saved players.
- In a private/incognito window the browser refuses to save anything. The game
  detects this and says so in an orange box on the who's-driving screen, instead of
  letting you build up a record that quietly disappears.

### The screen

The game runs at a fixed **640x360** internally and is scaled up to fill your window,
keeping 16:9 exactly. A bigger window makes it bigger, a smaller one makes it smaller,
and it is never stretched or squashed - any space left over is plain black, like the
bars either side of a widescreen film.

That is a requirement of the Poki games platform, and it has a nice side effect: the
game looks and plays identically on every screen, because everything - the 3D view, the
HUD, the menus, the touch controls - is laid out in the same 640x360 box.

### Controls

Up to **four people on one keyboard**. Each player has their own keys, their own part
of the screen, their own camera and their own HUD.

| | Player 1 | Player 2 | Player 3 | Player 4 |
|---|---|---|---|---|
| Accelerate | W | ↑ | T | I |
| Brake / reverse | S | ↓ | G | K |
| Steer left | A | ← | F | J |
| Steer right | D | → | H | L |
| Change camera | C | Shift | B | M |

**On your own you use the arrow keys and Shift**, not WASD — playing solo has not
changed. Players 3 and 4 only come alive when there is a car for them: player 3's keys
do nothing in a 1 or 2 player race, and player 4's do nothing in anything but a
4-player race.

In the menus: **arrow keys** to move, **Enter** to choose, **Esc** to go back.
**M** mutes the sound — except in a 4-player race, where M is player 4's camera key.
Reverse engages after the car has come to a stop.

There are four camera views — back of car, cockpit, roof, and bird's-eye — and you
can switch between them at any time, including during a replay.

### Sharing the screen

| Players | Layout |
|---|---|
| 2 | **Top and bottom** — P1 above, P2 below |
| 3 | **Three columns** — P1 left, P3 middle, P2 right |
| 4 | **Four quarters** — P4 top left, P1 top right, P3 bottom left, P2 bottom right |

Every pane is an exact share of the 640×360 stage, so no one's view can be clipped
whatever the window is doing, and each has its own lighting so nobody's half goes dark
when the cars get far apart. The HUD shrinks to suit the space: a quarter of the screen
drops the mini-map and the leaderboard and keeps position, lap, time and speed.

### Steering sensitivity

Set it **in the game**, on the same screen where you pick your driver. Five levels,
from *Very calm* to *Very sharp*; *Normal* is the default. Use the arrow keys to move
onto a level and press Enter — the screen stays open so you can then pick your
driver. Your choice is remembered for the next race.

Each level changes more than the steering rate. It also sets how much extra grip the
rear tyres get — so the car runs a little wide instead of snapping round — and how
hard it fights to recover once it does start to slide.

On **Normal and anything calmer, spinning takes a genuinely bad moment** rather than a
small mistake. It is still possible, and it should be: a big shove from another car,
or arriving somewhere far too fast, will still catch you out. It is just made much
harder. *Sharp* and *Very sharp* hand that safety net back in exchange for a car that
rotates on command, and *Very sharp* will bite.

Measured, not guessed: driven by a simulated player mashing keys at random in
traffic — far worse than anyone could really drive — *Normal* spins about a third as
often as *Very sharp*, and driving it normally does not spin it at all.

In a shared race each player sets their own on their own screen, so one of you can run
*Very calm* while another runs *Sharp*.

This only affects human players. The AI always gets the car's full steering response,
so no setting here can make the AI drive badly. If you want to change what the five
levels actually do, they are `STEERING_LEVELS` in `src/physics/vehicle.js`.

### Prize points and your own driver

Every time you finish **on the podium** you earn **5 prize points**. Every time your
team **wins a championship** you earn **25**. They are saved under your name and build
up across every race and every session — nothing resets them.

At **100 points** you win a prize: **a driver of your own**. The game offers it as soon
as you pick your name. Choose any of the seven teams, type a name, and you get a car on
the grid with your driver in it. Creating one spends the 100 points, so the next one
has to be earned all over again. You can say "not now" and keep the points.

Your driver is good for **one outing**:

- take them into a **single race**, and they are gone after that race
- take them into a **championship**, and they stay for **all nine rounds**, then go

They keep the grid at 14 cars — your driver takes a seat at the team you chose, and one
of that team's regular drivers sits that outing out. **The AI never drives your
driver**; it is only ever yours. The card appears on the team screen only while you
have one, and disappears by itself once it has been used.

### After the flag

The moment a race ends, before the results table, you get three seconds of:

- **"Congrats, you got on the podium!"** with confetti, if you finished in the top three
- **"Good Try. Keep on racing."** if you did not
- **"You are the Champions! Congrats"** with confetti, if your team has just won the
  championship

### The championship

After you pick who is playing, the game asks whether you want a **single race** or a
**championship**. A championship is all nine circuits raced in order, easiest first,
with points after every race.

Points go to the top ten finishers:

| 1st | 2nd | 3rd | 4th | 5th | 6th | 7th | 8th | 9th | 10th |
|---|---|---|---|---|---|---|---|---|---|
| 25 | 18 | 15 | 12 | 10 | 8 | 6 | 4 | 2 | 1 |

The fastest lap of the race is worth **one extra point**, but only if that driver also
finished in the top ten.

**A team's points are its two drivers' points added together, and the team with the
most points at the end of the nine races wins the championship.** There is a drivers'
title too — the single driver with the most points — and both are shown when the
season ends.

Every one of the 14 drivers scores, not just the ones you are driving. After each race
you get the points table: constructors first, drivers underneath, with a green `+25`
against whatever was just won.

You choose the race length once, at the start, and it applies to all nine rounds.
Three laps is the quick way through a whole season — about five minutes a race.

**The season is saved after every round.** Close the window in the middle of a
championship and it will offer to carry on from the next round when you come back,
with the points exactly as you left them. A round that has been raced cannot be
re-run, so the result stands — as it would in a real season.

---

## What's in it right now

- **7 teams, 14 drivers**, exactly filling the 14-car grid. Whichever driver you
  pick is removed from the AI pool, so no AI car is ever your driver — including a
  custom driver you have won, which only ever gets driven by you.
- **All 9 circuits**, ordered easiest to hardest:

  | # | Circuit | Country | Length | Character |
  |---|---|---|---|---|
  | 1 | Alpine Ring | Austria | 2.9 km | Short, three heavy braking zones, big elevation |
  | 2 | Velocita Park | Italy | 4.0 km | Enormous straights split by tight chicanes |
  | 3 | Ardennes Forest | Belgium | 3.4 km | A steep uphill sweeper and a long flat-out climb |
  | 4 | Catalan Circuit | Spain | 3.6 km | A long opening right, then a slow technical sector |
  | 5 | Northampton Fields | England | 3.4 km | Flowing, fast and open |
  | 6 | Lone Star Circuit | USA | 3.4 km | Blind uphill braking, esses, huge back straight |
  | 7 | Suzuka Highlands | Japan | 3.6 km | Six linked esses; rhythm is everything |
  | 8 | Ile Saint Circuit | Canada | 3.6 km | Stop-and-go, walls waiting at the last chicane |
  | 9 | Harbour Streets | Monaco | 1.8 km | Narrow, walled, slower than anywhere else |
- **Practice**: one lap with the circuit to yourself, no other cars. Best way to
  learn a new circuit before racing it.
- **Race length**: 3, 5, 7 or 10 laps. All except the 5-lap race include a compulsory
  pit stop — lap 2 of 3, lap 6 of 7, or lap 5 of 10 — where the crew take all four
  wheels off and put fresh ones on. Tyres lose a little grip as they age, so the new
  set is worth the time the stop costs. The stop itself is driven for you.
- **Championship**: all nine circuits in order, points after every race. See below.
- **Realistic physics**: engine torque curve through an 8-speed gearbox, aerodynamic
  drag, downforce, tyre slip angles, weight transfer, and a friction circle. No
  boosts, no scripted drifting, no slow-motion.
- **13 AI drivers** who follow a racing line, brake properly for corners, overtake,
  defend, occasionally overdrive a corner and spin, and recover afterwards.
- **Marshals**: any car that beaches itself against a barrier is returned to the
  track after 1.82 seconds, so nobody is ever stranded. They only ever lift a car
  that is genuinely stuck, never one that is merely going slowly.
- **Slipstreaming** — tucking in behind another car really does reduce your drag.
  This is the honest way overtaking works, not a boost button.
- **Full HUD**: speedometer, gear, rev bar, lap counter, position, running lap time,
  best lap, mini-leaderboard with gaps, section mini-map, nearby-car warnings, and a
  top-speed flash. Race messages — overtakes, the pit lane, the marshals — arrive as
  a small feed down the left-hand side, deliberately clear of the view ahead. Only
  the start and the chequered flag get the middle of the screen.
- **Up to four players on one keyboard** - stacked for two, three columns for three,
  four quarters for four. Each pane has its own camera, its own HUD and its own
  steering sensitivity.
- **1-minute replay** of your best moments — spins, top speeds, overtakes, close
  battles and the finish — in the order they happened, with the HUD still up, ending
  on the final classification.
- **Results screen** with finishing positions, race time, fastest lap, average
  speed, top speed, overtakes and spins.
- **All sound synthesised in code** — engine note that tracks your rpm, tyre scrub,
  impacts, and a crowd that reacts. No music, as specified.

---

## Things you might want to change

You don't need to be a programmer for any of these. Open the file in Notepad,
change the number, save, and reload the browser page.

| What | Where | Look for |
|---|---|---|
| The fixed resolution | `src/ui/layout.js` | `STAGE_W`, `STAGE_H` |
| Race lengths and pit laps | `src/race/raceState.js` | `RACE_LENGTHS` |
| Championship points | `src/championship.js` | `POINTS` |
| What a podium and a title pay | `src/profiles.js` | `PODIUM_POINTS`, `TITLE_POINTS` |
| What a custom driver costs | `src/profiles.js` | `PRIZE_COST` |
| How long the after-race message stays | `src/ui/screens.js` | `CELEBRATION_SECONDS` |
| Which circuits a season uses | `src/championship.js` | `CALENDAR` |
| How fast the marshals arrive | `src/race/raceState.js` | `STRANDED_SECONDS` |
| How long a pit stop takes | `src/track/trackGeometry.js` | `stopSeconds` |
| How fast tyres wear | `src/race/raceState.js` | `TYRE_WEAR_PER_LAP` |
| How hard the AI push | `src/ai/aiDriver.js` | `basePace` |
| How forgiving the car is | `src/physics/vehicle.js` | `ASSIST_PRESETS.forgiving` |
| What the steering levels do | `src/physics/vehicle.js` | `STEERING_LEVELS` |
| Replay length | `src/replay/replayManager.js` | `REPLAY_DURATION` |
| Where profiles are stored | `src/profiles.js` | `STORAGE_KEY` |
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
  nudges the straight lengths, the corner radii, and — only if those are not enough —
  the corner angles, by the smallest amount that closes the loop exactly. The angles
  are held to their original total, so a clockwise lap stays a clockwise lap.
- Chicanes and esses are easiest written as balanced pairs — `{ r: 34, a: 60 }`
  followed by `{ r: 34, a: -60 }`. They cancel out, so you can drop one into a
  straight without upsetting the total.

Then check your work:

```
node tools/checkTracks.mjs
```

It reports whether the lap closes, how long it is, the estimated lap time, and
whether five laps clear the 3-minute minimum from the spec — for every circuit at
once. Then check that the AI can actually drive it, and that a full race runs
cleanly:

```
node tools/checkAI.mjs japan
node tools/simulateRace.mjs japan
```


---

## Checking everything still works

Test tools, all run from a terminal in this folder. Run them after any change.

```
node tools/checkPhysics.mjs      Car behaviour vs published real F1 figures
node tools/checkTracks.mjs       Circuit geometry, lap length, race duration
node tools/checkAI.mjs           One AI car alone: lap times, spins, off-track time
node tools/simulateRace.mjs      A full 14-car race, headlessly, in under a second
                                 (add a circuit and a lap count: "spain 3")
node tools/simulateSeason.mjs    A whole 9-race championship, points and all
                                 (add a lap count: "3", "5", "7" or "10")
node tools/smokeTest.mjs         51 checks over the browser-side code
node tools/checkPlayerFeel.mjs   How the car behaves on a keyboard, per steering level
                                 (add "beginner" to drive it badly on purpose)
node tools/traceAI.mjs           Frame-by-frame trace of one AI car, for debugging
node tools/dumpTrack.mjs         A circuit section by section, against its speed profile
```

`checkPhysics` currently reports 0–100 km/h in 2.59 s (real F1: ~2.6 s), a 330 km/h
top speed, 55 m to stop from 200 km/h, and cornering grip rising from 2.2 g at
100 km/h to 4.2 g at 280 km/h as downforce builds — all in real F1 territory.

`checkAI` reports a solo AI lapping in 47.0 s with no spins and no time off the
track; `simulateRace` finishes a 14-car race in about 4:15 with the order well
shuffled from the grid.

`simulateSeason` races all nine rounds and then checks the points add up exactly, that
every car finished every race, and that the saved season reloads identically. A 3-lap
season takes about 16 seconds.

There are also browser test pages, which need the server running (`node server.cjs`).
Run them from a terminal with:

```
node tools/runBrowserTest.mjs overflow
node tools/runBrowserTest.mjs multiFlow
node tools/runBrowserTest.mjs multiFlow --query p=3
node tools/runBrowserTest.mjs championshipFlow
node tools/runBrowserTest.mjs mobileFlow
node tools/runBrowserTest.mjs prizeFlow
node tools/runBrowserTest.mjs prizeFlow --query event=season
node tools/runBrowserTest.mjs prizeFlow --query device=mobile
node tools/runBrowserTest.mjs playthrough --timeout 600
node tools/runBrowserTest.mjs browserTest
```

That drives a real Chrome and waits for the page to say it has finished. Running these
pages with `chrome --headless --dump-dom` instead prints the page part-way through and
makes a long test look as though it stopped early — which is exactly what it did.

- `/tools/browserTest.html` — 9 checks using real WebGL
- `/tools/overflow.html` — loads every menu and measures it against the 640×360 stage.
  A screen needing 400 px of height has 40 px of itself off the bottom where nobody
  can reach it, and this is what catches that
- `/tools/championshipFlow.html` — starts a championship in the real game and checks
  round 1 is on the grid, saved, and pitting on the right lap. Takes about 6 seconds
- `/tools/multiFlow.html` — takes the real game into a 3 or 4 player race and checks
  each player is looking at the right part of the screen and that each set of keys
  drives only its own car
- `/tools/mobileFlow.html` — works the on-screen controls with real touch events and
  checks the car responds and the HUD stays clear of them
- `/tools/prizeFlow.html` — the whole prize story: earn 100 points, build a driver,
  race it, see the confetti, and find it used up afterwards. Add `?event=season` for
  the championship version, `?device=mobile` to run it on the touch controls
- `/tools/playthrough.html` — drives the actual game through the menus and races it
- `/tools/screenshot.html` — all four camera views side by side, for eyeballing
- `/tools/splitscreen.html` — the shared-screen layouts (add `?p=3` or `?p=4`, and
  `?far=1` to put two players at opposite ends of the circuit, which is when lighting
  problems show up)
- `/tools/menu.html?screen=driver` — one menu screen on its own (also `title`,
  `track`, `profiles`, `profiles-empty`, `profiles-blocked`, `event`, `event-saved`,
  `season`, `standings`, `champion`, `prize`, `driver-custom`, `celebrate-podium`,
  `celebrate-try`, `celebrate-champion`)
- `/tools/persistence.html?step=write` — proves saved players survive the window
  closing. Open it with `?step=write`, close the browser completely, reopen it with
  `?step=read`, and it checks everything the first window saved is still there.
  `?step=clear` removes the test players again.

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
  profiles.js            who is playing: names, settings, best laps, records
  championship.js        the nine-race season, points and standings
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
  ui/layout.js           the fixed 640x360 stage, and the split-screen panes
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
