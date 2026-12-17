"""Paired validation of classic transfer and adapted Ghostline Ops policies."""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
import math
import multiprocessing as mp
from pathlib import Path
from statistics import mean, median
import time

import numpy as np

from ghostline.env_v1 import PublishedGhostlineEnvV1
from ghostline.onnx_contract import environment_fingerprint
from ghostline.ops_env import OPS_ENVIRONMENT_ID, GhostlineOpsEnv, ops_environment_fingerprint
from ghostline.ops_seeds import ops_seed

_WORKER = {}


def _sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _load_onnx(path: Path):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
    metadata = session.get_modelmeta().custom_metadata_map
    if (
        metadata.get("ghostline.contract") != "GhostlineEnv-v2"
        or metadata.get("ghostline.environment_fingerprint") != environment_fingerprint()
    ):
        raise ValueError("Expected the classic ONNX policy with the exact classic environment fingerprint")
    hidden_size = next(value for value in session.get_inputs() if value.name == "hidden").shape[-1]

    def act(obs, hidden):
        if hidden is None:
            hidden = np.zeros((1, 1, hidden_size), dtype=np.float32)
        feed = {key: value[None] for key, value in obs.items()} | {"hidden": hidden}
        logits, _, hidden = session.run(["logits", "value", "next_hidden"], feed)
        return int(logits.argmax(axis=1)[0]), hidden

    return act


def _init_worker(baseline: Path, candidate: Path | None, reuse_transfer: bool = False) -> None:
    _WORKER.clear()
    if reuse_transfer:
        pass  # These exact rows are loaded from a prior validation receipt.
    elif baseline.suffix.lower() == ".onnx":
        _WORKER["baseline"] = _load_onnx(baseline)
    elif baseline.suffix.lower() == ".pt":
        import torch

        from ghostline.model import load_policy

        torch.set_num_threads(1)
        _WORKER["baseline"] = load_policy(baseline).act
    else:
        raise ValueError("Expected a classic .onnx or .pt checkpoint")
    if candidate is not None:
        import torch

        from ghostline.ops_policy import load_ops_policy

        torch.set_num_threads(1)
        _WORKER["candidate"] = load_ops_policy(candidate).act


def _episode(env_class, policy, tier: int, seed: int, cap: int | None) -> dict:
    env = env_class(seed=seed, tier=tier)
    hidden = None
    actions = bytearray()
    latencies = []
    completed = False
    try:
        observation, info = env.reset(seed=seed)
        while not completed and (cap is None or len(actions) < cap):
            started = time.perf_counter()
            action, hidden = policy(observation, hidden)
            latencies.append(1000 * (time.perf_counter() - started))
            if not 0 <= action < env.action_space.n or observation["action_mask"][action] != 1:
                raise RuntimeError(f"Policy chose a masked action: {tier=} {seed=} {action=}")
            actions.append(action)
            observation, _, terminated, truncated, info = env.step(action)
            completed = terminated or truncated
        return {
            "completed": completed,
            "success": bool(info["is_success"]),
            "failure_reason": str(info["fail_reason"]) if completed else "integration_cap",
            "duration_seconds": float(info["duration_seconds"]),
            "max_trace": float(info["max_trace"]),
            "damage": int(info["damage"]),
            "detections": int(info["detections"]),
            "data": int(info["data"]),
            "quota": int(info["quota"]),
            "decisions": len(actions),
            "action_sha256": hashlib.sha256(actions).hexdigest(),
            "median_policy_latency_ms": median(latencies),
        }
    finally:
        env.close()


def _paired_episode(job: tuple[int, int, bool, int | None, dict | None]) -> dict:
    tier, seed, include_classic, cap, cached = job
    out = {"tier": tier, "seed": seed}
    out["transfer"] = cached if cached is not None else _episode(
        GhostlineOpsEnv, _WORKER["baseline"], tier, seed, cap,
    )
    if include_classic:
        out["classic"] = _episode(PublishedGhostlineEnvV1, _WORKER["baseline"], tier, seed, cap)
    if "candidate" in _WORKER:
        out["candidate"] = _episode(GhostlineOpsEnv, _WORKER["candidate"], tier, seed, cap)
    return out


def _wilson(successes: int, n: int) -> list[float] | None:
    if not n:
        return None
    z = 1.959963984540054
    p = successes / n
    adjust = 1 + z * z / n
    center = (p + z * z / (2 * n)) / adjust
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / adjust
    return [max(0, center - half), min(1, center + half)]


def _clean(row: dict) -> bool:
    return row["success"] and row["damage"] == 0 and row["detections"] == 0


def summarize(rows: list[dict]) -> dict:
    """Success counts exclude integration-capped episodes, never count them as failures."""
    result = {}
    for tier in sorted({row["tier"] for row in rows}):
        entries = [row for row in rows if row["tier"] == tier]
        group = {}
        for kind in ("classic", "transfer", "candidate"):
            if kind not in entries[0]:
                continue
            values = [row[kind] for row in entries]
            completed = [row for row in values if row["completed"]]
            successes = sum(row["success"] for row in completed)
            group[kind] = {
                "completed": len(completed),
                "capped": len(values) - len(completed),
                "successes": successes,
                "clean_extractions": sum(_clean(row) for row in completed),
                "wilson_95": _wilson(successes, len(completed)),
                "mean_damage": mean(row["damage"] for row in completed) if completed else None,
                "median_max_trace": median(row["max_trace"] for row in completed) if completed else None,
            }
        if "candidate" in group:
            paired = [row for row in entries if row["candidate"]["completed"] and row["transfer"]["completed"]]
            wins = sum(row["candidate"]["success"] and not row["transfer"]["success"] for row in paired)
            losses = sum(not row["candidate"]["success"] and row["transfer"]["success"] for row in paired)
            discordant = wins + losses
            cleaner = sum(_clean(row["candidate"]) and not _clean(row["transfer"]) for row in paired)
            dirtier = sum(not _clean(row["candidate"]) and _clean(row["transfer"]) for row in paired)
            group["candidate_vs_transfer"] = {
                "paired": len(paired),
                "candidate_only_success": wins,
                "transfer_only_success": losses,
                "candidate_only_clean_extraction": cleaner,
                "transfer_only_clean_extraction": dirtier,
                "success_rate_delta": (wins - losses) / len(paired) if paired else None,
                "mcnemar_exact_two_sided_p": (
                    min(1., 2 * sum(math.comb(discordant, i) / 2**discordant for i in range(min(wins, losses) + 1)))
                    if paired else None
                ),
            }
        result[str(tier)] = group
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, default=Path("models/ghostline-policy.onnx"))
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--tiers", type=int, nargs="+", choices=range(1, 7), default=[1, 2, 3, 4, 5, 6])
    parser.add_argument("--episodes", type=int, default=1, help="episodes per tier")
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--split", choices=("validation", "confirmation"), default="validation")
    parser.add_argument("--include-classic", action="store_true", help="same numeric seeds, different rules")
    parser.add_argument("--decision-cap", type=int, help="integration smoke only; capped results are not outcomes")
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--reuse-transfer", type=Path, help="reuse exact matching transfer rows from a validation report")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.episodes < 1 or not 1 <= args.workers <= 8 or (
        args.decision_cap is not None and args.decision_cap < 1
    ):
        parser.error("positive episode count/cap and 1–8 workers required")
    if args.output.exists():
        parser.error("Refusing to overwrite an existing validation report")
    fingerprint = ops_environment_fingerprint()
    baseline_sha = _sha256(args.baseline)
    candidate_sha = _sha256(args.candidate) if args.candidate else None
    receipt_sha = None
    cached_rows = {}
    if args.reuse_transfer:
        if args.split != "validation" or args.include_classic or not args.candidate:
            parser.error("Transfer reuse requires validation + candidate and excludes --include-classic")
        receipt_sha = _sha256(args.reuse_transfer)
        receipt = json.loads(args.reuse_transfer.read_text(encoding="utf-8"))
        if (
            receipt.get("split") != args.split
            or receipt.get("ops_fingerprint") != fingerprint
            or receipt.get("baseline_sha256") != baseline_sha
            or receipt.get("decision_cap") != args.decision_cap
        ):
            parser.error("Transfer receipt does not match split, rules, weights, or cap")
        for row in receipt["episodes"]:
            key = (row["tier"], row["seed"])
            if key in cached_rows:
                parser.error("Transfer receipt contains duplicate seeds")
            cached_rows[key] = row["transfer"]
    jobs = []
    for tier in sorted(set(args.tiers)):
        for idx in range(args.episodes):
            seed = ops_seed(args.split, tier, args.offset + idx)
            cached = cached_rows.get((tier, seed))
            if args.reuse_transfer and cached is None:
                parser.error(f"Transfer receipt is missing {tier=} {seed=}")
            jobs.append((tier, seed, args.include_classic, args.decision_cap, cached))
    if args.workers == 1:
        _init_worker(args.baseline, args.candidate, bool(args.reuse_transfer))
        rows = list(map(_paired_episode, jobs))
    else:
        with ProcessPoolExecutor(
            max_workers=args.workers,
            mp_context=mp.get_context("spawn"),
            initializer=_init_worker,
            initargs=(args.baseline, args.candidate, bool(args.reuse_transfer)),
        ) as pool:
            rows = list(pool.map(_paired_episode, jobs))
    if (
        fingerprint != ops_environment_fingerprint()
        or baseline_sha != _sha256(args.baseline)
        or (args.candidate and candidate_sha != _sha256(args.candidate))
        or (args.reuse_transfer and receipt_sha != _sha256(args.reuse_transfer))
    ):
        raise RuntimeError("Rules or weights changed during validation; no report written")
    report = {
        "environment": OPS_ENVIRONMENT_ID,
        "ops_fingerprint": fingerprint,
        "classic_fingerprint": environment_fingerprint(),
        "split": args.split,
        "offset": args.offset,
        "decision_cap": args.decision_cap,
        "baseline_sha256": baseline_sha,
        "baseline_runtime": "onnxruntime CPU" if args.baseline.suffix.lower() == ".onnx" else "pytorch CPU",
        "candidate_pytorch_sha256": candidate_sha,
        "reused_transfer_report_sha256": receipt_sha,
        "latency_note": "Host timing only; candidate uses PyTorch; never compare runtimes as a policy result",
        "clean_extraction_definition": "successful extraction with zero damage and zero detections",
        "tiers": summarize(rows),
        "episodes": rows,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2, allow_nan=False)
        stream.write("\n")
    print(json.dumps(report["tiers"], indent=2))


if __name__ == "__main__":
    main()
