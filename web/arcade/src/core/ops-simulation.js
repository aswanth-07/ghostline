// Browser port of src/ghostline/ops_simulation.py. The published rules stay
// in simulation.js; Operations never uses the classic policy implicitly.
import {
  DETECTION_GRACE_SECONDS, DRONE_STRIKE_WINDUP_SECONDS, GUARD_CHASE_SPEED_RATIOS,
  GUARD_GRADE_SPEED_MULTIPLIERS, GUARD_MODE, GUARD_PATROL_DWELL_SECONDS,
  GUARD_STRIKE_WINDUP_SECONDS, GUARD_VISION_BASE_DISTANCE, GUARD_VISION_COSINE,
  GUARD_VISION_DISTANCE_PER_ALERT, PLAYER_PERCEPTION_DISTANCE, PLAYER_SPEED, PULSE_RADIUS, SIM_HZ,
} from './config.js';
import { tileCenter, worldToTile } from './generation.js';
import { f32, hypot } from './pymath.js';
import { Simulation } from './simulation.js';

const { PATROL, SUSPICIOUS, INVESTIGATE, SEARCH, CHASE, RETURN } = GUARD_MODE;
const SWEEPER = 1;
const SENTRY = 2;
const CARDINALS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const SEARCH_STEPS = [1, 2, 0];
const SEARCH_TIME = [2.25, 3.4, 1.7];
const RADIO_RANGE = 380.0;
const RADIO_DELAY_TICKS = 21;
const RADIO_COOLDOWN_TICKS = 108;
const NOISE_INTERVAL_TICKS = 24;
const TAU = 2 * Math.PI;

const distance = (a, b) => hypot(f32(a[0] - b[0]), f32(a[1] - b[1]));
const bearing = (from, to) => Math.atan2(f32(to[1] - from[1]), f32(to[0] - from[0]));
const centerOf = point => tileCenter(...worldToTile(point));
const copy = point => new Float32Array(point);
const memoryFor = (postAngle) => ({
  radioAt: 0, noiseAt: 0, disorientedFor: 0, searchPoints: [], searchIndex: 0,
  searchPause: 0, postAngle,
});
const aim = (guard, point, maxTurn) => {
  if (distance(guard.position, point) < 1e-6) return;
  const delta = bearing(guard.position, point) - guard.facing + Math.PI;
  const diff = delta - Math.floor(delta / TAU) * TAU - Math.PI;
  guard.facing += Math.max(-maxTurn, Math.min(maxTurn, diff));
};

export class OpsSimulation extends Simulation {
  get ruleset() { return 'ops'; }

  reset(seed = this.seed, tier = this.tier, level = null) {
    super.reset(seed, tier, level || this.generator.generate(seed | 0, tier | 0, 'ops'));
    this.opsGuards = new Map();
    this.droneReport = null;
    this.droneFix = null;
    this.droneFixAt = -1;
    this.droneFixUntil = 0;
    for (const guard of this.level.guards) {
      const post = guard.patrol[0];
      const direction = guard.patrol.slice(1).find(point => distance(point, post) > 1.0);
      const angle = direction ? bearing(post, direction) : 0.0;
      guard.facing = angle;
      this.opsGuards.set(guard.guardId, memoryFor(angle));
    }
  }

  playerCanTrackSecurity(position) {
    return distance(position, this.player) <= PLAYER_PERCEPTION_DISTANCE &&
      this.lineOfSight(this.player[0], this.player[1], position[0], position[1]);
  }

  opsEvent(name, guard) {
    this.emit(name, guard.position, guard.grade);
  }

  opsMemory(guard) {
    let memory = this.opsGuards.get(guard.guardId);
    if (!memory) {
      memory = memoryFor(guard.facing);
      this.opsGuards.set(guard.guardId, memory);
    }
    return memory;
  }

  opsSearch(guard, memory, duration = SEARCH_TIME[guard.grade]) {
    guard.mode = SEARCH;
    guard.modeSeconds = duration;
    const origin = centerOf(guard.lastKnown);
    const points = [origin];
    let [x, y] = worldToTile(origin);
    for (let step = 0; step < SEARCH_STEPS[guard.grade]; step++) {
      let found = false;
      for (let offset = 0; offset < 4; offset++) {
        const [dx, dy] = CARDINALS[(guard.guardId + offset) % 4];
        const candidate = tileCenter(x + dx, y + dy);
        if (points.some(point => distance(candidate, point) < 1e-6)) continue;
        if (this.segmentNavigable(points[points.length - 1], candidate, 7)) {
          points.push(candidate);
          x += dx;
          y += dy;
          found = true;
          break;
        }
      }
      if (!found) break;
    }
    memory.searchPoints = points;
    memory.searchIndex = 0;
    memory.searchPause = 0.0;
    this.guardWaypoints.delete(guard.guardId);
  }

  investigate(guard, point, stimulus, duration) {
    guard.mode = INVESTIGATE;
    guard.modeSeconds = duration;
    guard.lastKnown = copy(point);
    guard.patrolPauseSeconds = 0.0;
    guard.stimulus = stimulus;
    this.guardWaypoints.delete(guard.guardId);
  }

  updateGuards(dt) {
    this.seenByGuard = false;
    const alert = this.alertTier;
    const maxDistance = GUARD_VISION_BASE_DISTANCE + GUARD_VISION_DISTANCE_PER_ALERT * alert;
    for (const guard of this.level.guards) {
      const memory = this.opsMemory(guard);
      const grade = guard.grade;
      const sentry = grade === SENTRY;
      guard.hitCooldown = Math.max(0.0, guard.hitCooldown - dt);
      guard.radioJammedFor = Math.max(0.0, guard.radioJammedFor - dt);
      memory.disorientedFor = Math.max(0.0, memory.disorientedFor - dt);
      if (memory.disorientedFor > 0.0) {
        guard.velocity.fill(0);
        continue;
      }
      const sight = this.visible(guard.position, guard.facing, this.player, maxDistance, GUARD_VISION_COSINE);
      if (sight) {
        const grace = Math.max(0.46, DETECTION_GRACE_SECONDS - 0.035 * alert);
        guard.awareness = Math.min(1.0, guard.awareness + dt / grace);
        guard.lastKnown = copy(this.player);
        if (guard.awareness >= 0.20 && (
          guard.mode === PATROL || guard.mode === RETURN || (guard.mode === SUSPICIOUS && guard.stimulus !== 'eye')
        )) {
          guard.mode = SUSPICIOUS;
          guard.modeSeconds = 0.65;
          guard.patrolPauseSeconds = 0.0;
          guard.stimulus = 'eye';
          this.opsEvent('guard_suspect', guard);
        }
      } else {
        guard.awareness = Math.max(0.0, guard.awareness - 1.9 * dt);
      }

      if (sight && (guard.awareness >= 1.0 || guard.mode === CHASE)) {
        if (guard.mode !== CHASE) {
          this.detections += 1;
          this.emit('detected', this.player);
          memory.radioAt = Math.max(memory.radioAt, this.elapsedTicks + RADIO_DELAY_TICKS);
        }
        guard.mode = CHASE;
        guard.modeSeconds = 0.8;
        guard.stimulus = 'eye';
        this.seenByGuard = true;
        if (guard.radioJammedFor <= 0.0 && this.elapsedTicks >= memory.radioAt) {
          this.shareAlert(guard);
          memory.radioAt = this.elapsedTicks + RADIO_COOLDOWN_TICKS;
        }
      } else if (guard.mode === CHASE) {
        guard.modeSeconds -= dt;
        if (guard.modeSeconds <= 0.0 || distance(guard.lastKnown, guard.position) <= 10.0) {
          this.opsSearch(guard, memory);
          this.opsEvent('guard_lost', guard);
        }
      } else if (guard.mode === SUSPICIOUS) {
        guard.modeSeconds -= dt;
        if (guard.modeSeconds <= 0.0) {
          if (sentry && guard.stimulus === 'sound') {
            guard.mode = RETURN;
            guard.stimulus = 'patrol';
            this.opsEvent('guard_clear', guard);
          } else {
            this.investigate(guard, guard.lastKnown, guard.stimulus, 1.8);
          }
        }
      } else if (guard.mode === INVESTIGATE) {
        guard.modeSeconds -= dt;
        if (guard.modeSeconds <= 0.0 || distance(guard.lastKnown, guard.position) <= 12.0) {
          this.opsSearch(guard, memory);
        }
      } else if (guard.mode === SEARCH) {
        guard.modeSeconds -= dt;
        if (guard.modeSeconds <= 0.0) {
          guard.mode = RETURN;
          guard.stimulus = 'patrol';
          this.opsEvent('guard_clear', guard);
        }
      }

      let target;
      let speed;
      if (guard.mode === CHASE) {
        target = sight ? guard.lastKnown : centerOf(guard.lastKnown);
        speed = PLAYER_SPEED * GUARD_CHASE_SPEED_RATIOS[grade];
      } else if (guard.mode === SUSPICIOUS) {
        target = guard.lastKnown;
        speed = 0.0;
        aim(guard, target, 5.0 * dt);
      } else if (guard.mode === INVESTIGATE) {
        target = guard.lastKnown;
        speed = grade === SWEEPER ? 71.0 : 62.0;
      } else if (guard.mode === SEARCH) {
        if (!memory.searchPoints.length) this.opsSearch(guard, memory);
        target = memory.searchPoints[memory.searchIndex];
        speed = 65.0;
        if (distance(target, guard.position) <= 9.0) {
          speed = 0.0;
          guard.facing += (guard.guardId % 2 === 0 ? 1 : -1) * 2.1 * dt;
          memory.searchPause += dt;
          if (memory.searchPause >= 0.30 && memory.searchIndex + 1 < memory.searchPoints.length) {
            memory.searchIndex += 1;
            memory.searchPause = 0.0;
          }
        }
      } else {
        if (sentry) guard.patrolIndex = 0;
        target = guard.patrol[guard.patrolIndex];
        speed = grade === 0 ? 52.0 : 58.0;
        if (sentry && distance(target, guard.position) <= 10.0) {
          guard.mode = PATROL;
          guard.facing = memory.postAngle + 0.7 * Math.sin(this.elapsedSeconds * 1.85 + guard.guardId);
          speed = 0.0;
        } else if (guard.patrolPauseSeconds > 0.0) {
          guard.patrolPauseSeconds = Math.max(0.0, guard.patrolPauseSeconds - dt);
          speed = 0.0;
          const turn = (guard.guardId + guard.patrolIndex) % 2 === 0 ? 1 : -1;
          guard.facing += turn * 1.05 * dt;
          if (guard.patrolPauseSeconds <= 0.0) guard.patrolIndex = (guard.patrolIndex + 1) % guard.patrol.length;
        } else if (distance(target, guard.position) <= 12.0) {
          guard.mode = PATROL;
          guard.patrolPauseSeconds = GUARD_PATROL_DWELL_SECONDS[grade];
          speed = 0.0;
        }
      }

      const attackReady = sight && guard.mode === CHASE && guard.hitCooldown <= 0.0 && this.damageCooldown <= 0.0;
      if (attackReady && distance(this.player, guard.position) <= 21.0) {
        guard.attackWindup += dt;
        speed = 0.0;
        aim(guard, this.player, 10.0 * dt);
        if (guard.attackWindup >= GUARD_STRIKE_WINDUP_SECONDS) {
          guard.hitCooldown = 1.8;
          guard.attackWindup = 0.0;
          this.damage(guard.position, 'guard');
        }
      } else {
        guard.attackWindup = 0.0;
      }

      if (speed > 0.0) {
        if (guard.mode !== CHASE) speed *= GUARD_GRADE_SPEED_MULTIPLIERS[grade];
        this.moveAgent(guard, target, speed, dt);
      } else {
        guard.velocity.fill(0);
      }
    }
  }

  broadcastNoise(radius) {
    const estimate = centerOf(this.player);
    for (const guard of this.level.guards) {
      const memory = this.opsMemory(guard);
      const separation = distance(guard.position, this.player);
      if (
        guard.mode === CHASE || memory.disorientedFor > 0.0 ||
        this.elapsedTicks < memory.noiseAt || separation > radius ||
        ((guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE || guard.mode === SEARCH) &&
          (guard.stimulus === 'eye' || guard.stimulus === 'radio'))
      ) continue;
      const muffledRange = radius * (guard.grade === SWEEPER ? 0.72 : 0.58);
      if (separation > muffledRange && !this.lineOfSight(guard.position[0], guard.position[1], this.player[0], this.player[1])) continue;
      memory.noiseAt = this.elapsedTicks + NOISE_INTERVAL_TICKS;
      if (guard.grade === SENTRY) {
        guard.mode = SUSPICIOUS;
        guard.modeSeconds = 0.55;
        guard.lastKnown = copy(estimate);
        guard.stimulus = 'sound';
        this.opsEvent('guard_suspect', guard);
      } else {
        this.investigate(guard, estimate, 'sound', guard.grade === SWEEPER ? 2.15 : 1.55);
      }
    }
  }

  shareAlert(source) {
    this.opsEvent('guard_radio', source);
    this.droneReport = { tick: this.elapsedTicks, point: copy(source.lastKnown) };
    const eligible = [];
    for (const guard of this.level.guards) {
      const range = distance(guard.position, source.position);
      if (
        guard !== source && guard.grade !== SENTRY && guard.radioJammedFor <= 0.0 &&
        range <= RADIO_RANGE && this.opsMemory(guard).disorientedFor <= 0.0 &&
        (guard.mode === PATROL || guard.mode === RETURN)
      ) eligible.push({ guard, range });
    }
    eligible.sort((a, b) => Number(a.guard.grade !== SWEEPER) - Number(b.guard.grade !== SWEEPER)
      || a.range - b.range || a.guard.guardId - b.guard.guardId);
    if (eligible.length) this.investigate(eligible[0].guard, source.lastKnown, 'radio', 3.0);
  }

  activatePulse() {
    const before = this.pulseCharges;
    super.activatePulse();
    if (before === this.pulseCharges) return;
    for (const guard of this.level.guards) {
      if (distance(guard.position, this.player) > PULSE_RADIUS) continue;
      const memory = this.opsMemory(guard);
      memory.disorientedFor = 0.55;
      guard.awareness = 0.0;
      guard.attackWindup = 0.0;
      if (guard.mode === INVESTIGATE || guard.mode === SEARCH || guard.mode === CHASE) {
        this.opsSearch(guard, memory, 2.0);
      } else if (guard.mode === SUSPICIOUS) {
        guard.mode = RETURN;
      }
      guard.stimulus = 'pulse';
    }
    if (this.drones.some(drone => drone.disabledFor > 0.0)) {
      this.droneFix = null;
      this.droneReport = null;
      this.droneFixAt = -1;
    }
  }

  damage(source, kind) {
    if (this.damageCooldown > 0.0) return;
    const impact = copy(this.player);
    const pursuers = this.level.guards.filter(guard => guard.mode === CHASE)
      .map(guard => [guard, copy(guard.lastKnown)]);
    super.damage(source, kind);
    for (const [guard, priorFix] of pursuers) {
      if (guard.mode !== SEARCH) continue;
      guard.lastKnown = this.lineOfSight(guard.position[0], guard.position[1], impact[0], impact[1]) ? copy(impact) : priorFix;
      this.opsSearch(guard, this.opsMemory(guard), 1.8);
    }
  }

  updateDrones(dt) {
    const level = this.level;
    const warning = level.droneTraceThreshold - 10.0;
    if (level.responseDrones && !this.droneWarningEmitted && this.trace >= warning && !this.drones.length) {
      this.droneWarningEmitted = true;
      this.emit('drone_warning', level.extraction, level.droneTraceThreshold);
    }
    if (level.responseDrones && this.trace >= level.droneTraceThreshold && !this.drones.length) {
      this.drones.push({
        droneId: 0, position: copy(level.extraction), facing: 0.0, disabledFor: 0.0,
        hitCooldown: 0.0, attackWindup: 0.0,
      });
      this.emit('drone_deployed', level.extraction);
    }
    for (const drone of this.drones) {
      drone.hitCooldown = Math.max(0.0, drone.hitCooldown - dt);
      if (drone.disabledFor > 0.0) {
        drone.disabledFor = Math.max(0.0, drone.disabledFor - dt);
        drone.attackWindup = 0.0;
        continue;
      }
      const range = distance(drone.position, this.player);
      const sight = range <= 185.0 && this.lineOfSight(drone.position[0], drone.position[1], this.player[0], this.player[1]);
      if (sight) {
        this.droneFix = copy(this.player);
        this.droneFixAt = this.elapsedTicks;
        this.droneFixUntil = this.elapsedTicks + 2 * SIM_HZ;
      } else if (this.droneReport && this.droneReport.tick > this.droneFixAt) {
        const { tick, point } = this.droneReport;
        if (this.elapsedTicks < tick + 3 * SIM_HZ) {
          this.droneFix = copy(point);
          this.droneFixAt = tick;
          this.droneFixUntil = tick + 3 * SIM_HZ;
        }
      }

      if (sight && range <= 19.0 && drone.hitCooldown <= 0.0 && this.damageCooldown <= 0.0) {
        drone.attackWindup += dt;
        if (range > 0.0) drone.facing = bearing(drone.position, this.player);
        if (drone.attackWindup >= DRONE_STRIKE_WINDUP_SECONDS) {
          drone.hitCooldown = 1.8;
          drone.attackWindup = 0.0;
          this.damage(drone.position, 'drone');
          drone.disabledFor = Math.max(drone.disabledFor, 1.0);
        }
        continue;
      }
      drone.attackWindup = 0.0;
      const goal = sight ? this.player
        : this.droneFix && this.elapsedTicks < this.droneFixUntil ? centerOf(this.droneFix) : level.extraction;
      if (distance(goal, drone.position) <= 10.0) {
        drone.facing += 1.25 * dt;
        continue;
      }
      const goalTile = worldToTile(goal);
      const cached = this.droneWaypoints.get(drone.droneId);
      let target;
      if (!cached || cached[0][0] !== goalTile[0] || cached[0][1] !== goalTile[1]) {
        target = this.nextPathPoint(drone.position, goal);
        this.droneWaypoints.set(drone.droneId, [goalTile, copy(target)]);
      } else {
        target = cached[1];
      }
      const dx = f32(target[0] - drone.position[0]);
      const dy = f32(target[1] - drone.position[1]);
      const magnitude = hypot(dx, dy);
      let moved = false;
      if (magnitude > 1e-6) {
        const rounded = f32(magnitude);
        drone.facing = Math.atan2(f32(dy / rounded), f32(dx / rounded));
        const speed = f32(98.0 + 4.0 * this.alertTier);
        moved = this.moveMobile(drone.position, f32(f32(f32(dx / rounded) * speed) * f32(dt)),
          f32(f32(f32(dy / rounded) * speed) * f32(dt)), 8);
      }
      if (!moved || distance(target, drone.position) <= 5.0) this.droneWaypoints.delete(drone.droneId);
    }
  }
}
