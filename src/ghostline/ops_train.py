"""Bounded anchored PPO adaptation of the recurrent Ghostline policy to Ops.

Freeze the sensory encoders and GRU. Update only the actor/critic heads, so
rollout latents stay valid across PPO epochs and the exported graph is unchanged.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
import json
import math
from pathlib import Path
import time

import numpy as np
import torch
from torch import nn

from ghostline.model import load_policy
from ghostline.ops_env import GhostlineOpsEnv, ops_environment_fingerprint
from ghostline.ops_policy import artifact_sha256, save_ops_policy
from ghostline.ops_seeds import ops_seed

GAMMA = 0.995
LAMBDA = 0.95
CLIP_RATIO = 0.10
MAX_ROLLOUT_KL = 0.025
ANCHOR_WEIGHT = 0.10


def generalized_advantages(rewards, values, done, bootstrap):
    """Episode ends, including mission clock expiry, are terminal transitions."""
    advantages = torch.zeros_like(rewards)
    next_value = bootstrap
    tail = torch.zeros_like(bootstrap)
    for step in reversed(range(rewards.shape[0])):
        continuation = (~done[step]).float()
        delta = rewards[step] + GAMMA * next_value * continuation - values[step]
        tail = delta + GAMMA * LAMBDA * continuation * tail
        advantages[step] = tail
        next_value = values[step]
    return advantages


def _kl(logits, reference):
    current = logits.log_softmax(dim=-1)
    prior = reference.log_softmax(dim=-1)
    return (prior.exp() * (prior - current)).sum(dim=-1).mean()


@torch.no_grad()
def _latent(policy, observations, hidden):
    batch = {key: torch.from_numpy(np.stack([obs[key] for obs in observations])) for key in observations[0]}
    encoded = policy.encode(batch)
    latent, next_hidden = policy.core(encoded.unsqueeze(1), hidden)
    return latent[:, -1], next_hidden, batch["action_mask"]


def _train(args: argparse.Namespace) -> tuple[Path, dict]:
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    policy = load_policy(args.init, device="cpu")
    if not policy.recurrent:
        raise ValueError("Ops requires a recurrent initialization checkpoint")
    anchor = deepcopy(policy)
    # Stay in eval mode: the frozen GRU is never differentiated.
    heads = nn.ModuleList([policy.action_head, policy.policy_decoder, policy.value_head, policy.value_decoder])
    head_ids = {id(p) for p in heads.parameters()}
    for parameter in policy.parameters():
        parameter.requires_grad_(id(parameter) in head_ids)
    optimizer = torch.optim.AdamW(heads.parameters(), lr=args.learning_rate, eps=1e-5, weight_decay=0.0)
    source_hash = artifact_sha256(args.init)
    fingerprint = ops_environment_fingerprint()
    args.output.mkdir(parents=True, exist_ok=False)
    started = time.monotonic()
    envs = [GhostlineOpsEnv(tier=tier, seed=ops_seed("train", tier, args.train_offset + i))
            for i, tier in enumerate(args.tiers)]
    hidden = None
    episodes = len(envs)
    episode_rows = []

    def reset_env(index: int, episode: int):
        return envs[index].reset(seed=ops_seed("train", args.tiers[index], args.train_offset + episode))[0]

    observations = [reset_env(i, i) for i in range(len(envs))]
    update_rows = []
    transitions = 0
    last_detections = [0] * len(envs)
    if args.teacher_weight:
        from ghostline.policies import ObservationTeacherPolicy

        teachers = [ObservationTeacherPolicy() for _ in envs]
    else:
        teachers = []
    try:
        for update in range(args.updates):
            if args.max_seconds and time.monotonic() - started >= args.max_seconds:
                break
            if args.max_transitions and transitions >= args.max_transitions:
                break
            cache = []
            teacher_cache = []
            for _ in range(args.rollout):
                if args.max_transitions and transitions + len(cache) * len(envs) >= args.max_transitions:
                    break
                if len(cache) >= 2 and args.max_seconds and time.monotonic() - started >= args.max_seconds:
                    break
                with torch.no_grad():
                    features, hidden, mask = _latent(policy, observations, hidden)
                    logits, values = policy._decode(features, {"action_mask": mask})
                    distribution = torch.distributions.Categorical(logits=logits)
                    sampled = distribution.sample()
                    old_log_probs = distribution.log_prob(sampled)
                if teachers:
                    labels = []
                    for teacher, obs in zip(teachers, observations):
                        label = int(teacher.act(obs))
                        labels.append(label if obs["action_mask"][label] else -100)
                    teacher_cache.append(torch.tensor(labels, dtype=torch.int64))
                rewards, ended = [], []
                for lane, env in enumerate(envs):
                    obs, reward, terminated, truncated, info = env.step(int(sampled[lane]))
                    done = terminated or truncated
                    detections = int(info["detections"])
                    new_alerts = max(0, detections - last_detections[lane])
                    last_detections[lane] = 0 if done else detections
                    if done:
                        episode_rows.append({
                            "tier": args.tiers[lane],
                            "seed": int(info["seed"]),
                            "success": bool(info["is_success"]),
                            "damage": int(info["damage"]),
                        })
                        obs = reset_env(lane, episodes)
                        episodes += 1
                        hidden[:, lane] = 0.
                        if teachers:
                            teachers[lane].reset()
                    observations[lane] = obs
                    # Optional training-only cost for staying exposed. This
                    # value is public HUD telemetry, never hidden enemy state.
                    exposure = max(0., (float(info["trace"]) - 60.) / 40.)
                    rewards.append(reward - args.stealth_weight * exposure - args.detection_weight * new_alerts)
                    ended.append(done)
                cache.append((
                    features, mask, logits, values, sampled, old_log_probs,
                    torch.tensor(rewards, dtype=torch.float32), torch.tensor(ended, dtype=torch.bool),
                ))
            transitions += len(cache) * len(envs)
            latent, masks, old_logits, values, actions, log_probs, rewards, done = (
                torch.stack(field) for field in zip(*cache)
            )
            with torch.no_grad():
                future, _, next_mask = _latent(policy, observations, hidden)
                _, bootstrap = policy._decode(future, {"action_mask": next_mask})
                advantages = generalized_advantages(rewards, values, done, bootstrap)
                returns = advantages + values
                norm_advantages = (advantages - advantages.mean()) / advantages.std(unbiased=False).clamp_min(1e-6)
                reference, _ = anchor._decode(latent, {"action_mask": masks})
            row = {
                "update": update + 1,
                "transitions": transitions,
                "mean_reward": float(rewards.mean()),
                "epochs_accepted": 0,
                "epochs_rejected": 0,
            }
            teacher_labels = torch.stack(teacher_cache) if teachers else None
            for _ in range(args.epochs):
                before = deepcopy(heads.state_dict())
                optimizer_before = deepcopy(optimizer.state_dict())
                logits, predicted = policy._decode(latent, {"action_mask": masks})
                distribution = torch.distributions.Categorical(logits=logits)
                ratio = (distribution.log_prob(actions) - log_probs).exp()
                unclipped = ratio * norm_advantages
                clipped = ratio.clamp(1.0 - CLIP_RATIO, 1.0 + CLIP_RATIO) * norm_advantages
                loss = (
                    -torch.minimum(unclipped, clipped).mean()
                    + 0.20 * nn.functional.smooth_l1_loss(predicted, returns)
                    + ANCHOR_WEIGHT * _kl(logits, reference)
                )
                if teacher_labels is not None:
                    valid_labels = teacher_labels >= 0
                    if valid_labels.any():
                        loss += args.teacher_weight * nn.functional.cross_entropy(
                            logits[valid_labels], teacher_labels[valid_labels],
                        )
                if not math.isfinite(float(loss.detach())):
                    raise RuntimeError("Non-finite loss; candidate was not written")
                optimizer.zero_grad(set_to_none=True)
                loss.backward()
                nn.utils.clip_grad_norm_(heads.parameters(), 0.5, error_if_nonfinite=True)
                optimizer.step()
                with torch.no_grad():
                    current, _ = policy._decode(latent, {"action_mask": masks})
                    kl = float(_kl(current, old_logits))
                    anchor_kl = float(_kl(current, reference))
                if not math.isfinite(kl + anchor_kl) or max(kl, anchor_kl) > MAX_ROLLOUT_KL:
                    heads.load_state_dict(before)
                    optimizer.load_state_dict(optimizer_before)
                    row["epochs_rejected"] += 1
                    break
                row["epochs_accepted"] += 1
                row["rollout_kl"] = kl
                row["anchor_kl"] = anchor_kl
                row["loss"] = float(loss.detach())
            update_rows.append(row)
            print(json.dumps(row), flush=True)
    finally:
        for env in envs:
            env.close()
    if not any(row["epochs_accepted"] for row in update_rows):
        raise RuntimeError("All PPO updates were rejected; no candidate was written")
    if ops_environment_fingerprint() != fingerprint or artifact_sha256(args.init) != source_hash:
        raise RuntimeError("Rules or initialization checkpoint changed during training")
    final = args.output / "ops-ppo-candidate.pt"
    save_ops_policy(
        policy,
        final,
        algorithm="anchored-head-only-PPO+DAgger-correction" if teachers else "anchored-head-only-PPO",
        source_checkpoint_sha256=source_hash,
        train_seed_offset=args.train_offset,
        transitions=update_rows[-1]["transitions"],
    )
    report = {
        "status": "candidate_not_selected",
        "device": "cpu",
        "torch": torch.__version__,
        "numpy": np.__version__,
        "ops_fingerprint": fingerprint,
        "source_checkpoint_sha256": source_hash,
        "candidate_sha256": artifact_sha256(final),
        "candidate": final.name,
        "config": {key: str(value) if isinstance(value, Path) else value for key, value in vars(args).items()},
        "train_seconds": time.monotonic() - started,
        "updates": update_rows,
        "completed_training_episodes": episode_rows,
    }
    (args.output / "train.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return final, report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="new run directory, never overwritten")
    parser.add_argument("--init", type=Path, default=Path("models/ghostline-policy.pt"))
    parser.add_argument("--tiers", type=int, nargs="+", choices=range(1, 7), default=[3, 6])
    parser.add_argument("--seed", type=int, default=917, help="policy sampling RNG seed")
    parser.add_argument("--train-offset", type=int, default=0)
    parser.add_argument("--updates", type=int, default=16)
    parser.add_argument("--rollout", type=int, default=128, help="transitions per lane per update")
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--learning-rate", type=float, default=2e-5)
    parser.add_argument("--threads", type=int, default=1)
    parser.add_argument("--teacher-weight", type=float, default=0., help="optional observation-only DAgger loss weight")
    parser.add_argument("--stealth-weight", type=float, default=0., help="training-only per-decision cost at full trace")
    parser.add_argument("--detection-weight", type=float, default=0., help="training-only cost per new HUD detection")
    parser.add_argument("--max-seconds", type=float, default=0., help="wall-time cap checked between decisions (0 disables)")
    parser.add_argument("--max-transitions", type=int, default=0, help="exact replay budget, divisible by lane count (0 disables)")
    args = parser.parse_args()
    if (
        not 1 <= len(args.tiers) <= 8
        or not 1 <= args.threads <= 4
        or not 1 <= args.epochs <= 8
        or not 1 <= args.updates <= 10_000
        or not 2 <= args.rollout <= 512
        or not 0. < args.learning_rate <= 0.01
        or args.train_offset < 0
        or not 0. <= args.teacher_weight <= 1.
        or not 0. <= args.stealth_weight <= 0.05
        or not 0. <= args.detection_weight <= 0.5
        or not 0. <= args.max_seconds < math.inf
        or args.max_transitions < 0
        or args.max_transitions % len(args.tiers)
    ):
        parser.error("invalid experiment dimensions")
    # Reserve worst-case reset seeds before the first transition.
    for tier in set(args.tiers):
        ops_seed("train", tier, args.train_offset + len(args.tiers) * (1 + args.updates * args.rollout))
    final, _ = _train(args)
    print(final)


if __name__ == "__main__":
    main()
