import test from 'node:test';
import assert from 'node:assert/strict';
import { GUARD_MODE, GUARD_STRIKE_WINDUP_SECONDS } from '../src/core/config.js';
import { drawPixelCel, guardCel, paintCel, runnerCel } from '../src/game/pixel-actors.js';

test('runner movement and device poses use distinct phases but reduced motion keeps the state readable', () => {
  const sim = { velocity: [130, 0], activeHack: null, damageCooldown: 0 };
  const anim = { facing: 5, stride: 0.81, age: 0.7 };
  assert.deepEqual(runnerCel(sim, anim, false), { palette: 0, facing: 5, pose: 'run', frame: 4 });
  assert.deepEqual(runnerCel(sim, anim, true), { palette: 0, facing: 5, pose: 'run', frame: 0 });
  sim.velocity = [190, 0];
  assert.equal(runnerCel(sim, anim, true).pose, 'dash');
  sim.velocity = [0, 0];
  sim.activeHack = 0;
  assert.equal(runnerCel(sim, anim, false).pose, 'link');
  sim.damageCooldown = 1.75;
  assert.equal(runnerCel(sim, anim, true).pose, 'hurt');
});

test('guard age, motion, rank, search, radio and strike are independent', () => {
  const guard = { velocity: [40, 0], grade: 2, mode: GUARD_MODE.PATROL, attackWindup: 0 };
  const anim = { stride: 0.83, age: 0.7, radio: 0 };
  assert.deepEqual(guardCel(guard, anim, 6, false), { palette: 3, facing: 6, pose: 'walk', frame: 4 });
  guard.mode = GUARD_MODE.SEARCH;
  assert.equal(guardCel(guard, anim, 6, false).frame, 4);
  guard.velocity = [0, 0];
  assert.equal(guardCel(guard, anim, 6, false).frame, 8);
  assert.equal(guardCel(guard, anim, 6, true).frame, 6);
  guard.mode = GUARD_MODE.INVESTIGATE;
  assert.equal(guardCel(guard, anim, 6, false).pose, 'listen');
  guard.mode = GUARD_MODE.CHASE;
  assert.equal(guardCel(guard, anim, 6, false).pose, 'ready');
  anim.radio = 1.7;
  assert.equal(guardCel(guard, anim, 6, false).pose, 'radio');
  guard.attackWindup = GUARD_STRIKE_WINDUP_SECONDS * 0.9;
  assert.deepEqual(guardCel(guard, anim, 6, true), { palette: 3, facing: 6, pose: 'strike', frame: 2 });
});

function raster(cel) {
  const cells = Array(34 * 38).fill('.');
  const ctx = {
    fillRect(x, y, w, h) {
      assert.ok([x, y, w, h].every(Number.isInteger), JSON.stringify(cel));
      for (let j = y; j < y + h; j++) {
        for (let i = x; i < x + w; i++) {
          assert.ok(i >= 0 && i < 38 && j >= 0 && j < 34, `clipped ${JSON.stringify(cel)} at ${i},${j}`);
          cells[j * 38 + i] = this.fillStyle;
        }
      }
    },
  };
  paintCel(ctx, cel);
  assert.ok(cells.filter((p) => p !== '.').length > 100);
  return cells.join(' ');
}

test('all authored cels fit the canvas with no fractional pixels; six-frame gait and eight facings differ', () => {
  for (let palette = 0; palette < 4; palette++) {
    const poses = palette
      ? ['walk', 'run', 'idle', 'search', 'listen', 'radio', 'strike', 'ready']
      : ['run', 'idle', 'link', 'dash', 'hurt'];
    for (const pose of poses) {
      for (let facing = 0; facing < 8; facing++) {
        const frames = pose === 'strike' ? 3 : pose === 'search' ? 12 : 6;
        for (let frame = 0; frame < frames; frame++) raster({ palette, facing, pose, frame });
      }
    }
  }
  for (const palette of [0, 1, 2, 3]) {
    const faces = Array.from({ length: 8 }, (_, facing) => raster({ palette, facing, pose: 'idle', frame: 0 }));
    assert.equal(new Set(faces).size, 8);
  }
  const gait = Array.from({ length: 6 }, (_, frame) => raster({ palette: 0, facing: 2, pose: 'run', frame }));
  assert.ok(new Set(gait).size >= 4);
  const strike = Array.from({ length: 3 }, (_, frame) => raster({ palette: 3, facing: 0, pose: 'strike', frame }));
  assert.equal(new Set(strike).size, 3);
});

test('cel cache reuses the raster, preserves fog opacity, and requests nearest-neighbor sampling', () => {
  const old = globalThis.document;
  let created = 0;
  globalThis.document = { createElement() { created++; return { getContext: () => ({ fillRect() {} }) }; } };
  try {
    let checked = 0;
    const ctx = {
      globalAlpha: 0.56,
      imageSmoothingEnabled: true,
      save() { this.saved = [this.globalAlpha, this.imageSmoothingEnabled]; },
      restore() { [this.globalAlpha, this.imageSmoothingEnabled] = this.saved; },
      drawImage(canvas, x, y, w, h) {
        checked++;
        assert.equal(this.globalAlpha, 0.28);
        assert.equal(this.imageSmoothingEnabled, false);
        assert.deepEqual([canvas.width, canvas.height], [38, 34]);
        assert.equal(x + w / 2, 50);
        assert.ok(y + h > 60);
      },
    };
    const cel = { palette: 0, facing: 0, pose: 'run', frame: 5 };
    assert.equal(drawPixelCel(ctx, cel, 50, 60, { alpha: 0.5 }), true);
    assert.equal(drawPixelCel(ctx, cel, 50, 60, { alpha: 0.5 }), true);
    assert.equal(created, 1);
    assert.equal(checked, 2);
    assert.equal(ctx.globalAlpha, 0.56);
  } finally {
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  }
});
