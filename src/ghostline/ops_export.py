"""Export and parity-check a new Ops candidate without touching release models."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import tempfile
import time

import numpy as np
import onnx
import onnxruntime as ort
import torch

from ghostline.exporting import OBS_KEYS, _export_fp32
from ghostline.ops_env import OPS_ENVIRONMENT_ID, GhostlineOpsEnv, ops_environment_fingerprint
from ghostline.ops_policy import artifact_sha256, load_ops_policy
from ghostline.ops_seeds import ops_seed


def export(checkpoint: Path, output: Path, samples: int) -> dict:
    if samples < 1 or output.suffix != ".onnx":
        raise ValueError("Expected positive parity sample count and an .onnx output path")
    report_path = output.with_suffix(".parity.json")
    if output.exists() or report_path.exists():
        raise FileExistsError("Refusing to overwrite an Ops export or parity report")
    output.parent.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(1)
    policy = load_ops_policy(checkpoint)
    fingerprint = ops_environment_fingerprint()
    checkpoint_hash = artifact_sha256(checkpoint)
    env = GhostlineOpsEnv(tier=1, seed=ops_seed("parity", 1, 0))
    try:
        obs, _ = env.reset(seed=ops_seed("parity", 1, 0))
        with tempfile.TemporaryDirectory(dir=output.parent) as directory:
            path = Path(directory) / "candidate.onnx"
            _export_fp32(policy, obs, path)
            model = onnx.load(path, load_external_data=False)
            metadata = {
                "ghostline.contract": OPS_ENVIRONMENT_ID,
                "ghostline.environment_fingerprint": fingerprint,
                "ghostline.weights_sha256": checkpoint_hash,
            }
            del model.metadata_props[:]
            for key, value in metadata.items():
                model.metadata_props.add(key=key, value=value)
            onnx.checker.check_model(model)
            onnx.save(model, path)
            options = ort.SessionOptions()
            options.intra_op_num_threads = options.inter_op_num_threads = 1
            session = ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
            torch_hidden = None
            ort_hidden = np.zeros((1, 1, policy.recurrent_size), dtype=np.float32)
            disagreement = []
            times = []
            sample_idx = decision = 0
            seen_tiers = {1}
            logits_max_difference = 0.
            for step in range(samples):
                feed = {key: obs[key][None] for key in OBS_KEYS}
                with torch.inference_mode():
                    tensors = {key: torch.from_numpy(value) for key, value in feed.items()}
                    logits, _, torch_hidden = policy(tensors, torch_hidden)
                started = time.perf_counter()
                ort_logits, _, ort_hidden = session.run(
                    ["logits", "value", "next_hidden"], feed | {"hidden": ort_hidden}
                )
                times.append(1000 * (time.perf_counter() - started))
                reference = int(logits.argmax(dim=-1).item())
                result = int(ort_logits.argmax(axis=-1)[0])
                if reference != result:
                    disagreement.append(step)
                logits_max_difference = max(
                    logits_max_difference,
                    float(np.max(np.abs(logits.numpy() - ort_logits))),
                )
                obs, _, terminated, truncated, _ = env.step(reference)
                decision += 1
                if step + 1 < samples and (terminated or truncated or decision >= 128):
                    sample_idx += 1
                    decision = 0
                    tier = 1 + sample_idx % 6
                    obs, _ = env.reset(seed=ops_seed("parity", tier, sample_idx // 6), options={"tier": tier})
                    seen_tiers.add(tier)
                    torch_hidden = None
                    ort_hidden.fill(0)
            if ops_environment_fingerprint() != fingerprint or artifact_sha256(checkpoint) != checkpoint_hash:
                raise RuntimeError("Environment or weights changed during export")
            report = {
                "status": "cpu_ort_parity_pass" if not disagreement else "parity_failed_no_graph_published",
                "ops_fingerprint": fingerprint,
                "checkpoint_sha256": checkpoint_hash,
                "onnx_sha256": artifact_sha256(path),
                "samples": samples,
                "tiers": sorted(seen_tiers),
                "action_mismatches": len(disagreement),
                "first_mismatch": disagreement[0] if disagreement else None,
                "max_absolute_logit_difference": logits_max_difference,
                "onnx_cpu_latency_ms_p50": float(np.median(times[1:] or times)),
                "onnx_cpu_latency_ms_p95": float(np.percentile(times[1:] or times, 95)),
                "target": "onnxruntime CPUExecutionProvider; not a browser/WASM result",
            }
            if not disagreement:
                with path.open("rb") as source, output.open("xb") as destination:
                    destination.write(source.read())
            with report_path.open("x", encoding="utf-8") as stream:
                json.dump(report, stream, indent=2, allow_nan=False)
                stream.write("\n")
            if disagreement:
                raise RuntimeError(f"{len(disagreement)} of {samples} argmax actions disagree; no graph written")
            return report
    finally:
        env.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--samples", type=int, default=1000)
    args = parser.parse_args()
    print(json.dumps(export(args.checkpoint, args.output, args.samples), indent=2))


if __name__ == "__main__":
    main()
