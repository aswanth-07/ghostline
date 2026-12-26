---
title: The heist game
updated: 2026-12-26
status: live
---

# The heist game

The heist is the game at the front door of [ghostline-rho.vercel.app](https://ghostline-rho.vercel.app): one player, one building, one night. It lives in `web/arcade/src/heist`, beside the released game, with its own buildings, rules, pixel art, sound and training environment. The released Python game, its policy and the six fingerprinted source modules are untouched, and the earlier browser studio still opens at `classic.html`.

![An agent runs into two guards in a neon club at night](../assets/screenshots/heist-watch.png)

*A frame from the game: an agent plays a night at difficulty 3.*

![Six nights in different buildings, from difficulty 1 at the top left to 6 at the bottom right](../assets/screenshots/heist-nights.png)

*Six nights, from difficulty 1 at the top left to 6 at the bottom right. The colors come from the building's style.*

## What it is

You break into a building at night. Take the keys, open the vault, and reach a way out before morning.

- **Buildings** come from a seed. Rooms, corridors, doors, lamps and furniture are laid out to fit an outline that is rarely a rectangle, and every building is checked for a walkable way to each goal. There are six styles with 25 kinds of floor plan between them: an office tower, a neon entertainment block, a greenhouse, a cold-storage base, a foundry and a data fortress. Some nights have an event, such as building works, a party or a blackout, that changes which rooms are dark, crowded or open.
- **People** have a job, a route and a mood. Guards take breaks, talk, walk dogs and notice what is out of place: an open door, a dark lamp, a missing key. They search from the last place somebody saw you, and they do not know where you are otherwise.
- **Ways out** are steel doors with a lamp for each key and a sign that is red while they are shut. Touching an open one ends the night, and then you see the getaway: the keys go in, the bolts draw back and a ride for that kind of door takes you off, with whoever was behind you banging on it. A fresh press skips it.
- **Difficulty** is one slider from 1 to 6 in steps of 0.1. It changes how sharp, connected and stubborn the people are, the number of keys, and the time until morning, without jumps between settings.
- **Pictures and sound** are computed in the page. Characters, furniture, lighting, effects, ambience and music use no image or audio files.
- **Watch mode** lets an agent play the same building with the same rules. It opens with Scout, and its name leads to four others: see [the agents](#the-agents-you-can-watch). You can see only what it knows, follow a guard, change the speed, or take over.

## Play it locally

The game has no dependencies. With Node 22:

```bash
node web/arcade/build.mjs
python -m http.server 8000 --directory .web-build/arcade
```

Open `http://localhost:8000`. A link with `?b=3.4-K7QMZP` opens one building at one difficulty, and `&watch=1` starts it with an agent playing.

## Controls

| | Keyboard and mouse | Gamepad | Touch |
|---|---|---|---|
| Move | `WASD` or arrows | left stick | thumb on the left half |
| Sneak | hold `Shift`, `Ctrl` or `C` | hold the left trigger or shoulder, or tilt gently | small tilt |
| Dash, slip a blow | `Space` | A | Dash |
| Strike: shove, baton or stun gun | `F`, `J` or left click | right trigger or shoulder | Hit |
| Use, take, hide | hold `E` or `Enter` | X | Use |
| Throw or place a tool | `Q` or right click | B | Tool |
| Next tool | `X`, wheel, `1` to `5` | Y | tap the tool |
| Floor plan | `Tab` or `M` | View | Map |
| Pause | `Esc` or `P` | Menu | Pause |

While watching, `T` takes over, `V` changes the speed, `G` switches to what the agent sees and `F` follows someone. `R` starts the night again.

Tools are a coin people go and look at, a phone that rings a moment later, a pulse that kills lamps, cameras and drones, smoke that nobody but dogs and drones sees through, and glue that trips whoever runs into it, you included.

Weapons come from the building. With empty hands a strike is a shove: it floors somebody who is off balance, asleep or unaware, and it meets a swing. A baton reaches further and also meets a lunge, for four blows. A stun gun drops somebody across a room, for one to three darts, and the whole floor hears it. Floor a guard and you can walk over what they dropped to take it. Somebody steady who faces you will block, and a sharp guard steps out of the way of a stun gun.

A few things worth knowing:

- The marked way leads to the next thing to do: the nearest key, the vault or the way out. It turns red where somebody is looking, so wait or go round. A round badge with feet is somebody you hear through a wall. A red figure marked "Last seen" is where the guards think you are.
- Light matters more than distance. In a dark room a guard can walk right past you.
- Sneaking while you work on a vault takes 1.7 times as long and is nearly silent. Once they know you are there it takes twice as long.
- The vault has nerves. Working fast shakes it, and the dial over it climbs to red in 2.4 to 5.4 seconds, sooner at a higher difficulty. Then it calls for help. Quiet work lets it settle, so mix the two.
- From behind you can pick a pocket: hold use for a coin or a phone, or for a guard's radio once you have no patch left to put them to sleep. Most guards then have to walk over and tell a colleague.
- Somebody asleep has a baton or a stun gun you can take. They wake up without it.
- People you put to sleep lie where they fall until they wake, and whoever finds them raises the alarm. While you drag somebody, every place that takes them glows pink and the marked way leads to the nearest:
  - a locker, wardrobe or curtain is quiet and shut, and adds 22 seconds of sleep
  - a skip, laundry cart, trunk or soil bin rustles, takes two, or one and you, and adds 28 seconds
  - a laundry chute is loud, and adds 55 seconds and the walk back from the front door
  - a sofa, bench or chair adds only 8 seconds, but from a distance they look like somebody having a nap
- Guards keep half an eye on one another. After 62 seconds at difficulty 1, down to 28 at 6, a guard goes to look for a colleague nobody has heard from, starting where that colleague was meant to be. They look in the hiding places nearby.
- Shove somebody who is off balance into an open skip or a chute and in they go, head first.
- Running about adds up. Three loud things in a short while and somebody reports it, even if nobody saw you.
- One missing key is odd. A missing key and a stranger is an alarm.
- Every attack shows on the floor before it lands: a wedge for a swing, a lane for a lunge or a leaping dog, a line for a stun dart. It fills until the blow falls. Dash out of it, or straight through it: nothing can hit you for the first fifth of a second.
- Red marks cost a heart. Blue marks are darts, which only slow your legs.
- Guards run a little faster than you walk, so walking away does not work. Doors, corners, lockers, ducts and the pulse do.
- Hearts come back while nobody sees or hunts you, fastest inside a locker.
- A locker hides you only while nobody knows. A guard who saw you climb in comes over, takes the handle and pulls you out, for a heart. Staff who saw you run and tell a guard, once, and that guard comes. Press in the moment the door gives and you push past, for two dashes of energy; press too soon and they hold it shut.
- Hit a shut locker (Strike, with nobody in reach) and it slams: a guard who has lost you goes to look in it. Coins and ringing phones draw alarmed guards too. The same guard believes each trick less every time.
- Near people, a hiding place you can use wears a green edge. One where you were found wears a red edge and stays no use for 16 to 52 seconds, longer at a higher difficulty. Whoever found you looks in more of them for the rest of the night.
- An alarm calms down after 10 to 15 quiet seconds, until the vault is open.

## The agents you can watch

All five play the same buildings by the same rules, press the player's own buttons, and lose the same hearts. They differ in what they are told and in how they came to play.

| Agent | How it came to play | What it is told |
|---|---|---|
| **Scout**, who opens watch mode | took lessons from scripts that were told no more than it is, then practised for 30 million moves | nothing but what it can see, hear and feel right now, 840 numbers. Not where a key, the vault or a way out is, not the way there, not what the building looks like. How many keys the vault wants it reads off the vault. Whatever has left its sight it has to remember, in a memory of its own |
| **Prodigy** | copied a scripted player first, then practised for 21 million moves | 752 numbers: the walking route and the distance to the keys, the vault and the way out, as a player sees them marked on screen, and what the game remembers for it: who was last seen where, and which lockers it has just left. People and cameras only in plain sight |
| **Expert**, **Careful** and **Bold** | written by hand | the way, and people only once seen or heard |

They were scored on the same 300 nights, 50 at each setting, in buildings none of them had seen (`rl/nights.mjs`, buildings from 700,000 up, 26 December 2026):

| Got away, of 50 | 1 | 2 | 3 | 4 | 5 | 6 | of 300 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Scout | 49 | 50 | 47 | 41 | 26 | 8 | 221 |
| Prodigy | 49 | 44 | 40 | 18 | 18 | 4 | 173 |
| Expert | 50 | 44 | 30 | 15 | 4 | 0 | 143 |

With 50 nights a cell can be off by 7 either way.

Scout opens watch mode because it gets away most often and is the only one that uses everything in the game: 7 to 9 tools a night, 2 to 3 people put to sleep, and 2 to 5 weapons taken. It is not a quiet player. It is made out 3 to 7 times a night, strikes far more often than it needs to, and hides less than once a night. Prodigy is the sneaky one. It hides 3 to 6 times a night, but it learned before the fights and tools it now has around it and uses neither.

## Difficulty

One slider from 1.0 to 6.0 in steps of 0.1. Every rule that gets harder reads its own curve through `dial()` in `contract.js`, and whole things (a guard, a key) come and go by seeded chance, so no value is a cliff. The number of people in a building hardly changes. What changes is how far they see, how fast they react, how they talk to each other and how long they look.

`node web/arcade/dev/measure.mjs --level gen --n 40` plays whole nights with four scripted players and prints how often each gets out. Use it after any change to `sim/tuning.js`.

## Buildings

`generateLevel(seed, difficulty, theme)` returns plain data: walls as closed loops at any angle, rooms, doors, furniture, lamps, and the spots people have a reason to visit. No tiles. There are six styles (skyline, neon, greenhouse, cryo, foundry, core), each with several floor plans, and three nights in four have something going on: builders, a party, a power fault, cleaning, a delivery or a late shift. The seed picks the style unless you name one.

A seed gives the same building in every browser. The code that draws buildings never draws a random number inside a sort, and it takes sines, angles and distances from `level/exact.js`, which only adds, subtracts, multiplies, divides and takes square roots. A test keeps it that way. Buildings made by Chrome's engine and by Safari's were compared piece by piece; Firefox was not tried.

`freshSeed(random, recent)` picks a seed whose building differs from the last few, so the dice never deal the same place twice in a row. `node web/arcade/dev/plan.mjs out.png '42:3,43:3:cryo'` draws floor plans.

## Links

- `/?b=3.0-00005A` opens one building at one difficulty. Add `&watch=1` to watch an agent there, or `&watch=trained` (Prodigy), `skilled` (Expert), `careful` or `rusher` (Bold) to say which one.
- `&fps=1` shows how smoothly it runs over the last ten seconds. The same numbers are in `ghostline.frames` in the browser console, and `ghostline.meter.clear()` starts over. The game lowers its own sharpness on a slow screen; `quality` says when it did.
- Links made for the earlier studio (`map`, `level`, `seed`, `mode`, `layout`, `embed`, `autoplay`, `debug`) open it at `classic.html`, where the released policy and the benchmark layouts still run.

## Test it

```bash
node --test web/arcade/tests/*.test.js            # the game, the page and the earlier studio
node web/arcade/src/heist/rl/check.mjs heist      # seventeen promises of the training environment
python -m pytest -q tests/test_heist_env.py       # the Python side
```

The game is five script files. `heist` is the first load, and the build fails when it passes 256 KiB gzip; it is 254.8 KiB in this version. `heist-mind` holds the agents, the marks that show a person the way, the picture of the ducts and the ways out (92 KiB, from `shell/mind.js`) and arrives right after the title shows. `heist-sound` (50 KiB) arrives at the first key press. `heist-scout` (1.1 MiB, from `shell/scout.js`) and `heist-brain` (360 KiB, from `shell/brain.js`) are what the two trained agents learned, and each arrives only when somebody watches that agent. The game can be played without the last four. The earlier studio keeps its limit of 200 KiB.

Five tools help with tuning. Drawing needs `@napi-rs/canvas`, either installed in the project or in a folder that `GHOSTLINE_CANVAS` names.

```bash
node web/arcade/dev/measure.mjs --level gen --d 1,3,5 --n 20    # win rates of scripted players
node web/arcade/src/heist/rl/nights.mjs scout,trained 1,3,5 20   # the watched agents, on nights they never saw
node web/arcade/dev/threat.mjs                                  # how fast a guard reacts, strikes and hits
node web/arcade/dev/plan.mjs plans.png '1:1,2:3,3:5'            # floor plans, as seed:difficulty
node web/arcade/tools/film.mjs out.mp4 script.mjs               # films the real game with its sound
```

How often scripted players get away, by difficulty, 100 generated buildings each on 26 December 2026 (`measure.mjs --level gen --n 100 --skills rusher,average,person,expert`):

| Scripted player | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---:|---:|---:|---:|---:|---:|
| Runs past everyone | 37% | 17% | 12% | 2% | 3% | 0% |
| Ordinary player | 88% | 72% | 45% | 15% | 15% | 1% |
| Slower hands, more like a person | 66% | 47% | 14% | 4% | 2% | 0% |
| Expert | 93% | 83% | 57% | 33% | 12% | 3% |

They only use what a player could see. They say how the slider behaves, not how often people win. With 100 buildings a cell can be off by 10 either way.

## Train an agent on it

An agent sees 752 numbers, all things a player could know, and presses the player's own buttons ten times a second. The rules run in Node; Python steps many games at once. The learner uses NumPy and needs neither PyTorch nor a graphics card. Install Ghostline as the [setup guide](setup.md) describes, have Node 22 on the path, and run:

```bash
python scripts/heist_quickstart.py                                          # look, act, train a minute, score
python scripts/heist_train.py --minutes 20 --out runs/heist                 # lessons get harder by themselves
python scripts/heist_eval.py walker careful runs/heist/policy.npz
python scripts/heist_imitate.py --minutes 25 --out runs/lessons             # or first copy a skilled scripted player
python scripts/heist_curve.py runs/heist                                    # a learning curve, from a run with --keep-every
python scripts/heist_benchmark.py                                           # speed on your machine
```

`gym.make("ghostline/Heist-v0", difficulty=3.4)` gives the Gymnasium version after `import ghostline.heist.gym_env`. The [training notes](../src/ghostline/heist/README.md) cover the actions, the observation, rewards, the lessons, fixed test buildings, replays, and how Prodigy was made. Scout learned the same rules with a memory of its own, in a separate training project; its code here (`rl/scout/`) plays, it does not train.

## How the code is laid out

| Folder | What it does | May import |
|---|---|---|
| `contract.js` | units, the clock, the dial, seeded random numbers, the shape of a level, event and pose names | nothing |
| `level/` | buildings | the contract |
| `sim/` | rules and people: one 1/60 s tick per `step(input)`, no clock, no `Math.random` | the contract |
| `art/`, `render/` | pixel art drawn in code, light, sight, weather | the contract |
| `audio/` | sound and music made at run time, in an audio worklet | the contract |
| `rl/` | the training environment and the agents you can watch | the contract; `source.js` loads the game |
| `shell/` | loop, input, menus, display | all of them, through `parts.js` alone |

The same level, options and inputs give the same night to the bit in every browser engine, because the rules and the agents take their sines, angles and distances from `level/exact.js` as well. 48 whole nights played by Prodigy ended in the same second and on the same spot in Chrome's engine and in Safari's; Firefox was not tried. `sim.snapshot()` and `sim.restore()` copy a night at any moment.

The menus are painted on the canvas. `shell/dom.js` lays a real, invisible control over each one, so the keyboard, touch and screen readers get ordinary buttons and a range input. `App` in `shell/app.js` never touches the page, which is why whole runs can be tested and filmed in Node.

## Not finished

- 4 to 6 may be too hard for a person: the scripted player with slower hands got away on 4, 2 and none of 100 nights there, though the best scripted one still did on 33, 12 and 3. They will be eased once people have played them.
- Nobody has yet tried it on a phone, with a real gamepad, or judged the sound and the feel of the weapons by hand and ear. It has been played with a keyboard and watched in one desktop browser.
- The Gymnasium class is tested against a stand-in for the library, not the real one.
- Scout seldom hides and swings too much. Prodigy would have to be trained again to use the fights and tools.
