"""Checkpoint handling that does not reinterpret classic checkpoints as Ops."""
from __future__ import annotations

import hashlib
from pathlib import Path

import torch

from ghostline.model import UniversalGhostlinePolicy
from ghostline.ops_env import OPS_ENVIRONMENT_ID, ops_environment_fingerprint


def artifact_sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def save_ops_policy(policy: UniversalGhostlinePolicy, path: Path, **metadata: object) -> None:
    # A distinct contract protects the bundled release checkpoint and legacy tools.
    with path.open("xb") as stream:
        torch.save(
            {
                "model": policy.state_dict(),
                "recurrent": policy.recurrent,
                "recurrent_size": policy.recurrent_size,
                "observation_contract": OPS_ENVIRONMENT_ID,
                "environment_fingerprint": ops_environment_fingerprint(),
                "metadata": metadata,
            },
            stream,
        )


def load_ops_policy(path: Path, *, device: str | torch.device = "cpu") -> UniversalGhostlinePolicy:
    payload = torch.load(path, map_location=device, weights_only=True)
    if (
        not isinstance(payload, dict)
        or payload.get("observation_contract") != OPS_ENVIRONMENT_ID
        or payload.get("environment_fingerprint") != ops_environment_fingerprint()
        or not payload.get("recurrent")
    ):
        raise ValueError("Expected a recurrent checkpoint for the exact current Ghostline Ops contract")
    policy = UniversalGhostlinePolicy(recurrent_size=int(payload["recurrent_size"])).to(device)
    policy.load_state_dict(payload["model"], strict=True)
    return policy.eval()
