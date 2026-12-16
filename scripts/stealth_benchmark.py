"""Compare scripted bots under the released and the stealth rules.

Example::

    python scripts/stealth_benchmark.py --levels 1-6 --episodes 40 --workers 4

The headline number is the stealth gap: the teacher's success rate minus the
security-blind rush bot's.  A ruleset that rewards stealth makes it large.
Seeds come from the public stealth development range, never from the v1
final-test ledger.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from pathlib import Path

from ghostline.stealth.bots import BOTS, run_episode
from ghostline.stealth.env import GhostlineStealthEnv, stealth_dev_seed


def _parse_levels(text: str) -> list[int]:
    if "-" in text:
        low, high = text.split("-", 1)
        return list(range(int(low), int(high) + 1))
    return [int(item) for item in text.split(",") if item]


def _job(args: tuple[str, str, str, int, int]) -> dict:
    layout, rules, bot_name, level, seed = args
    reward = "classic" if rules == "classic" else "stealth"
    env = GhostlineStealthEnv(level=level, rules=rules, reward=reward, layout=layout)
    result = run_episode(env, BOTS[bot_name](), seed=seed)
    row = asdict(result)
    row["rules"] = rules
    row["layout"] = layout
    row["bot"] = bot_name
    return row


def summarize(rows: list[dict]) -> list[dict]:
    groups: dict[tuple[str, str, str, int], list[dict]] = {}
    for row in rows:
        groups.setdefault((row["layout"], row["rules"], row["bot"], row["level"]), []).append(row)
    summary = []
    for (layout, rules, bot, level), items in sorted(groups.items()):
        wins = [item for item in items if item["success"]]
        summary.append(
            {
                "layout": layout,
                "rules": rules,
                "bot": bot,
                "level": level,
                "episodes": len(items),
                "success": len(wins) / len(items),
                "median_time_s": statistics.median(item["duration_seconds"] for item in wins) if wins else None,
                "timer_used": statistics.median(item["duration_seconds"] / item["mission_seconds"] for item in wins) if wins else None,
                "seen_s": statistics.mean(item["seen_seconds"] for item in items),
                "lockdown": sum(item["lockdown"] for item in items) / len(items),
                "timeouts": sum(item["fail_reason"] == "contract_expired" for item in items) / len(items),
                "return": statistics.mean(item["episode_return"] for item in items),
            }
        )
    return summary


def markdown(summary: list[dict]) -> str:
    lines = [
        "| Map | Rules | Bot | Level | Success | Median time | Timer used | Seen (s) | Lockdown | Timeouts | Return |",
        "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for item in summary:
        time = "–" if item["median_time_s"] is None else f"{item['median_time_s']:.1f} s"
        used = "–" if item["timer_used"] is None else f"{item['timer_used']:.0%}"
        lines.append(
            f"| {item['layout']} | {item['rules']} | {item['bot']} | {item['level']} | {item['success']:.0%} | {time} | {used} | "
            f"{item['seen_s']:.1f} | {item['lockdown']:.0%} | {item['timeouts']:.0%} | {item['return']:.1f} |"
        )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--levels", default="1-6")
    parser.add_argument("--episodes", type=int, default=20)
    parser.add_argument("--bots", default="teacher,rush")
    parser.add_argument("--rules", default="classic,stealth")
    parser.add_argument("--layouts", default="classic,facility", help="map layouts: classic, facility")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args(argv)
    jobs = [
        (layout, rules, bot, level, stealth_dev_seed(level, episode))
        for layout in args.layouts.split(",")
        for rules in args.rules.split(",")
        for bot in args.bots.split(",")
        for level in _parse_levels(args.levels)
        for episode in range(args.episodes)
    ]
    if args.workers > 1:
        with ProcessPoolExecutor(args.workers) as pool:
            rows = list(pool.map(_job, jobs, chunksize=2))
    else:
        rows = [_job(job) for job in jobs]
    summary = summarize(rows)
    print(markdown(summary))
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps({"summary": summary, "episodes": rows}, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
