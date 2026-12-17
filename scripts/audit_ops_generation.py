"""Fuzz and cross-check the versioned tactical layouts (Python versus Node)."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from export_web_parity import ROOT, canonical_level

from ghostline.ops_generation import OpsLevelGenerator


NODE_PROBE = """
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LevelGenerator } from './web/arcade/src/core/generation.js';
import { canonicalLevel } from './web/arcade/tests/canonical.js';
const generator = new LevelGenerator();
const seeds = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(seeds.map(([seed, tier]) => {
    const level = generator.generate(seed, tier, 'ops');
    return [
        level.attempt, level.doctrine, level.layoutArchetype, level.layoutAxis,
        level.bypassDoors, level.baffleTiles, level.priorityTerminalId,
        createHash('sha256').update(canonicalLevel(level)).digest('hex'),
    ];
})));
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seeds", type=int, default=100, help="per tier")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.seeds < 1:
        parser.error("--seeds must be positive")
    # Separate reproducible offline-content audit, not model test seeds.
    cases = [[(0x9E3779B9 * i + 0x75BCD15) % 2**32, tier] for tier in range(1, 7) for i in range(args.seeds)]
    js = subprocess.run(
        ["node", "--input-type=module", "-e", NODE_PROBE], cwd=ROOT, input=json.dumps(cases),
        text=True, capture_output=True, check=True,
    )
    js_rows = json.loads(js.stdout)
    gen = OpsLevelGenerator()
    rows = {
        tier: {"attempts": 0, "max_attempt": 0, "new_seams": 0, "baffle_tiles": 0, "doctrines": {}, "archetypes": {}}
        for tier in range(1, 7)
    }
    for [seed, tier], expected in zip(cases, js_rows, strict=True):
        level = gen.generate(seed=seed, tier=tier)
        actual = [
            level.attempt, level.doctrine, level.layout_archetype, level.layout_axis,
            [list(p) for p in level.bypass_doors], [list(p) for p in level.baffle_tiles], level.priority_terminal_id,
            hashlib.sha256(canonical_level(level).encode()).hexdigest(),
        ]
        if actual != expected:
            raise AssertionError(f"{seed=}, {tier=}: Python {actual}, JS {expected}")
        report = rows[tier]
        report["attempts"] += level.attempt + 1
        report["max_attempt"] = max(report["max_attempt"], level.attempt)
        report["new_seams"] += len(level.bypass_doors)
        report["baffle_tiles"] += len(level.baffle_tiles)
        report["doctrines"][level.doctrine] = report["doctrines"].get(level.doctrine, 0) + 1
        report["archetypes"][level.layout_archetype] = report["archetypes"].get(level.layout_archetype, 0) + 1
    report = {"layouts_checked": len(cases), "parity_failures": 0, "per_tier": rows}
    summary = json.dumps(report, indent=2)
    if args.output:
        args.output.write_text(summary + "\n", encoding="utf-8")
    print(summary)


if __name__ == "__main__":
    main()
