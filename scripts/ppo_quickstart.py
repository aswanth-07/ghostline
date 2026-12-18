"""Small from-scratch masked PPO for the opt-in Ghostline environments.

This is a sanity check, not the project's training pipeline (that is
``ghostline train``). It trains a flat MLP with CleanRL-style PPO for a fixed
wall-clock budget and then evaluates greedily on held-out stealth dev seeds.

Examples::

    python scripts/ppo_quickstart.py --env GhostlineStealth-v0 --level 1 --curriculum --seconds 600
    python scripts/ppo_quickstart.py --env GhostlineFast-v1 --level 1 --seconds 600

``--curriculum`` uses the released reverse-curriculum lessons (``training_lesson``
reset option) and promotes after 16 of the last 20 episodes succeed.
"""

from __future__ import annotations

import argparse
import json
import time
from typing import Any

import gymnasium as gym
import numpy as np
import torch
import torch.nn as nn

from ghostline.stealth.env import GhostlineFastEnv, GhostlineStealthEnv, stealth_dev_seed

OBS_KEYS = ("ego", "objective", "local_grid", "targets", "target_mask", "entities", "entity_mask", "rays")
ACTIONS = 36


def flatten(observation: dict[str, np.ndarray]) -> np.ndarray:
    parts = [np.asarray(observation[key], dtype=np.float32).reshape(-1) for key in OBS_KEYS]
    parts.append(np.asarray(observation["action_mask"], dtype=np.float32).reshape(-1))
    return np.concatenate(parts)


class FlatMasked(gym.Wrapper):
    """Concatenate the dict observation; the last 36 features are the action mask."""

    def __init__(self, env: gym.Env):
        super().__init__(env)
        size = flatten(env.observation_space.sample()).size
        self.observation_space = gym.spaces.Box(-np.inf, np.inf, (size,), np.float32)
        self.lesson = 0

    def set_lesson(self, lesson: int) -> None:
        self.lesson = int(lesson)

    def reset(self, **kwargs: Any):
        if self.lesson:
            kwargs["options"] = {"training_lesson": self.lesson}
        observation, info = self.env.reset(**kwargs)
        return flatten(observation), info

    def step(self, action: int):
        observation, reward, terminated, truncated, info = self.env.step(action)
        if terminated or truncated:
            sim = self.env.unwrapped.sim
            info["ep_success"] = float(sim.extracted)
            info["ep_seen"] = float(getattr(sim, "seen_seconds", 0.0))
        return flatten(observation), reward, terminated, truncated, info


def make_env(env_id: str, level: int, rank: int, run_seed: int):
    def thunk() -> gym.Env:
        if env_id == "GhostlineStealth-v0":
            env: gym.Env = GhostlineStealthEnv(level=level)
        else:
            env = GhostlineFastEnv(seed=run_seed * 100_003 + rank * 7_919, tier=level)
        return FlatMasked(env)

    return thunk


class Agent(nn.Module):
    def __init__(self, size: int, hidden: int = 256):
        super().__init__()

        def mlp(out: int, gain: float) -> nn.Sequential:
            net = nn.Sequential(nn.Linear(size, hidden), nn.Tanh(), nn.Linear(hidden, hidden), nn.Tanh(), nn.Linear(hidden, out))
            nn.init.orthogonal_(net[-1].weight, gain)
            nn.init.zeros_(net[-1].bias)
            return net

        self.actor = mlp(ACTIONS, 0.01)
        self.critic = mlp(1, 1.0)

    def dist(self, x: torch.Tensor) -> torch.distributions.Categorical:
        logits = self.actor(x)
        mask = x[:, -ACTIONS:] > 0.5
        return torch.distributions.Categorical(logits=torch.where(mask, logits, torch.full_like(logits, -1e8)))


def evaluate(agent: Agent, env_id: str, level: int, episodes: int) -> dict[str, float]:
    successes, seen = [], []
    for index in range(episodes):
        env = make_env(env_id, level, 0, 0)()
        seed = stealth_dev_seed(level, 5_000 + index)
        observation, _ = env.reset(seed=seed)
        done = False
        info: dict[str, Any] = {}
        while not done:
            with torch.no_grad():
                action = int(agent.dist(torch.as_tensor(observation[None])).probs.argmax().item())
            observation, _, terminated, truncated, info = env.step(action)
            done = terminated or truncated
        successes.append(info["ep_success"])
        seen.append(info["ep_seen"])
        env.close()
    return {"success": float(np.mean(successes)), "seen_seconds": float(np.mean(seen)), "episodes": episodes}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--env", default="GhostlineStealth-v0", choices=("GhostlineStealth-v0", "GhostlineFast-v1"))
    parser.add_argument("--level", type=int, default=1)
    parser.add_argument("--envs", type=int, default=4)
    parser.add_argument("--rollout", type=int, default=128)
    parser.add_argument("--seconds", type=float, default=600.0)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--gamma", type=float, default=0.995)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--entropy", type=float, default=0.01)
    parser.add_argument("--curriculum", action="store_true")
    parser.add_argument("--eval-episodes", type=int, default=20)
    parser.add_argument("--out", default=None, help="optional JSON file for the learning curve and evaluation")
    args = parser.parse_args()

    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    envs = gym.vector.AsyncVectorEnv([make_env(args.env, args.level, rank, args.seed) for rank in range(args.envs)])
    size = envs.single_observation_space.shape[0]
    agent = Agent(size)
    optimizer = torch.optim.Adam(agent.parameters(), lr=args.lr, eps=1e-5)
    T, N = args.rollout, args.envs
    obs_b = torch.zeros(T, N, size)
    act_b = torch.zeros(T, N, dtype=torch.long)
    logp_b, rew_b, done_b, val_b, valid_b = (torch.zeros(T, N) for _ in range(5))

    lesson = 1 if args.curriculum else 0
    if lesson:
        envs.call("set_lesson", lesson)
    lesson_start = 0
    observation, _ = envs.reset(seed=[args.seed * 100_003 + rank * 7_919 for rank in range(N)])
    observation = torch.as_tensor(observation)
    done = torch.zeros(N)
    finished: list[tuple[float, float, float]] = []
    episode_return = np.zeros(N)
    curve: list[dict[str, Any]] = []
    start, steps, iteration = time.time(), 0, 0
    while time.time() - start < args.seconds:
        iteration += 1
        for t in range(T):
            obs_b[t], done_b[t], valid_b[t] = observation, done, 1.0 - done  # step after done is the autoreset dummy
            with torch.no_grad():
                dist = agent.dist(observation)
                action = dist.sample()
                val_b[t] = agent.critic(observation).squeeze(-1)
            act_b[t], logp_b[t] = action, dist.log_prob(action)
            next_obs, reward, terminated, truncated, info = envs.step(action.numpy())
            rew_b[t] = torch.as_tensor(reward, dtype=torch.float32)
            episode_return += reward
            ended = np.logical_or(terminated, truncated)
            for i in np.flatnonzero(ended):
                finished.append((float(info["ep_success"][i]), float(info["ep_seen"][i]), float(episode_return[i])))
                episode_return[i] = 0.0
            observation, done = torch.as_tensor(next_obs), torch.as_tensor(ended, dtype=torch.float32)
            steps += N
        with torch.no_grad():
            next_value = agent.critic(observation).squeeze(-1)
            advantages, last = torch.zeros(T, N), torch.zeros(N)
            for t in reversed(range(T)):
                not_done = 1.0 - (done if t == T - 1 else done_b[t + 1])
                following = next_value if t == T - 1 else val_b[t + 1]
                delta = rew_b[t] + args.gamma * following * not_done - val_b[t]
                last = delta + args.gamma * 0.95 * not_done * last
                advantages[t] = last
            returns = advantages + val_b
        keep = valid_b.reshape(-1) > 0.5
        b_obs, b_act, b_logp = obs_b.reshape(-1, size)[keep], act_b.reshape(-1)[keep], logp_b.reshape(-1)[keep]
        b_adv, b_ret = advantages.reshape(-1)[keep], returns.reshape(-1)[keep]
        index = np.arange(b_obs.shape[0])
        for _ in range(4):
            np.random.shuffle(index)
            for batch in np.array_split(index, 4):
                dist = agent.dist(b_obs[batch])
                ratio = (dist.log_prob(b_act[batch]) - b_logp[batch]).exp()
                adv = b_adv[batch]
                adv = (adv - adv.mean()) / (adv.std() + 1e-8)
                policy_loss = torch.max(-adv * ratio, -adv * ratio.clamp(0.8, 1.2)).mean()
                value_loss = 0.5 * ((agent.critic(b_obs[batch]).squeeze(-1) - b_ret[batch]) ** 2).mean()
                loss = policy_loss + 0.5 * value_loss - args.entropy * dist.entropy().mean()
                optimizer.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(agent.parameters(), 0.5)
                optimizer.step()
        recent = finished[lesson_start:][-20:]
        if lesson and len(finished) - lesson_start >= 20 and np.mean([item[0] for item in recent]) >= 0.8:
            lesson = lesson + 1 if lesson < 2 else 0
            envs.call("set_lesson", lesson)
            lesson_start = len(finished)
            curve.append({"step": steps, "promoted_to": lesson or "full level"})
            print(json.dumps(curve[-1]), flush=True)
        if iteration % 5 == 0 and finished:
            window = np.array(finished[-50:])
            record = {
                "step": steps,
                "wall": round(time.time() - start),
                "episodes": len(finished),
                "lesson": lesson or "full",
                "success50": round(float(window[:, 0].mean()), 3),
                "seen50": round(float(window[:, 1].mean()), 2),
                "return50": round(float(window[:, 2].mean()), 2),
                "steps_per_s": round(steps / (time.time() - start)),
            }
            curve.append(record)
            print(json.dumps(record), flush=True)
    envs.close()
    evaluation = evaluate(agent, args.env, args.level, args.eval_episodes)
    print(json.dumps({"heldout_full_level": evaluation}), flush=True)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as handle:
            json.dump({"args": vars(args), "steps": steps, "curve": curve, "heldout_full_level": evaluation}, handle, indent=1)


if __name__ == "__main__":
    main()
