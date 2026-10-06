import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

test('the static distribution ships hashed assets, font notices and a bounded initial interface', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const build = spawnSync(process.execPath, ['web/arcade/build.mjs'], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const out = join(root, '.web-build', 'arcade');
  const report = JSON.parse(readFileSync(join(out, 'build-report.json')));
  for (const key of ['app', 'worker', 'css', 'weights']) {
    const bytes = readFileSync(join(out, report[key].file));
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    assert.ok(report[key].file.includes(`.${digest}.`), `${key} must use its content hash`);
  }
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.ok(html.includes(report.css.file));
  assert.ok(html.includes(report.app.file));
  assert.ok(html.includes('fonts/pixelify-sans.woff2'));
  for (const file of ['LICENSE.txt', 'THIRD_PARTY_NOTICES.txt', 'fonts/OFL.txt']) assert.ok(existsSync(join(out, file)), `${file} must ship`);
  const measured = ['app', 'css'].reduce((total, key) => total + gzipSync(readFileSync(join(out, report[key].file))).length, 0) + gzipSync(Buffer.from(html)).length + readFileSync(join(out, 'fonts/pixelify-sans.woff2')).length;
  assert.equal(report.firstLoadGzip, measured);
  assert.ok(measured <= 150 * 1024);
  assert.equal(report.onnxSha256, 'd27ff0aed1f9578b21fd490aa9071abc417c8b1a3e662832e988a96bbc7c031a');
});
