---
title: The heist game
updated: 2026-12-23
status: in development
---

# The heist game

The heist is the next Ghostline: a new browser game in `web/arcade/src/heist`, built beside the released one. It has its own buildings, rules, pixel art, sound and training environment. The released Python game, its policy and the six fingerprinted source modules are untouched, and the earlier browser studio still opens at `classic.html`.

![An agent looks for a key in an office tower at night](../assets/screenshots/heist-watch.png)

*A frame from the game: a scripted agent plays a night at difficulty 3.*

![Six nights in different buildings, from difficulty 1 at the top left to 6 at the bottom right](../assets/screenshots/heist-nights.png)

*Six nights, from difficulty 1 at the top left to 6 at the bottom right. The colors come from the building's style.*

## What it is

You break into a building at night. Take the keys, open the vault, and reach a way out before morning.

- **Buildings** come from a seed. Rooms, corridors, doors, lamps and furniture are laid out to fit an outline that is rarely a rectangle, and every building is checked for a walkable way to each goal. There are six styles with 25 kinds of floor plan between them: an office tower, a neon entertainment block, a greenhouse, a cold-storage base, a foundry and a data fortress. Some nights have an event, such as building works, a party or a blackout, that changes which rooms are dark, crowded or open.
- **People** have a job, a route and a mood. Guards take breaks, talk, walk dogs and notice what is out of place: an open door, a dark lamp, a missing key. They search from the last place somebody saw you, and they do not know where you are otherwise.
- **Difficulty** is one slider from 1 to 6 in steps of 0.1. It changes how sharp, connected and stubborn the people are, the number of keys, and the time until morning, without jumps between settings.
- **Pictures and sound** are computed in the page. Characters, furniture, lighting, effects, ambience and music use no image or audio files.
- **Watch mode** lets an agent play the same building with the same rules. You can see only what it knows, follow a guard, change the speed, or take over.

## Play it locally

The game has no dependencies. With Node 22:

```bash
node web/arcade/build.mjs
python -m http.server 8000 --directory .web-build/arcade
```

Open `http://localhost:8000`. A link with `?b=3.4-K7QMZP` opens one building at one difficulty, and `&watch=1` starts it with the agent playing.

| Action | Keyboard | Gamepad |
|---|---|---|
| Move | `WASD` or arrows | Left stick |
| Sneak, held | `Shift`, `Ctrl` or `C` | Left shoulder, or a gentle push |
| Dash | `Space` | Bottom button |
| Interact, held for keys and the vault | `E`, `F` or `Enter` | Left button |
| Use a tool, choose another | `Q`, `X` | Right button, top button |
| Floor plan | `Tab` or `M` | Back |
| While watching: take control, speed, the agent's view, follow someone | `T`, `V`, `G`, `F` | |
| Pause, restart | `Esc` or `P`, `R` | Start |

A phone gets an on-screen stick and buttons.

## Test it

```bash
node --test web/arcade/tests/*.test.js            # the game, the page and the earlier studio
node web/arcade/src/heist/rl/check.mjs heist      # twelve promises of the training environment
python -m pytest -q tests/test_heist_env.py       # the Python side
```

The build itself fails when the first load of the game passes 256 KiB gzip. It is 228 KiB in this version, and the sound adds 47 KiB at the first key press. The earlier studio keeps its limit of 200 KiB.

Three tools help with tuning. Drawing needs `@napi-rs/canvas`, either installed in the project or in a folder that `GHOSTLINE_CANVAS` names.

```bash
node web/arcade/dev/measure.mjs --level gen --d 1,3,5 --n 20    # win rates of scripted players
node web/arcade/dev/plan.mjs plans.png '1:1,2:3,3:5'            # floor plans, as seed:difficulty
node web/arcade/tools/film.mjs out.mp4 script.mjs               # films the real game with its sound
```

How often scripted players get away, by difficulty, 24 generated buildings each on 23 December 2026 (`measure.mjs --level gen --n 24 --skills rusher,average`):

| Scripted player | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---:|---:|---:|---:|---:|---:|
| Runs past everyone | 58% | 63% | 58% | 33% | 29% | 13% |
| Ordinary player | 100% | 83% | 83% | 54% | 38% | 17% |

They only use what a player could see. They say how the slider behaves, not how often people win.

## Train an agent on it

An agent sees 621 numbers, all things a player could know, and presses the player's own buttons ten times a second. The rules run in Node; Python steps many games at once. The learner uses NumPy and needs neither PyTorch nor a graphics card. Install Ghostline as the [setup guide](setup.md) describes, have Node 22 on the path, and run:

```bash
python scripts/heist_quickstart.py                                          # look, act, train a minute, score
python scripts/heist_train.py --minutes 20 --out runs/heist                 # lessons get harder by themselves
python scripts/heist_eval.py walker careful runs/heist/policy.npz
python scripts/heist_benchmark.py                                           # speed on your machine
```

`gym.make("ghostline/Heist-v0", difficulty=3.4)` gives the Gymnasium version after `import ghostline.heist.gym_env`. The [training notes](../src/ghostline/heist/README.md) cover the actions, the observation, rewards, the lessons, fixed test buildings and replays.

## Where the code is

| Folder in `web/arcade/src/heist` | What it does |
|---|---|
| `contract.js` | Names, units and the shape of a level that every other folder agrees on |
| `level/` | Draws a building from a seed and a difficulty |
| `sim/` | The rules at 60 steps a second. The same building, options and input give the same night |
| `art/`, `render/` | Characters, furniture, light, effects and the camera |
| `audio/` | Steps, doors, voices, ambience and music |
| `rl/` | The training environment, scripted players and watch mode |
| `shell/` | Menus, the slider, input, the display and links |

The Python side is `src/ghostline/heist` with the four `scripts/heist_*.py`.

## Not finished

- In a browser the runner and everyone else are invisible: only the scarf, shadows and torch beams show. The cause is known. The linker in `build.mjs` keeps only the first name of an `export const` line that declares several, so the numbers that place each figure are lost.
- Four pieces of furniture have no drawing yet (`pond`, `boulder`, `turntable`, `hopper`) and show as crates. One test in `heist-art.test.js` fails because of it.
- The slider is still being tuned: running past everyone works too often at 1 to 3, guards are slow to react and attack, and 5 and 6 are hard for careful play.
- Nobody has yet tried it on a phone, with a real gamepad, or judged the sound by ear. It has been played with a keyboard and watched in one desktop browser.
- The Gymnasium class is tested against a stand-in for the library, not the real one.
- No trained agent ships with it. Watch mode plays scripted agents.
- The share picture and the [web deployment page](web-deployment.md) still describe the earlier studio.
