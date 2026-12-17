import test from 'node:test';
import assert from 'node:assert/strict';
import { LevelGenerator, blockedTiles, floodFill, worldToTile } from '../src/core/generation.js';
import { GUARD_GRADE } from '../src/core/config.js';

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
      assert.ok(level.doors.some((d) => d.tile.join(',') === worldToTile(g.patrol[1]).join(',')));
    }
    const alternative = level.terminals.filter((t) => t.terminalId !== level.priorityTerminalId);
    assert.ok(alternative.reduce((sum, t) => sum + t.value, 0) >= level.quota);
    const classic = generator.generate(179, tier);
    assert.equal(classic.ruleset, undefined);
    assert.deepEqual(generator.generate(179, tier, 'classic').doors, classic.doors);
  }
  assert.throws(() => generator.generate(179, 6, 'typo'), /unknown Ghostline ruleset/);
});
