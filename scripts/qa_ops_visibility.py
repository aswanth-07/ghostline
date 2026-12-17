"""Check that an Ops agent cannot distinguish unheard, unseen enemy positions.

This is a counterfactual observation test, not a claim about RL performance or
the older, intentionally transponder-enabled Classic benchmark. The visible
positive control ensures the test is not satisfied by dropping all entities.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess

import numpy as np

from ghostline.generation import tile_center
from ghostline.ops_env import GhostlineOpsEnv
from ghostline.types import GuardMode, Tile


PROBE = """
import { readFileSync } from 'node:fs';
import { OpsSimulation } from './web/arcade/src/core/ops-simulation.js';
import { tileCenter } from './web/arcade/src/core/generation.js';
import { ObservationEncoder } from './web/arcade/src/core/observation.js';
const result = [];
for (const { seed, tier, positions } of JSON.parse(readFileSync(0, 'utf8'))) {
  const sim = new OpsSimulation(seed, tier);
  const guard = sim.level.guards[0];
  sim.level.guards = [guard];
  sim.level.cameras.length = 0;
  guard.mode = 0;
  guard.velocity.fill(0);
  const encoder = new ObservationEncoder(sim);
  encoder.reset();
  result.push(positions.map(([x, y], i) => {
    guard.position.set(tileCenter(x, y));
    guard.facing = i / 3;
    const observed = encoder.observe();
    return Object.fromEntries(Object.entries(observed).map(([key, input]) => [key, Array.from(input)]));
  }));
}
process.stdout.write(JSON.stringify(result));
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    cases = []
    python_obs = []
    for seed, tier in ((424242, 3), (460003578, 5), (2147483646, 6)):
        env = GhostlineOpsEnv(seed=seed, tier=tier)
        try:
            env.reset(seed=seed)
            sim = env.sim
            guard = sim.level.guards[0]
            sim.level.guards[:] = [guard]
            sim.level.cameras.clear()
            guard.mode = GuardMode.PATROL
            guard.velocity.fill(0)
            sim.security_intel.clear()
            hidden, visible = [], []
            for y, x in np.argwhere(sim.level.grid != Tile.WALL):
                point = tile_center((int(x), int(y)))
                if (int(x), int(y)) in sim._blocked_tiles:
                    continue
                distance = float(np.linalg.norm(point - sim.player))
                if not 20 < distance < 320:
                    continue
                if sim.line_of_sight(sim.player, point):
                    if distance < 100:
                        visible.append((int(x), int(y)))
                else:
                    hidden.append((int(x), int(y)))
            assert len(hidden) >= 2 and visible, f"fixture generation failed {seed=} {tier=}"
            positions = [hidden[0], hidden[-1], visible[0]]
            observations = []
            for i, tile in enumerate(positions):
                guard.position[:] = tile_center(tile)
                guard.facing = i / 3
                assert not sim.player_can_hear_guard(guard)
                observations.append({key: value.reshape(-1).copy() for key, value in env._observation().items()})
            cases.append(dict(seed=seed, tier=tier, positions=positions))
            python_obs.append(observations)
        finally:
            env.close()
    node = subprocess.run(["node", "--input-type=module", "-e", PROBE], check=True, cwd=args.source_root,
                          input=json.dumps(cases), text=True, capture_output=True)
    failures = []
    for case, py, js in zip(cases, python_obs, json.loads(node.stdout), strict=True):
        for engine, inputs in (("Python", py), ("JavaScript", js)):
            a, b, exposed = inputs
            visible_count = int(np.sum(exposed["entity_mask"]))
            hidden_count = int(np.sum(a["entity_mask"]))
            changed = [key for key in a if not np.array_equal(a[key], b[key])]
            if hidden_count or changed or not visible_count:
                failures.append(dict(engine=engine, **case, hiddenEntityCount=hidden_count,
                                     visibleEntityCount=visible_count, changedHiddenInputs=changed))
            else:
                print(f"PASS {engine} seed={case['seed']} tier={case['tier']}: silent unseen perturbation unchanged; visible guard represented")
    if failures:
        raise SystemExit(json.dumps(failures, indent=2))


if __name__ == "__main__":
    main()
