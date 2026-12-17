import { GUARD_GRADE, TIERS, TILE_SIZE } from '../core/config.js';
import { TACTICAL_SPECS } from './tactical.js';

export const SHOWCASE_ID = 'core';
// A custom run at the same numeric seed must never advance the campaign.
export function campaign(store, maps) {
  const cleared = maps.filter(m => store.best(bestKey(m, true)));
  return { next: maps.find(m => !cleared.includes(m)) || maps[0], cleared: cleared.length };
}
export const RANKS = ['S', 'A', 'B', 'C', 'D'];

export function humanComparison(result, map) {
  if (!result || result.controller !== 'human' || !result.success || !map.record || result.tactical || result.layout === 'ops') return null;
  if (result.seed !== map.seed || result.tier !== map.tier) return null;
  return { referenceSeconds: map.record.seconds, delta: result.durationSeconds - map.record.seconds };
}

export function aiRecord(map, tactical) {
  if (!map) return null;
  if (tactical && !map.tacticalRecord) return null;
  if (tactical) return { ...map.tacticalRecord, layout: 'tactical' };
  return map.record ? { ...map.record, layout: 'v1' } : null;
}

// Personal-best storage key: one entry per sector seed and layout.
export function bestKey(map, tactical, ops = false) {
  if (ops) return `${map.tier}:${map.seed}:${map.id === 'random' ? 'ops-2-custom' : 'ops-2'}`;
  return `${map.tier}:${map.seed}:${tactical ? (map.id === 'random' ? 'heist-1-custom' : 'heist-1') : 'v1'}`;
}

// Security a sector deploys, from the same spec tables the generators use.
export function threatIntel(tier, tactical) {
  const spec = tactical ? TACTICAL_SPECS[tier] : null;
  const base = TIERS[tier];
  if (!base) return null;
  const drones = spec ? Boolean(spec.drones) && spec.droneTrace <= 100 : Boolean(base.responseDrones);
  return {
    guards: spec ? spec.guards : base.guards,
    cameras: spec ? spec.cameras : base.cameras,
    drones,
    droneTrace: drones ? Math.round(spec ? spec.droneTrace : base.droneTraceThreshold) : null,
    pulses: spec ? spec.pulseCharges : base.pulseCharges,
    seconds: base.missionSeconds,
    quota: base.quota,
  };
}

// Operations briefings name only roles and planning options in this contract.
export function opsIntel(level) {
  const guards = level.guards;
  const cache = level.terminals.find(t => t.terminalId === level.priorityTerminalId);
  const sweepers = guards.filter(g => g.grade === GUARD_GRADE.INTERCEPTOR).length;
  const sentries = guards.filter(g => g.grade === GUARD_GRADE.ELITE).length;
  return {
    patrols: guards.length - sweepers - sentries, sweepers, sentries,
    bypasses: level.bypassDoors?.length || 0, cache: cache?.value ?? null,
  };
}

// The blueprint shows the public floor plan, not enemy itineraries.
export function opsApproach(level) {
  let name, hint;
  const axis = level.layoutAxis === 'vertical' ? 'north–south' : 'east–west';
  if (level.layoutArchetype === 'circuit') {
    name = 'Circuit';
    hint = 'Read the outer links first. A central doorway may shorten the route.';
  } else if (level.layoutArchetype === 'switchback') {
    name = 'Switchback';
    hint = `Lanes favor ${axis}. Pick the next cross-passage before committing to a lane.`;
  } else if (level.layoutArchetype === 'hub') {
    name = 'Hub';
    hint = `Look for the ${axis} spine. Check its branches before crossing it again.`;
  } else return null;

  const [x, y] = level.extraction.map(p => p / TILE_SIZE);
  const room = level.rooms.find(r => r.x < x && r.y < y && x < r.x + r.width && y < r.y + r.height);
  const exits = room ? level.doors.filter(d => d.roomA === room.roomId || d.roomB === room.roomId).map(d => {
    const [dx, dy] = d.tile;
    const other = level.rooms.find(r => r.roomId === (d.roomA === room.roomId ? d.roomB : d.roomA));
    const side = other.x < room.x ? 'West' : other.x > room.x ? 'East' : other.y < room.y ? 'North' : 'South';
    return { x: dx, y: dy, side };
  }).sort((a, b) => a.y - b.y || a.x - b.x) : [];
  return { name, hint, exits };
}

// Tactical ranks use a human sector par. Benchmark keeps its recorded pace.
export function parSeconds(result, map, tactical) {
  if (tactical) return TACTICAL_SPECS[result.tier].par;
  // No classic record is a valid par under Operations physics and seeds.
  if (result.layout === 'ops') return Math.max(10, (result.durationSeconds + result.remainingSeconds) * 0.2);
  const record = aiRecord(map, tactical);
  const sameLayout = record && record.layout === (tactical ? 'tactical' : 'v1');
  if (sameLayout && result.seed === map.seed && result.tier === map.tier) return record.seconds;
  return Math.max(10, ((result.durationSeconds || 0) + (result.remainingSeconds || 0)) * 0.15);
}

// Rank points out of 100 for an extraction. Speed against par (at most 45),
// detections (at most 30), integrity lost and a full lockdown cost points;
// finishing under par earns nothing extra, and a clean extraction never
// drops below B. Rounded so thresholds are exact.
export function rankPoints(result, map, tactical = Boolean(result && result.tactical)) {
  const slow = Math.max(0, result.durationSeconds / parSeconds(result, map || {}, tactical) - 1);
  const points = 100
    - Math.min(tactical ? 25 : 45, slow * 50)
    - Math.min(30, (result.detections || 0) * 6)
    - (result.damage || 0) * 15
    - (result.lockdown ? (tactical ? 10 : 12) : 0);
  return Math.round(points * 1000) / 1000;
}

// S (90+), A (75+), B (55+) or C for an extraction; D for a failed mission.
export function missionRank(result, map, tactical = Boolean(result && result.tactical)) {
  if (!result || !result.success) return 'D';
  const points = rankPoints(result, map, tactical);
  return points >= 90 ? 'S' : points >= 75 ? 'A' : points >= 55 ? 'B' : 'C';
}

export function missionGoal(sim) {
  const h = sim.level?.heist;
  if (h) {
    if (sim.quotaMet) return 'Escape to the green pad';
    if (h.alarmTick !== null) return 'Download the central vault';
    return 'Access keys ' + sim.hacksCompleted + '/' + h.keys.length;
  }
  return sim.quotaMet ? 'Reach the green extraction relay' : `Link data: ${sim.data} / ${sim.level.quota}`;
}

// Session-local guidance. These are presentation-only readings of cues the
// player already sees, never a hint about an unseen guard or its next route.
export function playHint(sim, { moved = true, touch = false, mapOpened = false, alarm = 0 } = {}) {
  const h = sim.level.heist;
  if (!moved) return { label: 'MOVEMENT', text: touch ? 'Drag the stick to move. Walk to stay quiet.' : 'Move with WASD or arrows. Walk to stay quiet.' };
  if (sim.damageCooldown > 0 || alarm >= 2 || sim.trace > 65) return {
    label: 'BREAK SIGHT',
    text: sim.pulseCharges > 0
      ? 'Turn a corner. Use a pulse if security pins you down.'
      : 'Turn a corner and leave the last place security saw you.',
  };
  if (sim.quotaMet) return { label: 'EXTRACT', text: 'Follow the exit marker to the green pad. Save dash for the last stretch.' };
  if (sim.activeHack !== null) return {
    label: 'LINKING',
    text: 'Stay in the ring to finish. You can step out if spotted; progress holds.',
  };
  if (h?.alarmTick != null) return { label: 'VAULT OPEN', text: 'Find the vault marker and stay inside its ring until the download finishes.' };
  if (h?.exhausted) return { label: 'WINDED', text: 'Release dash. It recharges to 35% before you can sprint again.' };
  if (alarm === 1) return { label: 'SUSPICION', text: 'Leave the cone quietly. Dashing can give away your position.' };
  if (!mapOpened) return {
    label: 'PLAN',
    text: touch ? 'Tap Map to see the facility and your next objective.' : 'Press Q to check the blueprint and plan a route.',
  };
  return h
    ? { label: 'ACCESS KEYS', text: 'Collect keys in any order. Check the vault route before taking the last key.' }
    : { label: 'DATA QUOTA', text: 'Stay in an amber ring to download. Move between cones, not through them.' };
}

export function heistObjectives(sim) {
  const h = sim.level.heist;
  if (!h) return null;
  return {
    stage: sim.quotaMet ? 2 : h.alarmTick === null ? 0 : 1,
    linked: h.keys.filter((key) => key.completed).length,
    total: h.keys.length,
  };
}

// A failed run yields one actionable next attempt, chosen from the stage it
// actually reached. A failed mission is never represented as a new best.
export function failureBrief(result, sim) {
  if (result.success) return null;
  const phase = heistObjectives(sim);
  const escapedData = result.data >= result.quota;
  const stalled = escapedData ? 'Extraction'
    : phase ? (phase.stage === 1 ? 'Vault download' : 'Access keys') : 'Data quota';
  if (result.failReason === 'contract_expired') {
    const tip = escapedData ? 'Open the map before the final download and pick the exit route while you still have time.'
      : phase?.stage === 1 ? 'Plan the vault route before linking the last key so you can move as the alarm starts.'
      : phase ? 'Pick an order from the map and link the nearest reachable key first.'
        : 'Pick terminals on the same route on the map before you start moving.';
    return { stalled, reason: 'Time ran out before extraction.', tip };
  }
  if (result.failReason === 'integrity_lost') return {
    stalled,
    reason: 'Security depleted your integrity before extraction.',
    tip: sim.level.pulseCharges > 0 && result.pulseUses === 0
      ? 'Save a pulse for your first close pursuit and use the opening to turn a corner.'
      : 'After a hit, take a different corridor. Break sight before trying the same door again.',
  };
  return { stalled, reason: 'The mission ended before extraction.', tip: 'Check the replay for where the approach stalled.' };
}

const EVENTS = {
  vault_open: { text: 'Vault open. Alarm triggered. Get the central download.', tone: 'danger', priority: 9 },
  backup: { text: 'Backup moving in. Break sight before the next corner.', tone: 'danger', priority: 5 },
  system_offline: { text: 'System key linked. Override active for 12 seconds.', tone: 'pulse', priority: 6 },
  pursuit: { text: 'Guard rushing. Turn a corner or pulse now.', tone: 'danger', priority: 6 },
  escape: { text: 'Vault secured. Get to the green pad.', tone: 'success', priority: 9 },
  hack_complete: { text: 'Data linked. The quota is getting closer.', tone: 'data', priority: 3 },
  detected: { text: 'Detected. Security is raising the runner’s trace.', tone: 'danger', priority: 5 },
  pulse: { text: 'Disruption pulse. Nearby electronics are temporarily disabled.', tone: 'pulse', priority: 4 },
  quota_met: { text: 'Quota secured. The green extraction relay is open.', tone: 'success', priority: 8 },
  damage: { text: 'Integrity lost. The runner has a brief recovery window.', tone: 'danger', priority: 7 },
  drone_warning: { text: 'Trace critical. A response drone is coming.', tone: 'danger', priority: 6 },
  drone_deployed: { text: 'A response drone has joined the pursuit.', tone: 'danger', priority: 6 },
  lockdown: { text: 'Lockdown. Every sensor in the facility is hunting the runner.', tone: 'danger', priority: 7 },
  guard_suspect: { text: 'A guard is checking a sound or movement. Stay quiet and out of sight.', tone: 'danger', priority: 3 },
  guard_radio: { text: 'Radio call. Move on before backup reaches the report.', tone: 'danger', priority: 5 },
  guard_lost: { text: 'Contact lost. Do not double back into the sweep.', tone: 'data', priority: 3 },
  guard_alerted: { text: 'A guard has eyes on the runner. Break line of sight.', tone: 'danger', priority: 4 },
  guard_searching: { text: 'Contact lost. Guards are sweeping the last known position.', tone: 'danger', priority: 3 },
  guard_investigating: { text: 'A guard heard something and is moving to check it.', tone: 'danger', priority: 2 },
  camera_lock: { text: 'Camera lock. Security is being dispatched to the feed.', tone: 'danger', priority: 4 },
  radio: { text: 'Radio chatter. A guard is moving to the last report.', tone: 'danger', priority: 2 },
  extracted: { text: 'Extracted. The mission is complete.', tone: 'success', priority: 10 },
  failure: { text: 'The mission ended before extraction.', tone: 'danger', priority: 10 },
};

export class MissionCues {
  constructor(sim) {
    this.current = { text: 'Steal the data quota, then reach the green extraction relay.', tone: 'data', priority: 0 };
    this.heist = sim?.level.heist;
    if (this.heist) this.current.text = 'Collect every key. The last one opens the vault and sounds the alarm.';
    this.remaining = 4;
  }

  ingest(events) {
    let cue = null;
    for (const event of events) {
      const candidate = this.heist && event.kind === 'hack_complete'
        ? { text: 'Key linked. Check the map for your next approach.', tone: 'data', priority: 3 }
        : EVENTS[event.kind];
      if (candidate && (!cue || candidate.priority > cue.priority)) cue = candidate;
    }
    if (cue && (this.remaining <= 0 || cue.priority >= this.current.priority)) {
      this.current = cue;
      this.remaining = 3.5;
    }
  }

  update(dt, sim) {
    this.remaining -= dt;
    if (this.remaining > 0) return;
    const text = this.heist ? missionGoal(sim) : sim.quotaMet ? 'The quota is secured. The runner can now extract.' : sim.activeHack !== null ? 'Inside a terminal ring: data is downloading automatically.' : 'The runner is moving through the facility toward the data quota.';
    if (this.current.priority > 0 || this.current.text !== text) this.current = { text, tone: sim.quotaMet ? 'success' : 'data', priority: 0 };
  }
}
