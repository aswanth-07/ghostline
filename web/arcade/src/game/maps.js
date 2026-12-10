// The sector catalog. Each entry is one fixed contract (level + seed) chosen
// from the validation namespace by running the released policy on it
// (scripts/select_web_showcase.py). The recorded outcome is what the browser
// reproduces: the parity tests replay these contracts with the JS policy.
// `record` and `brief` describe the v1 Benchmark layout; `tacticalRecord`
// is the same policy on the Tactical layout (web/arcade/tools/tactical-eval.mjs)
// and `tacticalBrief` describes that layout's security.

import { TIERS } from '../core/config.js';

export const MAPS = [
  {
    id: 'skyline', theme: 'skyline', tier: 1, seed: 1_000_001,
    record: { seconds: 19.2, detections: 0, damage: 0, pulses: 0, drones: 0 },
    brief: 'NO SECURITY. LEARN THE LOOP: LINK DATA, THEN EXTRACT.',
    tacticalRecord: { seconds: 15.9, detections: 2, damage: 0 },
    tacticalBrief: 'A PATROL AND A SWEEPING CAMERA. READ THE ROUTE, THEN SLIP PAST.',
  },
  {
    id: 'neon', theme: 'neon', tier: 2, seed: 1_008_017,
    record: { seconds: 17.4, detections: 2, damage: 0, pulses: 1, drones: 0 },
    brief: 'SWEEPING CAMERAS. THE PULSE BLINDS THEM FOR FIVE SECONDS.',
    tacticalRecord: { seconds: 11.8, detections: 4, damage: 0 },
    tacticalBrief: 'CAMERAS SWEEP AND HOLD. A PULSE BLINDS THEM FOR FIVE SECONDS.',
  },
  {
    id: 'greenhouse', theme: 'greenhouse', tier: 3, seed: 1_016_006,
    record: { seconds: 23.4, detections: 2, damage: 0, pulses: 2, drones: 0 },
    brief: 'GUARDS ON PATROL. THEY HEAR DASHES AND RADIO EACH OTHER.',
    tacticalRecord: { seconds: 33.1, detections: 9, damage: 0 },
    tacticalBrief: 'A SENTRY HOLDS THE DATA. GUARDS HEAR DASHES; CAMERAS CALL THEM IN.',
  },
  {
    id: 'cryo', theme: 'cryo', tier: 4, seed: 1_024_014,
    record: { seconds: 25.5, detections: 2, damage: 0, pulses: 3, drones: 0 },
    brief: 'TWELVE ROOMS, THREE CAMERAS, AN INTERCEPTOR ON THE ROUTE.',
    tacticalRecord: { seconds: 27.5, detections: 4, damage: 0 },
    tacticalBrief: 'A LOOP AND A WALKER CROSS THE DATA ROOMS. A DRONE LAUNCHES AT 90 TRACE.',
  },
  {
    id: 'foundry', theme: 'foundry', tier: 5, seed: 1_032_013,
    record: { seconds: 28.8, detections: 2, damage: 0, pulses: 4, drones: 1 },
    brief: 'MAX TRACE CALLS A RESPONSE DRONE. KEEP MOVING.',
    tacticalRecord: { seconds: 29.5, detections: 11, damage: 0 },
    tacticalBrief: 'AN ELITE SENTRY GUARDS THE DATA. A DRONE LAUNCHES AT 84 TRACE.',
  },
  {
    id: 'core', theme: 'core', tier: 6, seed: 1_040_011,
    record: { seconds: 29.9, detections: 3, damage: 0, pulses: 3, drones: 1 },
    brief: 'FIVE OPERATIVES, FIVE CAMERAS, DRONES AT 72 TRACE.',
    tacticalRecord: { seconds: 27.5, detections: 3, damage: 0 },
    tacticalBrief: 'LOOPS, A WALKER AND AN ELITE SENTRY. A DRONE AT 74 TRACE.',
  },
];

export function tierName(tier) {
  return TIERS[tier].name.toUpperCase();
}

export function mapById(id) {
  return MAPS.find((map) => map.id === id) || null;
}

const THEME_CYCLE = ['skyline', 'neon', 'greenhouse', 'cryo', 'foundry', 'core'];

// A procedurally generated contract outside the curated set. The agent is
// not guaranteed to succeed here; that honesty is the point of the button.
export function randomMap(tier, seed = Math.floor(Math.random() * 1_000_000)) {
  return {
    id: 'random', theme: THEME_CYCLE[seed % THEME_CYCLE.length], tier, seed, record: null,
    brief: 'A FRESH FACILITY NOBODY HAS SEEN. THE AGENT CAN FAIL HERE.',
  };
}
