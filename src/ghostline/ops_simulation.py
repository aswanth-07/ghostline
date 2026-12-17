"""Operations mechanics, isolated from the published Ghostline v1 contract."""
from __future__ import annotations

from dataclasses import dataclass, field
import math

import numpy as np

from ghostline.config import (
    DETECTION_GRACE_SECONDS,
    DRONE_STRIKE_WINDUP_SECONDS,
    GUARD_CHASE_SPEED_RATIOS,
    GUARD_GRADE_SPEED_MULTIPLIERS,
    GUARD_PATROL_DWELL_SECONDS,
    GUARD_STRIKE_WINDUP_SECONDS,
    GUARD_VISION_BASE_DISTANCE,
    GUARD_VISION_COSINE,
    GUARD_VISION_DISTANCE_PER_ALERT,
    PLAYER_SPEED,
    PULSE_RADIUS,
    SIM_HZ,
)
from ghostline.generation import tile_center, world_to_tile
from ghostline.ops_generation import OpsLevelGenerator
from ghostline.simulation import GhostlineSimulation, norm, unit
from ghostline.types import Drone, Guard, GuardGrade, GuardMode, SimEvent

_CARDINALS = ((1, 0), (0, 1), (-1, 0), (0, -1))
_SEARCH_STEPS = (1, 2, 0)
_SEARCH_TIME = (2.25, 3.4, 1.7)
_RADIO_RANGE = 380.0
_RADIO_DELAY_TICKS = 21  # Interrupt a confirmed radio call with a pulse.
_RADIO_COOLDOWN_TICKS = 108
_NOISE_INTERVAL_TICKS = 24


@dataclass
class _GuardMemory:
    radio_at: int = 0
    noise_at: int = 0
    disoriented_for: float = 0.0
    search_points: list[np.ndarray] = field(default_factory=list)
    search_index: int = 0
    search_pause: float = 0.0
    post_angle: float = 0.0


class GhostlineOpsSimulation(GhostlineSimulation):
    """Same input protocol as v1; enemies reason from bounded sensory evidence."""

    ruleset = "ops"

    def __init__(self, *, seed: int = 0, tier: int = 1):
        self.generator = OpsLevelGenerator()
        self.seed = int(seed)
        self.tier = int(tier)
        self.reset(seed=seed, tier=tier)

    def reset(self, *, seed: int | None = None, tier: int | None = None) -> None:
        super().reset(seed=seed, tier=tier)
        self._ops_guards: dict[int, _GuardMemory] = {}
        self._drone_report: tuple[int, np.ndarray] | None = None
        self._drone_fix: np.ndarray | None = None
        self._drone_fix_at = -1
        self._drone_fix_until = 0
        for guard in self.level.guards:
            post = guard.patrol[0]
            direction = next((point - post for point in guard.patrol[1:] if norm(point - post) > 1), None)
            angle = math.atan2(float(direction[1]), float(direction[0])) if direction is not None else 0.0
            guard.facing = angle
            self._ops_guards[guard.guard_id] = _GuardMemory(post_angle=angle)
        self._update_player_intel()

    def player_can_track_security(self, position: np.ndarray) -> bool:
        """An active Operations contact must be in range and in line of sight."""
        return self.player_can_see(position)

    def player_guard_audible_estimate(self, guard: Guard) -> None:
        # Ops has audio atmosphere and public alarm cues, not tracked sound
        # contacts. In particular, no hidden guard role or mode enters a row.
        return None

    def _update_player_intel(self) -> None:
        # Keep the native minimap and inherited observation fallback on the
        # current visibility set, without v1's transponder or memory rows.
        self.security_intel.clear()
        super()._update_player_intel()

    def _ops_event(self, name: str, guard: Guard) -> None:
        self.events.append(SimEvent(name, tuple(guard.position), float(guard.grade)))

    def _ops_memory(self, guard: Guard) -> _GuardMemory:
        memory = self._ops_guards.get(guard.guard_id)
        if memory is None:
            memory = _GuardMemory(post_angle=guard.facing)
            self._ops_guards[guard.guard_id] = memory
        return memory

    @staticmethod
    def _aim(guard: Guard, point: np.ndarray, max_turn: float) -> None:
        delta = point - guard.position
        if norm(delta) < 1e-6:
            return
        desired = math.atan2(float(delta[1]), float(delta[0]))
        diff = (desired - guard.facing + math.pi) % math.tau - math.pi
        guard.facing += max(-max_turn, min(max_turn, diff))

    def _ops_search(self, guard: Guard, memory: _GuardMemory, *, duration: float | None = None) -> None:
        """Take a finite local branch from the last reported tile, never the player."""
        guard.mode = GuardMode.SEARCH
        guard.mode_seconds = _SEARCH_TIME[int(guard.grade)] if duration is None else duration
        origin = tile_center(world_to_tile(guard.last_known))
        points = [origin]
        x, y = world_to_tile(origin)
        for step in range(_SEARCH_STEPS[int(guard.grade)]):
            for offset in range(4):
                index = (guard.guard_id + offset) % 4
                dx, dy = _CARDINALS[index]
                candidate = tile_center((x + dx, y + dy))
                if any(norm(candidate - point) < 1e-6 for point in points):
                    continue
                if self._segment_navigable(points[-1], candidate, radius=7.0):
                    points.append(candidate)
                    x, y = x + dx, y + dy
                    break
            else:
                break
        memory.search_points = points
        memory.search_index = 0
        memory.search_pause = 0.0
        self._guard_waypoints.pop(guard.guard_id, None)

    def _investigate(self, guard: Guard, point: np.ndarray, stimulus: str, duration: float) -> None:
        guard.mode = GuardMode.INVESTIGATE
        guard.mode_seconds = duration
        guard.last_known = point.copy()
        guard.patrol_pause_seconds = 0.0
        guard.stimulus = stimulus
        self._guard_waypoints.pop(guard.guard_id, None)

    def _update_guards(self, dt: float) -> None:
        self._seen_by_guard = False
        alert = self.alert_tier
        max_distance = GUARD_VISION_BASE_DISTANCE + GUARD_VISION_DISTANCE_PER_ALERT * alert

        for guard in self.level.guards:
            memory = self._ops_memory(guard)
            grade = int(guard.grade)
            sentry = guard.grade == GuardGrade.ELITE
            guard.hit_cooldown = max(0.0, guard.hit_cooldown - dt)
            guard.radio_jammed_for = max(0.0, guard.radio_jammed_for - dt)
            memory.disoriented_for = max(0.0, memory.disoriented_for - dt)
            if memory.disoriented_for > 0.0:
                guard.velocity[:] = 0.0
                continue
            sight = self.visible(guard.position, guard.facing, self.player, distance=max_distance, cosine=GUARD_VISION_COSINE)
            if sight:
                grace = max(0.46, DETECTION_GRACE_SECONDS - 0.035 * alert)
                guard.awareness = min(1.0, guard.awareness + dt / grace)
                guard.last_known = self.player.copy()
                if guard.awareness >= 0.20 and (
                    guard.mode in (GuardMode.PATROL, GuardMode.RETURN)
                    or (guard.mode == GuardMode.SUSPICIOUS and guard.stimulus != "eye")
                ):
                    guard.mode = GuardMode.SUSPICIOUS
                    guard.mode_seconds = 0.65
                    guard.patrol_pause_seconds = 0.0
                    guard.stimulus = "eye"
                    self._ops_event("guard_suspect", guard)
            else:
                guard.awareness = max(0.0, guard.awareness - 1.9 * dt)

            if sight and (guard.awareness >= 1.0 or guard.mode == GuardMode.CHASE):
                if guard.mode != GuardMode.CHASE:
                    self.detections += 1
                    self.events.append(SimEvent("detected", tuple(self.player)))
                    memory.radio_at = max(memory.radio_at, self.elapsed_ticks + _RADIO_DELAY_TICKS)
                guard.mode = GuardMode.CHASE
                guard.mode_seconds = 0.8
                guard.stimulus = "eye"
                self._seen_by_guard = True
                if guard.radio_jammed_for <= 0 and self.elapsed_ticks >= memory.radio_at:
                    self._share_alert(guard)
                    memory.radio_at = self.elapsed_ticks + _RADIO_COOLDOWN_TICKS
            elif guard.mode == GuardMode.CHASE:
                guard.mode_seconds -= dt
                if guard.mode_seconds <= 0.0 or norm(guard.last_known - guard.position) <= 10.0:
                    self._ops_search(guard, memory)
                    self._ops_event("guard_lost", guard)
            elif guard.mode == GuardMode.SUSPICIOUS:
                guard.mode_seconds -= dt
                if guard.mode_seconds <= 0.0:
                    if sentry and guard.stimulus == "sound":
                        guard.mode = GuardMode.RETURN
                        guard.stimulus = "patrol"
                        self._ops_event("guard_clear", guard)
                    else:
                        self._investigate(guard, guard.last_known, guard.stimulus, 1.8)
            elif guard.mode == GuardMode.INVESTIGATE:
                guard.mode_seconds -= dt
                if guard.mode_seconds <= 0.0 or norm(guard.last_known - guard.position) <= 12.0:
                    self._ops_search(guard, memory)
            elif guard.mode == GuardMode.SEARCH:
                guard.mode_seconds -= dt
                if guard.mode_seconds <= 0.0:
                    guard.mode = GuardMode.RETURN
                    guard.stimulus = "patrol"
                    self._ops_event("guard_clear", guard)

            if guard.mode == GuardMode.CHASE:
                target = guard.last_known if sight else tile_center(world_to_tile(guard.last_known))
                speed = PLAYER_SPEED * GUARD_CHASE_SPEED_RATIOS[grade]
            elif guard.mode == GuardMode.SUSPICIOUS:
                target, speed = guard.last_known, 0.0
                self._aim(guard, target, 5.0 * dt)
            elif guard.mode == GuardMode.INVESTIGATE:
                target, speed = guard.last_known, 71.0 if grade == 1 else 62.0
            elif guard.mode == GuardMode.SEARCH:
                if not memory.search_points:  # For injected fixtures and inherited state transitions.
                    self._ops_search(guard, memory)
                target = memory.search_points[memory.search_index]
                speed = 65.0
                if norm(target - guard.position) <= 9.0:
                    speed = 0.0
                    guard.facing += (1 if guard.guard_id % 2 == 0 else -1) * 2.1 * dt
                    memory.search_pause += dt
                    if memory.search_pause >= 0.30 and memory.search_index + 1 < len(memory.search_points):
                        memory.search_index += 1
                        memory.search_pause = 0.0
            else:
                if sentry:
                    guard.patrol_index = 0
                target = guard.patrol[guard.patrol_index]
                speed = 52.0 if grade == 0 else 58.0
                if sentry and norm(target - guard.position) <= 10.0:
                    guard.mode = GuardMode.PATROL
                    guard.facing = memory.post_angle + 0.7 * math.sin(self.elapsed_seconds * 1.85 + guard.guard_id)
                    speed = 0.0
                elif guard.patrol_pause_seconds > 0.0:
                    guard.patrol_pause_seconds = max(0.0, guard.patrol_pause_seconds - dt)
                    speed = 0.0
                    turn = 1 if (guard.guard_id + guard.patrol_index) % 2 == 0 else -1
                    guard.facing += turn * 1.05 * dt
                    if guard.patrol_pause_seconds <= 0.0:
                        guard.patrol_index = (guard.patrol_index + 1) % len(guard.patrol)
                elif norm(target - guard.position) <= 12.0:
                    guard.mode = GuardMode.PATROL
                    guard.patrol_pause_seconds = GUARD_PATROL_DWELL_SECONDS[grade]
                    speed = 0.0

            # A committed wind-up is stationary. Break sight or get out of range
            # before impact instead of taking misleading contact damage.
            attack_ready = sight and guard.mode == GuardMode.CHASE and guard.hit_cooldown <= 0.0 and self.damage_cooldown <= 0.0
            if attack_ready and norm(self.player - guard.position) <= 21.0:
                guard.attack_windup += dt
                speed = 0.0
                self._aim(guard, self.player, 10.0 * dt)
                if guard.attack_windup >= GUARD_STRIKE_WINDUP_SECONDS:
                    guard.hit_cooldown = 1.8
                    guard.attack_windup = 0.0
                    self._damage(guard.position, source_kind="guard")
            else:
                guard.attack_windup = 0.0

            if speed > 0.0:
                if guard.mode != GuardMode.CHASE:
                    speed *= GUARD_GRADE_SPEED_MULTIPLIERS[grade]
                self._move_agent(guard, target, speed, dt)
            else:
                guard.velocity[:] = 0.0

    def _broadcast_noise(self, *, radius: float) -> None:
        # The sound reports a tile, not a live position. Continuous dash feet
        # emit at a bounded cadence and cannot overwrite a confirmed contact.
        estimate = tile_center(world_to_tile(self.player))
        for guard in self.level.guards:
            memory = self._ops_memory(guard)
            separation = norm(guard.position - self.player)
            if (
                guard.mode == GuardMode.CHASE or memory.disoriented_for > 0.0
                or self.elapsed_ticks < memory.noise_at or separation > radius
                or (guard.mode in (GuardMode.SUSPICIOUS, GuardMode.INVESTIGATE, GuardMode.SEARCH) and guard.stimulus in ("eye", "radio"))
            ):
                continue
            # Furniture/partitions damp a sound but don't make rooms soundproof.
            muffled_range = radius * (0.72 if guard.grade == GuardGrade.INTERCEPTOR else 0.58)
            if separation > muffled_range and not self.line_of_sight(guard.position, self.player):
                continue
            memory.noise_at = self.elapsed_ticks + _NOISE_INTERVAL_TICKS
            if guard.grade == GuardGrade.ELITE:
                guard.mode = GuardMode.SUSPICIOUS
                guard.mode_seconds = 0.55
                guard.last_known = estimate.copy()
                guard.stimulus = "sound"
                self._ops_event("guard_suspect", guard)
            else:
                duration = 2.15 if guard.grade == GuardGrade.INTERCEPTOR else 1.55
                self._investigate(guard, estimate, "sound", duration)

    def _share_alert(self, source: Guard) -> None:
        self._ops_event("guard_radio", source)
        self._drone_report = (self.elapsed_ticks, source.last_known.copy())
        eligible = []
        for guard in self.level.guards:
            distance = norm(guard.position - source.position)
            if (
                guard is not source and guard.grade != GuardGrade.ELITE and guard.radio_jammed_for <= 0.0
                and distance <= _RADIO_RANGE and self._ops_memory(guard).disoriented_for <= 0.0
                and guard.mode in (GuardMode.PATROL, GuardMode.RETURN)
            ):
                eligible.append((guard.grade != GuardGrade.INTERCEPTOR, distance, guard.guard_id, guard))
        if eligible:
            responder = min(eligible)[-1]
            self._investigate(responder, source.last_known, "radio", 3.0)

    def _activate_pulse(self) -> None:
        before = self.pulse_charges
        super()._activate_pulse()
        if before == self.pulse_charges:
            return
        for guard in self.level.guards:
            if norm(guard.position - self.player) > PULSE_RADIUS:
                continue
            memory = self._ops_memory(guard)
            memory.disoriented_for = 0.55
            guard.awareness = 0.0
            guard.attack_windup = 0.0
            if guard.mode in (GuardMode.INVESTIGATE, GuardMode.SEARCH, GuardMode.CHASE):
                self._ops_search(guard, memory, duration=2.0)
            elif guard.mode == GuardMode.SUSPICIOUS:
                guard.mode = GuardMode.RETURN
            guard.stimulus = "pulse"
        if any(drone.disabled_for > 0.0 for drone in self.drones):
            self._drone_fix = None
            self._drone_report = None
            self._drone_fix_at = -1

    def _damage(self, source: np.ndarray, *, source_kind: str = "unknown") -> None:
        if self.damage_cooldown > 0.0:
            return
        impact = self.player.copy()
        pursuers = [(guard, guard.last_known.copy()) for guard in self.level.guards if guard.mode == GuardMode.CHASE]
        super()._damage(source, source_kind=source_kind)
        for guard, prior_fix in pursuers:
            if guard.mode != GuardMode.SEARCH:
                continue
            guard.last_known = impact.copy() if self.line_of_sight(guard.position, impact) else prior_fix
            self._ops_search(guard, self._ops_memory(guard), duration=1.8)

    def _update_drones(self, dt: float) -> None:
        level = self.level
        warning = level.drone_trace_threshold - 10.0
        if level.response_drones and not self._drone_warning_emitted and self.trace >= warning and not self.drones:
            self._drone_warning_emitted = True
            self.events.append(SimEvent("drone_warning", tuple(level.extraction), level.drone_trace_threshold))
        if level.response_drones and self.trace >= level.drone_trace_threshold and not self.drones:
            self.drones.append(Drone(0, level.extraction.copy()))
            self.events.append(SimEvent("drone_deployed", tuple(level.extraction)))

        for drone in self.drones:
            drone.hit_cooldown = max(0.0, drone.hit_cooldown - dt)
            if drone.disabled_for > 0.0:
                drone.disabled_for = max(0.0, drone.disabled_for - dt)
                drone.attack_windup = 0.0
                continue
            distance = norm(drone.position - self.player)
            sight = distance <= 185.0 and self.line_of_sight(drone.position, self.player)
            if sight:
                self._drone_fix = self.player.copy()
                self._drone_fix_at = self.elapsed_ticks
                self._drone_fix_until = self.elapsed_ticks + 2 * SIM_HZ
            elif self._drone_report is not None and self._drone_report[0] > self._drone_fix_at:
                report_tick, report_point = self._drone_report
                if self.elapsed_ticks < report_tick + 3 * SIM_HZ:
                    self._drone_fix = report_point.copy()
                    self._drone_fix_at = report_tick
                    self._drone_fix_until = report_tick + 3 * SIM_HZ

            if sight and distance <= 19.0 and drone.hit_cooldown <= 0.0 and self.damage_cooldown <= 0.0:
                drone.attack_windup += dt
                facing = self.player - drone.position
                if norm(facing) > 0.0:
                    drone.facing = math.atan2(float(facing[1]), float(facing[0]))
                if drone.attack_windup >= DRONE_STRIKE_WINDUP_SECONDS:
                    drone.hit_cooldown = 1.8
                    drone.attack_windup = 0.0
                    self._damage(drone.position, source_kind="drone")
                    drone.disabled_for = max(drone.disabled_for, 1.0)
                continue
            drone.attack_windup = 0.0
            if sight:
                goal = self.player
            elif self._drone_fix is not None and self.elapsed_ticks < self._drone_fix_until:
                goal = tile_center(world_to_tile(self._drone_fix))
            else:
                goal = level.extraction
            if norm(goal - drone.position) <= 10.0:
                drone.facing += 1.25 * dt
                continue
            goal_tile = world_to_tile(goal)
            cached = self._drone_waypoints.get(drone.drone_id)
            if cached is None or cached[0] != goal_tile:
                target = self._next_path_point(drone.position, goal)
                self._drone_waypoints[drone.drone_id] = (goal_tile, target.copy())
            else:
                target = cached[1]
            direction = unit(target - drone.position)
            if norm(direction) > 0.0:
                drone.facing = math.atan2(float(direction[1]), float(direction[0]))
            moved = self._move_mobile(
                drone.position, direction * (98.0 + 4.0 * self.alert_tier) * dt, radius=8.0,
            )
            if not moved or norm(target - drone.position) <= 5.0:
                self._drone_waypoints.pop(drone.drone_id, None)
