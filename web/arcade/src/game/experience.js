export const SHOWCASE_ID = 'core';
export const PLAY_SHOWCASE_ID = 'foundry';

export function humanComparison(result, map) {
  if (!result || result.controller !== 'human' || !result.success || !map.record || result.tactical) return null;
  if (result.seed !== map.seed || result.tier !== map.tier) return null;
  return { referenceSeconds: map.record.seconds, delta: result.durationSeconds - map.record.seconds };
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
  extracted: { text: 'Extracted. The mission is complete.', tone: 'success', priority: 10 },
  failure: { text: 'The mission ended before extraction.', tone: 'danger', priority: 10 },
};

export class MissionCues {
  constructor() {
    this.current = { text: 'Steal the data quota, then reach the green extraction relay.', tone: 'data', priority: 0 };
    this.remaining = 4;
  }

  ingest(events) {
    const cue = events.map((event) => EVENTS[event.kind]).filter(Boolean).sort((a, b) => b.priority - a.priority)[0];
    if (cue && (this.remaining <= 0 || cue.priority >= this.current.priority)) {
      this.current = cue;
      this.remaining = 3.5;
    }
  }

  update(dt, sim) {
    this.remaining -= dt;
    if (this.remaining <= 0) {
      this.current = { text: sim.quotaMet ? 'The quota is secured. The runner can now extract.' : sim.activeHack !== null ? 'Inside a terminal ring: data is downloading automatically.' : 'The runner is moving through the facility toward the data quota.', tone: sim.quotaMet ? 'success' : 'data', priority: 0 };
    }
  }
}
