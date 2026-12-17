"""Gates for the opt-in Ops RL contract, independent of the frozen release."""
from pathlib import Path

import gymnasium as gym
import numpy as np
import pytest

from ghostline.env import GhostlineEnv
from ghostline.onnx_contract import environment_fingerprint
from ghostline.ops_benchmark import summarize
from ghostline.ops_env import OPS_ENVIRONMENT_ID, GhostlineOpsEnv, ops_environment_fingerprint
from ghostline.ops_seeds import OPS_RESERVED_FINAL_SEED_START, ops_seed


def test_registered_and_deterministic():
    with gym.make(OPS_ENVIRONMENT_ID, tier=3) as left, gym.make(OPS_ENVIRONMENT_ID, tier=3) as right:
        old = gym.make("GhostlineEnv-v1")
        try:
            assert old.observation_space == left.observation_space
            assert old.action_space == left.action_space
        finally:
            old.close()
        seed = ops_seed("validation", 3, 19)
        a, info = left.reset(seed=seed)
        b, _ = right.reset(seed=seed)
        assert info["ruleset"] == "ops" and info["contract"] == OPS_ENVIRONMENT_ID
        for stage in range(48):
            assert left.observation_space.contains(a)
            for key in a:
                np.testing.assert_array_equal(a[key], b[key])
            legal = np.flatnonzero(a["action_mask"])
            move = int(legal[(stage * 7) % len(legal)])
            a, reward_a, done_a, stop_a, _ = left.step(move)
            b, reward_b, done_b, stop_b, _ = right.step(move)
            assert (reward_a, done_a, stop_a) == (reward_b, done_b, stop_b)
            if done_a or stop_a:
                break


@pytest.mark.parametrize("tier", [1, 3, 6])
def test_batched_observation_matches_scalar_reference(tier):
    env = GhostlineOpsEnv(tier=tier)
    try:
        for index in (5, 911):
            obs, _ = env.reset(seed=ops_seed("validation", tier, index))
            for step in range(28):
                intel = env._perceived_entity_positions(env._security_percepts())
                np.testing.assert_array_equal(obs["local_grid"], GhostlineEnv._local_grid(env, intel))
                np.testing.assert_array_equal(obs["rays"], GhostlineEnv._rays(env, intel))
                actions = np.flatnonzero(obs["action_mask"])
                obs, _, terminated, truncated, _ = env.step(int(actions[(step * 19) % len(actions)]))
                if terminated or truncated:
                    break
    finally:
        env.close()


def test_split_isolation_and_original_fingerprint():
    names = ("train", "validation", "parity", "confirmation")
    all_seeds = {
        ops_seed(split, tier, i)
        for split in names
        for tier in range(1, 7)
        for i in (0, 99_999)
    }
    assert len(all_seeds) == 48
    assert 8_700_000 < min(all_seeds) < max(all_seeds) < OPS_RESERVED_FINAL_SEED_START
    assert ops_environment_fingerprint() != environment_fingerprint()
    for split, tier, offset in (("final", 1, 0), ("train", 0, 0), ("train", 1, 100_000)):
        with pytest.raises(ValueError):
            ops_seed(split, tier, offset)


def test_matching_excludes_censored_runs():
    base = {"completed": True, "success": False, "damage": 2, "detections": 1, "max_trace": 90}
    success = base | {"success": True, "damage": 0, "detections": 0}
    incomplete = base | {"completed": False}
    summary = summarize([
        {"tier": 3, "transfer": base, "candidate": success},
        {"tier": 3, "transfer": success, "candidate": incomplete},
    ])["3"]
    assert summary["candidate"]["capped"] == 1
    assert summary["candidate_vs_transfer"] == {
        "paired": 1,
        "candidate_only_success": 1,
        "transfer_only_success": 0,
        "candidate_only_clean_extraction": 1,
        "transfer_only_clean_extraction": 0,
        "success_rate_delta": 1.,
        "mcnemar_exact_two_sided_p": 1.,
    }


def test_gae_has_no_bootstrap_through_episode_end():
    torch = pytest.importorskip("torch")
    from ghostline.ops_train import generalized_advantages

    rewards = torch.tensor([[0.], [2.], [5.]])
    values = torch.tensor([[1.], [1.], [1.]])
    ends = torch.tensor([[False], [True], [True]])
    result = generalized_advantages(rewards, values, ends, torch.tensor([999.]))
    assert result[1].item() == 1.
    assert result[2].item() == 4.


def test_candidate_checkpoint_is_not_accepted_as_classic(tmp_path: Path):
    torch = pytest.importorskip("torch")
    from ghostline.model import UniversalGhostlinePolicy, load_policy
    from ghostline.ops_policy import load_ops_policy, save_ops_policy

    torch.set_num_threads(1)
    policy = UniversalGhostlinePolicy(recurrent_size=256)
    checkpoint = tmp_path / "ops.pt"
    save_ops_policy(policy, checkpoint)
    reloaded = load_ops_policy(checkpoint)
    for expected, actual in zip(policy.parameters(), reloaded.parameters()):
        torch.testing.assert_close(expected, actual)
    with pytest.raises(RuntimeError, match="stale environment"):
        load_policy(checkpoint)
    with pytest.raises(FileExistsError):
        save_ops_policy(policy, checkpoint)


def test_hidden_actor_state_cannot_change_ops_tensors():
    """LOS-hidden guard mutations should not leak via rows, grid or rays."""
    from ghostline.types import GuardGrade, GuardMode

    env = GhostlineOpsEnv(tier=3)
    try:
        env.reset(seed=ops_seed("validation", 3, 479))
        hidden = [g for g in env.sim.level.guards if not env.sim.player_can_track_security(g.position)]
        assert hidden, "expected at least one unseen patrol on the fixture"
        guard = hidden[0]
        before = env._observation()
        moved = False
        for delta in ((12, 0), (-12, 0), (0, 12), (0, -12)):
            target = guard.position + np.asarray(delta, np.float32)
            if env.sim._can_occupy(target, 6.) and not env.sim.player_can_track_security(target):
                guard.position[:] = target
                moved = True
                break
        assert moved, "expected a nearby hidden tile for the fixture"
        guard.mode = GuardMode.CHASE
        guard.grade = GuardGrade.ELITE
        guard.facing += 0.9
        guard.velocity[:] = (-30, 80)
        env.sim._update_player_intel()
        after = env._observation()
        for key in before:
            np.testing.assert_array_equal(after[key], before[key])
    finally:
        env.close()
