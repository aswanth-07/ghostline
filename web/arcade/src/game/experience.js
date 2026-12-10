import { TIERS } from '../core/config.js';
import { TACTICAL_SPECS } from './tactical.js';

export const SHOWCASE_ID = 'core';
export const PLAY_SHOWCASE_ID = 'foundry';
export const RANKS = ['S', 'A', 'B', 'C', 'D'];

export function humanComparison(result, map) {
  if (!result || result.controller !== 'human' || !result.success || !map.record || result.tactical) return null;
  if (result.seed !== map.seed || result.tier !== map.tier) return null;
  return { referenceSeconds: map.record.seconds, delta: result.durationSeconds - map.record.seconds };
}

// The AI reference shown for a sector: the Tactical measurement when the
// layout is Tactical and one exists, otherwise the published v1 record.
export function aiRecord(map, tactical) {
  if (!map) return null;
  if (tactical && map.tacticalRecord) return { ...map.tacticalRecord, layout: 'tactical' };
  return map.record ? { ...map.record, layout: 'v1' } : null;
}

// Personal-best storage key: one entry per sector seed and layout.
export function bestKey(map, tactical) {
  return `${map.tier}:${map.seed}:${tactical ? 'tactical' : 'v1'}`;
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
    pulses: spec ? Math.max(spec.pulseCharges, base.pulseCharges) : base.pulseCharges,
    seconds: base.missionSeconds,
    quota: base.quota,
  };
}

// Par time for ranking: the AI record measured on this exact layout, else a
// par derived from the contract clock (records sit near 15% of it).
export function parSeconds(result, map, tactical) {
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
    - Math.min(45, slow * 50)
    - Math.min(30, (result.detections || 0) * 6)
    - (result.damage || 0) * 15
    - (result.lockdown ? 12 : 0);
  return Math.round(points * 1000) / 1000;
}

// S (90+), A (75+), B (55+) or C for an extraction; D for a failed mission.
export function missionRank(result, map, tactical = Boolean(result && result.tactical)) {
  if (!result || !result.success) return 'D';
  const points = rankPoints(result, map, tactical);
  return points >= 90 ? 'S' : points >= 75 ? 'A' : points >= 55 ? 'B' : 'C';
}

export function missionGoal(sim) {
  return sim.quotaMet ? 'Reach the green extraction relay' : `Link data: ${sim.data} / ${sim.level.quota}`;
}

export function playHint(sim) {
  if (sim.quotaMet) return 'Quota secured. Follow the green extraction cue and get out.';
  if (sim.activeHack !== null) return 'Linking data. Stay inside the amber ring until the download finishes.';
  if (sim.damageCooldown > 0) return 'You took damage. Move behind a wall and break line of sight.';
  if (sim.trace > 65) return 'Trace is high. Leave vision cones and break line of sight to recover.';
  return 'Enter an amber terminal ring to link data automatically. Dash is fast, but noisy.';
}

const EVENTS = {
  hack_complete: { text: 'Data linked. The quota is getting closer.', tone: 'data', priority: 3 },
  detected: { text: 'Detected. Security is raising the runner’s trace.', tone: 'danger', priority: 5 },
  pulse: { text: 'Disruption pulse. Nearby electronics are temporarily disabled.', tone: 'pulse', priority: 4 },
  quota_met: { text: 'Quota secured. The green extraction relay is open.', tone: 'success', priority: 8 },
  damage: { text: 'Integrity lost. The runner has a brief recovery window.', tone: 'danger', priority: 7 },
  drone_warning: { text: 'Trace critical. A response drone is coming.', tone: 'danger', priority: 6 },
  drone_deployed: { text: 'A response drone has joined the pursuit.', tone: 'danger', priority: 6 },
  lockdown: { text: 'Lockdown. Every sensor in the facility is hunting the runner.', tone: 'danger', priority: 7 },
  guard_alerted: { text: 'A guard has eyes on the runner. Break line of sight.', tone: 'danger', priority: 4 },
  guard_searching: { text: 'Contact lost. Guards are sweeping the last known position.', tone: 'danger', priority: 3 },
  guard_investigating: { text: 'A guard heard something and is moving to check it.', tone: 'danger', priority: 2 },
  camera_lock: { text: 'Camera lock. Security is being dispatched to the feed.', tone: 'danger', priority: 4 },
  radio: { text: 'Radio chatter. A guard is moving to the last report.', tone: 'danger', priority: 2 },
  extracted: { text: 'Extracted. The mission is complete.', tone: 'success', priority: 10 },
  failure: { text: 'The mission ended before extraction.', tone: 'danger', priority: 10 },
};

export class MissionCues {
  constructor() {
    this.current = { text: 'Steal the data quota, then reach the green extraction relay.', tone: 'data', priority: 0 };
    this.remaining = 4;
  }

  ingest(events) {
    let cue = null;
    for (const event of events) {
      const candidate = EVENTS[event.kind];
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
    const text = sim.quotaMet ? 'The quota is secured. The runner can now extract.' : sim.activeHack !== null ? 'Inside a terminal ring: data is downloading automatically.' : 'The runner is moving through the facility toward the data quota.';
    if (this.current.priority > 0 || this.current.text !== text) this.current = { text, tone: sim.quotaMet ? 'success' : 'data', priority: 0 };
  }
}
