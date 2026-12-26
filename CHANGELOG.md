# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The heist, a new browser game beside the released one and now the front page: seeded
  buildings in six styles, nights with an event, people with routines, a
  difficulty slider from 1 to 6, new pixel art, computed sound and music, and a
  watch mode that opens with a trained agent.
- Fighting back in the heist: a shove that floors somebody off balance and meets a
  swing, batons and stun guns taken from guards, asleep or floored, smoke, and glue.
  Guards block, step aside, pick up dropped weapons and trip.
- Places to put a sleeping guard, in every building: skips, laundry carts, trunks and
  soil bins that take two, laundry chutes, and sofas and chairs where they look like
  somebody having a nap. Guards go to look for a colleague who has gone quiet, and a
  guard shoved into an open skip goes in head first.
- Ways to mislead people: slam a shut locker, throw a coin or leave a phone ringing,
  and a guard who has lost you goes to look. Each believes the same trick less every time.
- A getaway: every way out is a real door with a sign and a lamp for each key, and
  leaving through one shows the keys going in, the bolts drawing back and a ride away,
  with eight rides for nine kinds of exit.
- One next thing to do, always: the nearest key, the vault or the way out, with a
  marked way there that turns red where somebody is looking, footsteps heard through a
  wall, and a red figure where the guards think you are.
- Key names on the icons of what your hands can do.
- Scout, an agent who is told nothing about the building and has to look, listen and
  remember. Watch mode opens with it, and *Who to watch?* names the other four.
  `rl/nights.mjs` scores the watched agents on nights they never saw.
- Gamepad support, sneaking, tools, a floor plan and shared links to one building
  in the heist.
- `ghostline.heist`, a training environment that runs the same JavaScript rules
  in Node, with a NumPy learner and scripts to train, score and benchmark.

### Changed

- The browser build opens the heist at `/`. The studio moves to `classic.html`, and
  links made for it still work.
- Put the game, mission objectives, controls, and six named levels first in the
  README and browser onboarding; refresh the animated gameplay preview.
- Add `--level`, `--levels`, `--episodes-per-level`, and
  `--initial-curriculum-level` CLI names, retaining historical aliases and
  serialized fields for compatibility.
- Label native Agent Lab history as recent runs, since its entries are not
  necessarily from the same map seed.
- Correct training examples and document all six fingerprinted source modules.
- A hiding place in the heist hides you only while nobody knows. A guard who saw you go
  in, or was told by staff who did, comes and pulls you out; press as the door gives to
  push past.
- The heist's dash is a roll that bends with the stick, works out of a stagger and
  chains, and guards have weight: a missed blow carries them past you and leaves them
  open. `F` now strikes; use is `E` or `Enter`.
- Going through a vent in the heist is one smooth move, and nobody freezes while a key
  is taken.
- Building the page takes a second or two instead of two and a half minutes.

### Fixed

- A dash or a blow pressed just as a heist ends no longer skips its results, and a
  gamepad button still held from the night presses nothing in a menu.
- Staff who saw which locker the runner is in tell a guard once. They used to cry out
  up to ten times a second, and the guard they told kept starting over and never came.
- Preserve asset-consumer errors while falling back cleanly when package resources
  are unavailable.
- Remove the model loader's circular dependency on imitation training code.

### Removed

- Hosted CI and automated release workflows; verification and packaging run locally.

- Retired `neon_arena` prototype and its exclusive test suites. The active
  Ghostline game and compatibility environment remain supported; the prototype
  remains available in Git history.
- Redundant placeholder files in populated asset and benchmark directories.

## [1.0.0]

First public release: the finished single-agent game, its trained policy, and
the evidence chain that backs the result.

### The result

- Recurrent 384-unit policy evaluated once over 3,000 held-out contracts —
  99.8 / 100.0 / 96.4 / 98.0 / 99.0 / **89.6%** across the six levels.
- Evaluation consumed a one-way final-test slice. The ledger records the
  consumed slice alongside six retired ones, including three failed teacher
  audits.

### Game

- Six procedurally generated contract levels with cameras, patrolling guards and
  late-level response drones, over a deterministic 60 Hz simulation.
- Keyboard, cursor and touch play; Agent Lab for watching the trained policy on
  any seed.
- Static browser build: the simulation runs in WebAssembly through Pygbag, with
  ONNX Runtime Web loaded lazily and only on agent takeover.
- Windows player executable that excludes the training stack.

### Benchmark

- `GhostlineEnv-v1`, a Gymnasium environment with `Discrete(36)` and a
  structured player-equivalent observation.
- The install surface contains only the finished single-agent game, training
  and deployment dependencies; the separate research track does not leak into
  this release through an optional extra or transitive package.
- Frozen mechanics bound to environment fingerprint `521c449a…e129`; loading a
  checkpoint against a different fingerprint fails closed.
- `verify_release_evidence.py` recomputes every published aggregate from the raw
  episode records rather than comparing checksums.

### Published negative results

- Dynamic INT8 export was 28% smaller and produced 5 action mismatches in 1,000
  recurrent transitions. Rejected; FP32 ships.
- A PPO pilot scored a worst-level 84% against the matched rollback's 90%.
  Rejected and not resumed.

### Known limitations

Median maximum trace saturates at 100.0 on levels 3, 4 and 6 — the policy solves
contracts without playing quietly. Path efficiency is 0.58–0.79. No superhuman
claim is made; that requires a matched-seed human cohort which has not been
collected. See [known limitations](wiki/training.md#known-limitations).
