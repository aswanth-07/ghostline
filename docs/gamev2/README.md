# Game v2 working notes

Supporting material for the game v2 work (stealth rules, fast environments and
the facility map). The plan itself is [wiki/improvement-plan.md](../../wiki/improvement-plan.md).

## Reviews

Five independent reviews of the released game that the plan is built on:

- [Map and level design](reviews/map.md)
- [Enemies and security](reviews/mobs.md)
- [Core loop and game feel](reviews/loop.md)
- [RL environment](reviews/rlenv.md)
- [Learning and curriculum](reviews/learn.md)

Script paths mentioned in the reviews refer to the reviewers' scratch
directories and are not part of the repository.

## Benchmarks

30 episodes per cell on the stealth dev seeds, from `scripts/stealth_benchmark.py`:

- [Classic map](benchmarks/classic-map.md): classic and stealth rules, rush and teacher bots.
- [Facility map](benchmarks/facility-map.md): the same on map v2.

## Screenshots

Map v2, old map above or left, facility map below or right:

- Full map overviews: [Level 2](screenshots/v2_map_before_after_L2.png), [Level 4](screenshots/v2_map_before_after_L4.png), [Level 6](screenshots/v2_map_before_after_L6.png)
- Gameplay frames: [Level 2](screenshots/v2_play_before_after_L2.png), [Level 4](screenshots/v2_play_before_after_L4.png), [Level 6](screenshots/v2_play_before_after_L6.png)

Stealth rules on the classic map:

- [Fog of war, classic and stealth rules side by side, Level 4](screenshots/compare_L4.png) and [Level 6](screenshots/compare_L6.png)
- [Camera dispatching a guard](screenshots/stealth_camera_dispatch.png), [pulse dazzle](screenshots/stealth_pulse.png), [guard searching](screenshots/stealth_search.png), [lockdown](screenshots/stealth_lockdown.png), [exit sealed](screenshots/stealth_exit_sealed.png)
