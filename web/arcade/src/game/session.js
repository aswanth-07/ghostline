// One mission: the simulation, whoever is driving it, and what happened.
//
// Agent decisions follow the evaluated environment exactly: the observation
// is taken at each 6-tick boundary, masked actions keep only their movement,
// and simulation time waits at the boundary until the decision exists.

import { POLICY_REPEAT, SIM_HZ } from '../core/config.js';
import { Simulation, decodeAction, missionScore } from '../core/simulation.js';
import { ObservationEncoder, createObservation } from '../core/observation.js';

const DT = 1 / SIM_HZ;
const IDLE = { move: 0, dash: false, pulse: false };

export class Session {
  constructor({ seed, tier, controller, agent, mapId = null }) {
    this.seed = seed;
    this.tier = tier;
    this.mapId = mapId;
    this.sim = new Simulation(seed, tier);
    this.agent = agent;
    this.encoder = new ObservationEncoder(this.sim);
    this.encoder.reset();
    this.observation = createObservation();
    this.lastObservation = null;
    this.controller = controller;
    this.runMode = controller;
    this.speed = 1;
    this.accumulator = 0;
    this.paused = false;
    this.agentTick = 0;
    this.decided = false;
    this.requesting = false;
    this.action = 0;
    this.brain = null;
    this.decisions = 0;
    this.actionCounts = new Array(36).fill(0);
    this.humanAction = IDLE;
    this.listeners = [];
    this.result = null;
    this.path = [[this.sim.player[0], this.sim.player[1]]];
    this.traceCurve = [0];
    this.markers = [];
    this.startedAt = performance.now();
    this.generation = 0;
    this.disposed = false;
    if (controller === 'agent') this.agent.reset();
  }

  onEvents(listener) {
    this.listeners.push(listener);
  }

  get done() {
    return this.sim.terminated || this.sim.truncated;
  }

  get waitingForAgent() {
    return this.controller === 'agent' && !this.done && (this.agent.state !== 'ready' || this.requesting);
  }

  setController(controller) {
    if (controller === this.controller || this.done || this.disposed) return;
    this.generation += 1;
    this.requesting = false;
    this.decided = false;
    if (this.sim.elapsedTicks > 0) this.runMode = 'hybrid';
    else this.runMode = controller;
    this.controller = controller;
    if (controller === 'agent') {
      this.encoder = new ObservationEncoder(this.sim);
      this.agent.reset();
      this.agentTick = 0;
      this.decided = false;
      this.requesting = false;
    }
  }

  dispose() {
    this.disposed = true;
    this.paused = true;
    this.generation += 1;
    this.listeners.length = 0;
  }

  update(frameSeconds, humanAction) {
    this.humanAction = humanAction || IDLE;
    if (this.paused || this.done || this.disposed) return;
    this.accumulator = Math.min(this.accumulator + Math.min(frameSeconds, 0.1) * this.speed, 0.2 * this.speed + DT);
    this.pump();
  }

  pump() {
    while (this.accumulator >= DT && !this.done && !this.paused && !this.disposed) {
      let action;
      if (this.controller === 'agent') {
        if (this.agent.state !== 'ready') return;
        if (this.agentTick % POLICY_REPEAT === 0 && !this.decided) {
          this.requestDecision();
          if (!this.decided) return;
        }
        action = this.decoded;
      } else {
        action = this.humanAction;
      }
      this.sim.advance(action, 1);
      this.accumulator -= DT;
      if (this.controller === 'agent') {
        this.agentTick += 1;
        if (this.agentTick % POLICY_REPEAT === 0) this.decided = false;
      }
      this.afterTick();
    }
  }

  requestDecision() {
    if (this.requesting) return;
    this.requesting = true;
    const observation = this.encoder.observe(this.observation);
    this.lastObservation = {
      ego: observation.ego.slice(), objective: observation.objective.slice(), local_grid: observation.local_grid.slice(),
      rays: observation.rays.slice(), targets: observation.targets.slice(), entities: observation.entities.slice(),
    };
    const immediate = this.agent.decideSync(observation);
    if (immediate) {
      this.accept(immediate);
      return;
    }
    const tickAtRequest = this.sim.elapsedTicks;
    const generation = this.generation;
    this.agent.decide(observation).then((result) => {
      if (this.disposed || generation !== this.generation || this.controller !== 'agent' || this.sim.elapsedTicks !== tickAtRequest) return;
      this.accept(result);
      this.pump();
    }).catch(() => {
      if (generation === this.generation && !this.disposed) this.requesting = false;
    });
  }

  accept(result) {
    this.requesting = false;
    this.action = result.action;
    // The mask is checked once, at the decision boundary, exactly like
    // GhostlineEnv.step; the decoded action then holds for all six ticks.
    this.decoded = ObservationEncoder.sanitize(this.sim, result.action);
    this.brain = result;
    this.decided = true;
    this.decisions += 1;
    this.actionCounts[result.action] += 1;
  }

  afterTick() {
    const sim = this.sim;
    const events = sim.popEvents();
    for (const event of events) {
      if (event.kind === 'detected' || event.kind === 'damage' || event.kind === 'pulse' || event.kind === 'hack_complete') {
        this.markers.push({ kind: event.kind, x: event.x, y: event.y, tick: sim.elapsedTicks });
      }
    }
    if (sim.elapsedTicks % 15 === 0) this.path.push([sim.player[0], sim.player[1]]);
    if (sim.elapsedTicks % 30 === 0) this.traceCurve.push(sim.trace);
    for (const listener of this.listeners) listener(events, this);
    if (this.done && !this.result) this.finish();
  }

  finish() {
    const sim = this.sim;
    this.path.push([sim.player[0], sim.player[1]]);
    this.traceCurve.push(sim.trace);
    this.result = {
      ...sim.terminalInfo(),
      controller: this.runMode,
      score: missionScore(sim),
      decisions: this.decisions,
      mapId: this.mapId,
    };
  }

  static decode(value) {
    return decodeAction(value);
  }
}
