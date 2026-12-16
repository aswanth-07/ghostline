"""Opt-in "stealth" ruleset layered on the frozen Ghostline simulation.

The released simulation is hashed into the published model's fingerprint, so it
cannot change.  ``StealthSimulation`` subclasses it and changes only what the
design review found broken, each behind a switch in :class:`RulesSpec`:

* Security is only visible in line of sight (``fog_of_war``).  The released
  sound and memory observation paths then start working as written.
* A chasing guard follows your last seen position, not your live position
  through walls (``chase_needs_sight``), and radios the team once per sighting
  instead of every tick (``alert_once_per_sighting``).
* Dashing makes noise in pings, not a continuous position feed
  (``dash_noise_interval``), and chasers keep pace with a walking runner
  (``chase_speed_ratios``), so breaking line of sight beats holding Dash.
* The disruption pulse dazzles guards and breaks a chase (``pulse_dazzle_seconds``).
* Cameras radio the nearest guard (``camera_dispatch``).  A lockdown sends
  every guard to your position (``lockdown_alert``) and seals the extraction
  relay until trace falls back below ``lockdown_release_trace``
  (``lockdown_seals_exit``), so a loud run has to go quiet before it can leave.
* Completing the quota no longer pins trace near the drone threshold
  (``trace_floor_scale``), drones can actually catch a walking runner
  (``drone_speed_scale``), and the contract timer matters (``time_scale``).

``RulesSpec.classic()`` turns every switch off and reproduces the released
mechanics exactly, which ``tests/test_stealth.py`` checks.
"""

from __future__ import annotations

from dataclasses import dataclass, fields, replace
from typing import Any

import numpy as np

from ghostline.config import (
    DETECTION_GRACE_SECONDS,
    GUARD_CHASE_SPEED_RATIOS,
    GUARD_GRADE_SPEED_MULTIPLIERS,
    GUARD_PATROL_DWELL_SECONDS,
    GUARD_SEARCH_DURATION_MULTIPLIERS,
    GUARD_STRIKE_WINDUP_SECONDS,
    GUARD_VISION_BASE_DISTANCE,
    GUARD_VISION_COSINE,
    GUARD_VISION_DISTANCE_PER_ALERT,
    PLAYER_SPEED,
    PULSE_RADIUS,
    SIM_HZ,
)
from ghostline.simulation import GhostlineSimulation, norm
from ghostline.types import GuardMode, SimEvent


@dataclass(frozen=True)
class RulesSpec:
    """Every rule change is a separate switch so ablations stay one-line."""

    fog_of_war: bool = True
    chase_needs_sight: bool = True
    alert_once_per_sighting: bool = True
    dash_noise_interval: float = 0.6
    dash_noise_radius: float = 200.0
    chase_speed_ratios: tuple[float, float, float] | None = (1.00, 1.03, 1.06)
    pulse_dazzle_seconds: float = 1.8
    camera_dispatch: bool = True
    camera_dispatch_radius: float = 520.0
    lockdown_alert: bool = True
    lockdown_seals_exit: bool = True
    lockdown_release_trace: float = 60.0
    trace_floor_scale: float = 0.5
    drone_speed_scale: float = 1.3
    time_scale: float = 0.5

    @classmethod
    def classic(cls) -> "RulesSpec":
        """All switches off: the released v1 mechanics, unchanged."""

        return cls(
            fog_of_war=False,
            chase_needs_sight=False,
            alert_once_per_sighting=False,
            dash_noise_interval=0.0,
            dash_noise_radius=185.0,
            chase_speed_ratios=None,
            pulse_dazzle_seconds=0.0,
            camera_dispatch=False,
            lockdown_alert=False,
            lockdown_seals_exit=False,
            trace_floor_scale=1.0,
            drone_speed_scale=1.0,
            time_scale=1.0,
        )

    @classmethod
    def stealth(cls) -> "RulesSpec":
        return cls()

    @classmethod
    def from_name(cls, name: str | "RulesSpec" | None) -> "RulesSpec":
        if isinstance(name, RulesSpec):
            return name
        if name in (None, "stealth"):
            return cls.stealth()
        if name in ("classic", "v1"):
            return cls.classic()
        raise ValueError(f"unknown ruleset {name!r}; use 'stealth' or 'classic'")

    def with_changes(self, **changes: Any) -> "RulesSpec":
        valid = {item.name for item in fields(self)}
        unknown = set(changes) - valid
        if unknown:
            raise ValueError(f"unknown rule switches: {sorted(unknown)}")
        return replace(self, **changes)

    @property
    def label(self) -> str:
        if self == RulesSpec.classic():
            return "classic"
        if self == RulesSpec.stealth():
            return "stealth"
        return "custom"

    def as_dict(self) -> dict[str, Any]:
        return {item.name: getattr(self, item.name) for item in fields(self)}


RULE_PRESETS = ("stealth", "classic")


class StealthSimulation(GhostlineSimulation):
    """The released simulation with the :class:`RulesSpec` changes applied."""

    def __init__(
        self,
        *,
        seed: int = 0,
        tier: int = 1,
        rules: RulesSpec | str | None = None,
        layout: str = "classic",
    ):
        from ghostline.generation import LevelGenerator
        from ghostline.stealth.facility import LAYOUTS, FacilityLevelGenerator

        if layout not in LAYOUTS:
            raise ValueError(f"layout must be one of {LAYOUTS}")
        self.rules = RulesSpec.from_name(rules)
        self.layout = layout
        self._layout_generator = FacilityLevelGenerator() if layout == "facility" else LevelGenerator()
        super().__init__(seed=seed, tier=tier)

    # ------------------------------------------------------------------ reset
    def reset(self, *, seed: int | None = None, tier: int | None = None) -> None:
        self._dazzled: dict[int, float] = {}
        self._next_dash_noise_tick = 0
        self._camera_was_detected: dict[int, bool] = {}
        self._lost_sight: dict[int, float] = {}
        self._last_chase_tick: dict[int, int] = {}
        self.lockdowns = 0
        self.seen_seconds = 0.0
        self.chase_seconds = 0.0
        self.camera_dispatches = 0
        # The frozen base class builds a classic LevelGenerator in __init__;
        # swap in the chosen layout before every level is generated.
        self.generator = self._layout_generator
        super().reset(seed=seed, tier=tier)
        if self.rules.time_scale != 1.0:
            self.level.mission_seconds = max(30, int(round(self.level.mission_seconds * self.rules.time_scale)))

    # ------------------------------------------------------------- perception
    def player_can_track_security(self, position: np.ndarray) -> bool:
        if not self.rules.fog_of_war:
            return super().player_can_track_security(position)
        return self.player_can_see(position)

    def visible(self, origin: np.ndarray, facing: float, target: np.ndarray, *, distance: float, cosine: float) -> bool:
        if self._dazzled:
            for guard in self.level.guards:
                if guard.position is origin and self._dazzled.get(guard.guard_id, 0.0) > 0.0:
                    return False
        return super().visible(origin, facing, target, distance=distance, cosine=cosine)

    # ------------------------------------------------------------------ ticks
    def _tick(self, action: Any, *, allow_pulse: bool) -> None:
        dt = 1.0 / SIM_HZ
        if self._dazzled:
            for guard_id in list(self._dazzled):
                remaining = self._dazzled[guard_id] - dt
                if remaining <= 0.0:
                    del self._dazzled[guard_id]
                else:
                    self._dazzled[guard_id] = remaining
        was_lockdown = self.lockdown
        super()._tick(action, allow_pulse=allow_pulse)
        if any(guard.mode == GuardMode.CHASE for guard in self.level.guards):
            self.chase_seconds += dt
        if self.rules.lockdown_alert and self.lockdown and not was_lockdown:
            self._facility_alert()

    def _update_cameras(self, dt: float) -> None:
        super()._update_cameras(dt)
        if not self.rules.camera_dispatch:
            return
        for camera in self.level.cameras:
            was = self._camera_was_detected.get(camera.camera_id, False)
            self._camera_was_detected[camera.camera_id] = camera.detected
            if camera.detected and not was:
                self._dispatch_from_camera(camera.position)

    def _dispatch_from_camera(self, camera_position: np.ndarray) -> None:
        candidates = [
            guard for guard in self.level.guards
            if guard.mode not in (GuardMode.CHASE, GuardMode.INVESTIGATE)
            and guard.radio_jammed_for <= 0.0
            and norm(guard.position - camera_position) <= self.rules.camera_dispatch_radius
        ]
        if not candidates:
            return
        guard = min(candidates, key=lambda item: (norm(item.position - self.player), item.guard_id))
        guard.mode = GuardMode.INVESTIGATE
        guard.mode_seconds = 4.0 * GUARD_SEARCH_DURATION_MULTIPLIERS[int(guard.grade)]
        guard.last_known = self.player.copy()
        guard.patrol_pause_seconds = 0.0
        guard.stimulus = "radio"
        self.camera_dispatches += 1
        self.events.append(SimEvent("camera_dispatch", tuple(guard.position)))

    def _facility_alert(self) -> None:
        for guard in self.level.guards:
            if guard.mode == GuardMode.CHASE or guard.radio_jammed_for > 0.0:
                continue
            guard.mode = GuardMode.INVESTIGATE
            guard.mode_seconds = 5.0 * GUARD_SEARCH_DURATION_MULTIPLIERS[int(guard.grade)]
            guard.last_known = self.player.copy()
            guard.patrol_pause_seconds = 0.0
            guard.stimulus = "radio"
        self.events.append(SimEvent("facility_alert", tuple(self.player)))

    def _broadcast_noise(self, *, radius: float) -> None:
        interval = self.rules.dash_noise_interval
        if interval > 0.0:
            if self.elapsed_ticks < self._next_dash_noise_tick:
                return
            self._next_dash_noise_tick = self.elapsed_ticks + max(1, int(round(interval * SIM_HZ)))
            radius = self.rules.dash_noise_radius
        super()._broadcast_noise(radius=radius)

    def _activate_pulse(self) -> None:
        charges = self.pulse_charges
        super()._activate_pulse()
        if self.rules.pulse_dazzle_seconds <= 0.0 or self.pulse_charges == charges:
            return
        for guard in self.level.guards:
            if norm(guard.position - self.player) > PULSE_RADIUS:
                continue
            self._dazzled[guard.guard_id] = self.rules.pulse_dazzle_seconds
            guard.awareness = 0.0
            guard.attack_windup = 0.0
            if guard.mode in (GuardMode.CHASE, GuardMode.SUSPICIOUS):
                guard.mode = GuardMode.SEARCH
                guard.mode_seconds = max(guard.mode_seconds, 2.5)

    def _update_hacking(self, dt: float) -> None:
        completed = self.hacks_completed
        trace_before = self.trace
        super()._update_hacking(dt)
        if self.hacks_completed == completed or self.rules.trace_floor_scale == 1.0:
            return
        self.trace_floor *= self.rules.trace_floor_scale
        self.trace = max(trace_before, self.trace_floor + 4.0)

    def _update_trace(self, dt: float) -> None:
        was_lockdown = self.lockdown
        super()._update_trace(dt)
        if self._was_seen:
            self.seen_seconds += dt
        if self.lockdown and not was_lockdown:
            self.lockdowns += 1
        if (
            self.rules.lockdown_seals_exit
            and self.lockdown
            and self.trace < self.rules.lockdown_release_trace
        ):
            # Lockdown is a state under these rules: it lifts once the runner
            # has stayed out of sight long enough for trace to decay.
            self.lockdown = False
            self.events.append(SimEvent("lockdown_lifted", tuple(self.player)))

    def _check_extraction(self) -> None:
        if self.rules.lockdown_seals_exit and self.lockdown:
            return
        super()._check_extraction()

    def _update_drones(self, dt: float) -> None:
        scale = self.rules.drone_speed_scale
        if scale == 1.0:
            super()._update_drones(dt)
            return
        before = {drone.drone_id: drone.position.copy() for drone in self.drones}
        super()._update_drones(dt)
        for drone in self.drones:
            start = before.get(drone.drone_id)
            if start is None or drone.disabled_for > 0.0:
                continue
            moved = drone.position - start
            if norm(moved) > 0.0:
                self._move_mobile(drone.position, moved * (scale - 1.0), radius=8.0)

    def _update_guards(self, dt: float) -> None:
        rules = self.rules
        if not (rules.chase_needs_sight or rules.alert_once_per_sighting or rules.chase_speed_ratios):
            super()._update_guards(dt)
            return
        # Mirrors GhostlineSimulation._update_guards; the marked lines differ.
        chase_ratios = rules.chase_speed_ratios or GUARD_CHASE_SPEED_RATIOS
        self._seen_by_guard = False
        for guard in self.level.guards:
            guard.hit_cooldown = max(0.0, guard.hit_cooldown - dt)
            guard.radio_jammed_for = max(0.0, guard.radio_jammed_for - dt)
            has_sight = self.visible(
                guard.position,
                guard.facing,
                self.player,
                distance=GUARD_VISION_BASE_DISTANCE + GUARD_VISION_DISTANCE_PER_ALERT * self.alert_tier,
                cosine=GUARD_VISION_COSINE,
            )
            if has_sight:
                grace = max(0.38, DETECTION_GRACE_SECONDS - 0.05 * self.alert_tier)
                guard.awareness = min(1.0, guard.awareness + dt / grace)
                guard.last_known = self.player.copy()
                if guard.awareness >= 0.18 and guard.mode in (GuardMode.PATROL, GuardMode.RETURN):
                    guard.mode = GuardMode.SUSPICIOUS
                    guard.mode_seconds = max(guard.mode_seconds, 0.7)
                    guard.stimulus = "eye"
            else:
                guard.awareness = max(0.0, guard.awareness - 1.8 * dt)
            if has_sight:
                self._lost_sight.pop(guard.guard_id, None)
            elif guard.mode == GuardMode.CHASE:
                self._lost_sight[guard.guard_id] = self._lost_sight.get(guard.guard_id, 0.0) + dt
            sees_player = guard.awareness >= 1.0
            if sees_player:
                self._seen_by_guard = True
                newly_chasing = guard.mode != GuardMode.CHASE
                # CHANGED: re-acquiring the same runner within three seconds
                # continues one detection instead of counting a new one.
                recent = self.elapsed_ticks - self._last_chase_tick.get(guard.guard_id, -10**9) <= 3 * SIM_HZ
                if newly_chasing and not (rules.chase_needs_sight and recent):
                    self.detections += 1
                    self.events.append(SimEvent("detected", tuple(self.player)))
                guard.mode = GuardMode.CHASE
                guard.mode_seconds = 2.6 * GUARD_SEARCH_DURATION_MULTIPLIERS[int(guard.grade)]
                guard.last_known = self.player.copy()
                guard.stimulus = "eye"
                # CHANGED: radio once per sighting, not every tick in view.
                if guard.radio_jammed_for <= 0.0 and (newly_chasing or not rules.alert_once_per_sighting):
                    self._share_alert(guard)
            elif guard.mode == GuardMode.CHASE:
                guard.mode_seconds -= dt
                # CHANGED: a chaser that reaches the last seen spot without
                # regaining sight starts searching instead of homing through walls.
                lost_at_last_known = (
                    rules.chase_needs_sight
                    and self._lost_sight.get(guard.guard_id, 0.0) >= 0.5
                    and norm(guard.last_known - guard.position) < 18.0
                )
                if guard.mode_seconds <= 0.0 or lost_at_last_known:
                    guard.mode = GuardMode.SEARCH
                    guard.mode_seconds = 3.5 * GUARD_SEARCH_DURATION_MULTIPLIERS[int(guard.grade)]
            elif guard.mode in (GuardMode.SUSPICIOUS, GuardMode.INVESTIGATE, GuardMode.SEARCH):
                guard.mode_seconds -= dt
                if guard.mode_seconds <= 0.0:
                    guard.mode = GuardMode.RETURN
                    guard.stimulus = "patrol"
                    self.events.append(SimEvent("guard_clear", tuple(guard.position)))

            if guard.mode == GuardMode.CHASE:
                self._last_chase_tick[guard.guard_id] = self.elapsed_ticks
                # CHANGED: chase the live position only while the guard can see it.
                target = self.player if (has_sight or not rules.chase_needs_sight) else guard.last_known
                speed = PLAYER_SPEED * chase_ratios[int(guard.grade)]
            elif guard.mode == GuardMode.SUSPICIOUS:
                target, speed = guard.last_known, 0.0
            elif guard.mode in (GuardMode.INVESTIGATE, GuardMode.SEARCH):
                target, speed = guard.last_known, 69.0
            else:
                target, speed = guard.patrol[guard.patrol_index], 54.0
                if guard.patrol_pause_seconds > 0.0:
                    guard.patrol_pause_seconds = max(0.0, guard.patrol_pause_seconds - dt)
                    speed = 0.0
                    scan_direction = 1.0 if (guard.guard_id + guard.patrol_index) % 2 == 0 else -1.0
                    guard.facing += scan_direction * 0.72 * dt
                    if guard.patrol_pause_seconds <= 0.0:
                        guard.patrol_index = (guard.patrol_index + 1) % len(guard.patrol)
                        target = guard.patrol[guard.patrol_index]
                elif norm(target - guard.position) < 14.0:
                    guard.patrol_pause_seconds = GUARD_PATROL_DWELL_SECONDS[int(guard.grade)]
                    speed = 0.0

            if guard.mode != GuardMode.CHASE:
                speed *= GUARD_GRADE_SPEED_MULTIPLIERS[int(guard.grade)]
            self._move_agent(guard, target, speed, dt)
            if guard.mode == GuardMode.SEARCH and norm(guard.last_known - guard.position) < 18.0:
                turn = 1.0 if guard.guard_id % 2 == 0 else -1.0
                guard.facing += turn * 1.45 * dt
            in_tackle_range = guard.mode == GuardMode.CHASE and norm(guard.position - self.player) <= 20.0
            if in_tackle_range and guard.hit_cooldown <= 0.0 and self.damage_cooldown <= 0.0:
                guard.attack_windup += dt
                if guard.attack_windup >= GUARD_STRIKE_WINDUP_SECONDS:
                    guard.hit_cooldown = 1.8
                    guard.attack_windup = 0.0
                    self._damage(guard.position, source_kind="guard")
                    guard.mode = GuardMode.SEARCH
                    guard.mode_seconds = 1.8 * GUARD_SEARCH_DURATION_MULTIPLIERS[int(guard.grade)]
                    guard.awareness = 0.0
                    guard.last_known = self.player.copy()
                    guard.stimulus = "eye"
            else:
                guard.attack_windup = max(0.0, guard.attack_windup - 2.5 * dt)

    # ------------------------------------------------------------- reporting
    def terminal_info(self) -> dict[str, Any]:
        info = super().terminal_info()
        info.update(
            ruleset=self.rules.label,
            seen_seconds=self.seen_seconds,
            chase_seconds=self.chase_seconds,
            camera_dispatches=self.camera_dispatches,
            lockdowns=self.lockdowns,
        )
        return info
