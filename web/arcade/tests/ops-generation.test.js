import test from 'node:test';
import assert from 'node:assert/strict';
import { LevelGenerator, blockedTiles, floodFill, worldToTile } from '../src/core/generation.js';
import { GUARD_GRADE, GUARD_VISION_COSINE, TILE_SIZE, TILE_WALL } from '../src/core/config.js';

const generator = new LevelGenerator();

test('ops has an alternate exfil route after any single blocked door on tiers 2–6', () => {
  for (const seed of [0, 35, 179, 7001001]) {
    for (let tier = 2; tier <= 6; tier++) {
      const level = generator.generate(seed, tier, 'ops');
      const [x, y] = worldToTile(level.extraction);
      const blocked = blockedTiles(level.props);
      for (const door of level.doors) {
        const withoutDoor = new Set([...blocked, door.tile.join(',')]);
        assert.ok(floodFill(level.grid, worldToTile(level.spawn), withoutDoor).has(`${x},${y}`),
          `seed ${seed} tier ${tier} blocked ${door.tile}`);
      }
    }
  }
});

test('role ladder and deep-cache choice are visible in ops but not classic', () => {
  const profile = [[3, 1, 0], [4, 1, 1], [5, 1, 1], [6, 2, 1]];
  for (const [tier, sweeperCount, sentryCount] of profile) {
    const level = generator.generate(179, tier, 'ops');
    const sentries = level.guards.filter((g) => g.grade === GUARD_GRADE.ELITE);
    assert.equal(sentries.length, sentryCount);
    assert.equal(level.guards.filter((g) => g.grade === GUARD_GRADE.INTERCEPTOR).length, sweeperCount);
    for (const g of sentries) {
      const watch = [g.patrol[1][0] - g.position[0], g.patrol[1][1] - g.position[1]];
      assert.ok(Math.hypot(...watch) >= TILE_SIZE);
      const heading = Math.atan2(watch[1], watch[0]);
      for (const p of [level.spawn, level.extraction, ...level.terminals.map(t => t.position)]) {
        const dx = p[0] - g.position[0], dy = p[1] - g.position[1];
        const angle = Math.atan2(dy, dx) - heading;
        const offset = Math.atan2(Math.sin(angle), Math.cos(angle));
        assert.ok(Math.hypot(dx, dy) > 223 || Math.abs(offset) > 0.7 + Math.acos(GUARD_VISION_COSINE));
      }
    }
    const alternative = level.terminals.filter((t) => t.terminalId !== level.priorityTerminalId);
    assert.ok(alternative.reduce((sum, t) => sum + t.value, 0) >= level.quota);
    const classic = generator.generate(179, tier);
    assert.equal(classic.ruleset, undefined);
    assert.deepEqual(generator.generate(179, tier, 'classic').doors, classic.doors);
  }
  assert.throws(() => generator.generate(179, 6, 'typo'), /unknown Ghostline ruleset/);
});

test('Ops layout archetypes have distinct room links and physical wall cover', () => {
  const edges = new Set(), baffles = new Set();
  for (const [seed, archetype] of [[1, 'circuit'], [10, 'switchback'], [4, 'hub']]) {
    const level = generator.generate(seed, 6, 'ops');
    assert.equal(level.layoutArchetype, archetype);
    assert.ok(level.baffleTiles.length > 0);
    for (const [x, y] of level.baffleTiles) {
      assert.equal(level.grid.get(x, y), TILE_WALL);
      assert.ok(!blockedTiles(level.props).has(`${x},${y}`));
    }
    edges.add(JSON.stringify(level.doors.map(d => `${d.roomA}:${d.roomB}`).sort()));
    baffles.add(JSON.stringify(level.baffleTiles));
  }
  assert.equal(edges.size, 3);
  assert.equal(baffles.size, 3);
});
