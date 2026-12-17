"""Independent Python/JS Ops rollout and observation parity on generated layouts.

Uses QA seeds outside named training, validation, and sealed test slices.
This is a numerical compatibility audit, not a model success benchmark.
"""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import random
import subprocess

import numpy as np

from ghostline.ops_env import GhostlineOpsEnv
from ghostline.policies import ObservationTeacherPolicy


ROOT = Path(__file__).resolve().parents[1]
NODE_PROBE = """
import { readFileSync } from 'node:fs';
import { OpsSimulation } from './web/arcade/src/core/ops-simulation.js';
import { ObservationEncoder } from './web/arcade/src/core/observation.js';
const { tasks, stride } = JSON.parse(readFileSync(0, 'utf8'));
const pack = obs => Object.fromEntries(Object.entries(obs).map(([k, v]) => [k, Array.from(v)]));
const data = tasks.map(({ seed, tier, actions }) => {
  const sim = new OpsSimulation(seed, tier);
  const encoder = new ObservationEncoder(sim);
  encoder.reset();
  function row(obs) {
    return { obs: obs ? pack(obs) : null, ticks: sim.elapsedTicks, player: Array.from(sim.player),
      data: sim.data, integrity: sim.integrity, trace: sim.trace, guards: sim.level.guards.length,
      outcome: [sim.terminated, sim.truncated, sim.extracted],
      events: sim.popEvents().map(e => e.kind) };
  }
  const rows = [row(encoder.observe())];
  for (let i = 0; i < actions.length && !sim.terminated && !sim.truncated; i++) {
    const obs = encoder.step(actions[i]);
    rows.push(row((i + 1) % stride === 0 ? obs : null));
  }
  return rows;
});
process.stdout.write(JSON.stringify(data));
"""


def action_stream(seed: int, count: int) -> list[int]:
    """Repeat directions and occasionally dash or pulse to exercise core state."""
    rng = random.Random(seed)
    values = []
    while len(values) < count:
        move = rng.randrange(1, 9)
        skill = rng.choices((0, 9, 18, 27), (11, 4, 2, 1))[0]
        values.extend([move + skill] * rng.randrange(2, 12))
    return values[:count]


def directed_stream(seed: int, tier: int, count: int) -> list[int]:
    env = GhostlineOpsEnv(seed=seed, tier=tier)
    actor = ObservationTeacherPolicy()
    values = []
    try:
        observation, _ = env.reset(seed=seed)
        for _ in range(count):
            action = actor.act(observation)
            values.append(action)
            observation, _, terminal, timeout, _ = env.step(action)
            if terminal or timeout:
                break
    finally:
        env.close()
    return values


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, default=ROOT)
    parser.add_argument("--per-tier", type=int, default=2)
    parser.add_argument("--actions", type=int, default=140)
    parser.add_argument("--stride", type=int, default=5)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--directed", action="store_true", help="generate actions with the observation-only baseline teacher")
    args = parser.parse_args()
    if min(args.per_tier, args.actions, args.stride) < 1:
        parser.error("sample sizes and stride must be positive")
    tasks = []
    for tier in range(1, 7):
        for i in range(args.per_tier):
            seed = 460_000_013 + 713 * tier + 959 * i
            actions = (directed_stream(seed, tier, args.actions) if args.directed
                       else action_stream(seed, args.actions))
            tasks.append(dict(seed=seed, tier=tier, actions=actions))

    out = subprocess.run(["node", "--input-type=module", "-e", NODE_PROBE], check=True,
                         input=json.dumps(dict(tasks=tasks, stride=args.stride)),
                         text=True, capture_output=True, cwd=args.source_root)
    episodes = json.loads(out.stdout)
    steps = samples = 0
    maxima: dict[str, float] = {}
    event_count: Counter[str] = Counter()
    failures: list[str] = []

    for task, rows in zip(tasks, episodes, strict=True):
        seed, tier = task["seed"], task["tier"]
        env = GhostlineOpsEnv(seed=seed, tier=tier)
        try:
            observation, _ = env.reset(seed=seed)
            for i, expected in enumerate(rows):
                if i:
                    observation, _, _, _, _ = env.step(task["actions"][i - 1])
                    steps += 1
                sim = env.sim
                key = f"{tier=} {seed=} decision={i}"
                actual = (sim.elapsed_ticks, sim.data, sim.integrity, len(sim.level.guards),
                          (sim.terminated, sim.truncated, sim.extracted))
                expected_discrete = (expected["ticks"], expected["data"], expected["integrity"],
                                     expected["guards"], tuple(expected["outcome"]))
                events = [e.kind for e in sim.pop_events()]
                event_count.update(events)
                if actual != expected_discrete or events != expected["events"]:
                    failures.append(f"{key}: discrete state/events {actual, events!r} != "
                                    f"{expected_discrete, expected['events']!r}")
                    break
                if not np.allclose(sim.player, expected["player"], atol=1e-4, rtol=0):
                    failures.append(f"{key}: player {sim.player!r} != {expected['player']!r}")
                    break
                if abs(sim.trace - expected["trace"]) > 1e-5:
                    failures.append(f"{key}: trace {sim.trace} != {expected['trace']}")
                    break
                if expected["obs"] is None:
                    continue
                samples += 1
                assert env.observation_space.contains(observation), key
                if set(observation) != set(expected["obs"]):
                    failures.append(f"{key}: observation input names differ")
                    break
                for field, value in observation.items():
                    reference = np.asarray(expected["obs"][field], dtype=value.dtype)
                    flat = value.flatten().astype(np.float64)
                    delta = float(np.max(np.abs(flat - reference.astype(np.float64)), initial=0))
                    maxima[field] = max(maxima.get(field, 0.0), delta)
                    allowed = 0 if field.endswith("_mask") else 2e-5
                    if delta > allowed:
                        slot = int(np.argmax(np.abs(flat - reference)))
                        failures.append(f"{key} {field}[{slot}]: Python {flat[slot]} != JS {reference[slot]} "
                                        f"(max absolute delta {delta:.6g})")
                if len(failures) >= 20:
                    break
            if len(rows) < len(task["actions"]) + 1 and not (env.sim.terminated or env.sim.truncated):
                failures.append(f"{tier=} {seed=}: browser ended before Python")
        finally:
            env.close()

    report = dict(generated_episodes=len(tasks), directed=args.directed, simulator_decisions_checked=steps,
                  sampled_observations=samples, observation_max_abs_delta=maxima,
                  events=dict(event_count), failures=failures)
    rendered = json.dumps(report, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")
    print(rendered)
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
