// Scout, the agent who finds its own way: how it sees, remembers and decides, and
// what it learned. A file of its own in the built page, fetched to watch it.
import { BRAIN } from '../rl/scout/brain.js';
import { Scout } from '../rl/scout/pilot.js';

globalThis.GHOSTLINE_SCOUT = { Scout, BRAIN };
