// Build the static arcade into .web-build/arcade with no dependencies.
//
//   node web/arcade/build.mjs            production build
//   node web/arcade/build.mjs --serve    build, then serve on http://localhost:8080
//
// Modules are bundled by a small ES-module linker (each module becomes a
// closure returning its exports), assets are content-hashed for immutable
// caching, and the released ONNX policy is repacked into a flat float32 blob
// without changing a single weight.

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { packPolicy } from './tools/onnx.mjs';
import { encodePng, renderIcon } from './tools/png.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const OUT = join(REPO, '.web-build', 'arcade');
const MODEL = join(REPO, 'models', 'ghostline-policy.onnx');
const EXPECTED_FINGERPRINT = '521c449a8bd9a540977a918f5b094dd3aeff44cc579a55f75e22a74bab20e129';

const hash = (data) => createHash('sha256').update(data).digest('hex');

// ------------------------------------------------------------------ linker
const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?\s*$/gm;
const EXPORT_DECL = /^export\s+(async\s+function|function\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/gm;

function link(entry) {
  const modules = new Map();
  const order = [];
  const visit = (file, stack = []) => {
    if (modules.has(file)) return;
    if (stack.includes(file)) throw new Error(`circular import: ${[...stack, file].map((f) => relative(HERE, f)).join(' -> ')}`);
    const source = readFileSync(file, 'utf8');
    const imports = [];
    for (const match of source.matchAll(IMPORT)) {
      const names = match[1].split(',').map((s) => s.trim()).filter(Boolean).map((spec) => {
        const [name, alias] = spec.split(/\s+as\s+/);
        return alias ? `${name.trim()}: ${alias.trim()}` : name.trim();
      });
      imports.push({ names, file: resolve(dirname(file), match[2]) });
    }
    for (const dependency of imports) visit(dependency.file, [...stack, file]);
    const exports = [...source.matchAll(EXPORT_DECL)].map((match) => match[2]);
    modules.set(file, { source, imports, exports, id: `m${modules.size}` });
    order.push(file);
  };
  visit(entry);
  const chunks = order.map((file) => {
    const { source, imports, exports, id } = modules.get(file);
    const header = imports
      .filter((dependency) => dependency.names.length)
      .map((dependency) => `const { ${dependency.names.join(', ')} } = ${modules.get(dependency.file).id};`)
      .join('\n');
    const body = source.replace(IMPORT, '').replace(/^export\s+(?=(async\s+function|function|class|const|let)\s)/gm, '');
    return `// ${relative(HERE, file).replaceAll('\\', '/')}\nconst ${id} = (() => {\n${header}\n${body}\nreturn { ${exports.join(', ')} };\n})();`;
  });
  return `(() => {\n'use strict';\n${chunks.join('\n')}\n})();\n`;
}

// Conservative size reduction: drop comment-only lines and indentation.
// Sources keep template literals on one line so no string content is touched.
function compact(code) {
  return code
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'))
    .join('\n');
}

// ----------------------------------------------------------------- server
function serve(root, port) {
  const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
    '.png': 'image/png', '.bin': 'application/octet-stream', '.webmanifest': 'application/manifest+json',
    '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2',
  };
  createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    // Local QA only: the page can POST a PNG of its canvas for inspection.
    if (request.method === 'POST' && path === '/__shot') {
      const name = (new URL(request.url, 'http://localhost').searchParams.get('name') || 'shot').replace(/[^a-z0-9_-]/gi, '');
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        const dir = join(REPO, '.web-build', 'shots');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${name}.png`), Buffer.concat(chunks));
        response.writeHead(204);
        response.end();
      });
      return;
    }
    if (path.endsWith('/')) path += 'index.html';
    const file = join(root, path);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(readFileSync(file));
  }).listen(port, () => console.log(`serving ${root} at http://localhost:${port}/`));
}

// ------------------------------------------------------------------ build
function build() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const { blob, manifest } = packPolicy(MODEL);
  if (manifest.fingerprint !== EXPECTED_FINGERPRINT) {
    throw new Error(`policy fingerprint ${manifest.fingerprint} is not the released contract`);
  }
  const weights = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  const weightsName = `policy.${hash(weights).slice(0, 12)}.bin`;
  writeFileSync(join(OUT, weightsName), weights);
  const onnxDigest = hash(readFileSync(MODEL));

  const workerCode = compact(link(join(HERE, 'src', 'game', 'worker.js')));
  const workerName = `worker.${hash(workerCode).slice(0, 12)}.js`;
  writeFileSync(join(OUT, workerName), workerCode);

  const release = {
    weights: weightsName,
    weightsBytes: weights.length,
    worker: workerName,
    onnxSha256: onnxDigest,
    manifest: { ...manifest },
  };
  const appCode = compact(`globalThis.GHOSTLINE_RELEASE = ${JSON.stringify(release)};\n${link(join(HERE, 'src', 'game', 'main.js'))}`);
  const appName = `app.${hash(appCode).slice(0, 12)}.js`;
  writeFileSync(join(OUT, appName), appCode);

  const css = readFileSync(join(HERE, 'style.css'));
  const cssName = `style.${hash(css).slice(0, 12)}.css`;
  writeFileSync(join(OUT, cssName), css);
  mkdirSync(join(OUT, 'fonts'), { recursive: true });
  for (const fontFile of ['pixelify-sans.woff2', 'OFL.txt']) copyFileSync(join(HERE, 'public', 'fonts', fontFile), join(OUT, 'fonts', fontFile));

  for (const size of [32, 180, 192, 512]) {
    writeFileSync(join(OUT, size === 32 ? 'favicon.png' : `icon-${size}.png`), encodePng(renderIcon(size)));
  }
  for (const asset of ['og.png']) {
    const source = join(HERE, 'public', asset);
    if (existsSync(source)) copyFileSync(source, join(OUT, asset));
  }
  copyFileSync(join(REPO, 'LICENSE'), join(OUT, 'LICENSE.txt'));
  copyFileSync(join(REPO, 'THIRD_PARTY_NOTICES.md'), join(OUT, 'THIRD_PARTY_NOTICES.txt'));
  writeFileSync(join(OUT, 'manifest.webmanifest'), JSON.stringify({
    name: 'Ghostline',
    short_name: 'Ghostline',
    description: 'A pixel-art stealth heist where a trained neural network plays by the same rules as you.',
    start_url: '/',
    display: 'fullscreen',
    orientation: 'any',
    background_color: '#07070d',
    theme_color: '#07070d',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }, null, 2));

  const html = readFileSync(join(HERE, 'index.html'), 'utf8')
    .replaceAll('{{APP}}', appName)
    .replaceAll('{{CSS}}', cssName)
    .replaceAll('{{WEIGHTS}}', weightsName);
  writeFileSync(join(OUT, 'index.html'), html);

  const report = {
    app: { file: appName, bytes: appCode.length, gzip: gzipSync(appCode).length },
    worker: { file: workerName, bytes: workerCode.length, gzip: gzipSync(workerCode).length },
    html: { bytes: html.length, gzip: gzipSync(html).length },
    weights: { file: weightsName, bytes: weights.length, parameters: manifest.parameters },
    css: { file: cssName, bytes: css.length, gzip: gzipSync(css).length },
    font: { bytes: statSync(join(OUT, 'fonts', 'pixelify-sans.woff2')).size },
    onnxSha256: onnxDigest,
    fingerprint: manifest.fingerprint,
  };
  report.firstLoadGzip = report.app.gzip + report.html.gzip + report.css.gzip + report.font.bytes;
  if (report.firstLoadGzip > 150 * 1024) throw new Error('initial interface exceeds 150 KiB');
  writeFileSync(join(OUT, 'build-report.json'), JSON.stringify(report, null, 2));
  console.log(`arcade built in ${relative(REPO, OUT)}`);
  console.log(`  html ${report.html.bytes} B, app ${report.app.bytes} B (${report.app.gzip} B gzip), worker ${report.worker.gzip} B gzip`);
  console.log(`  first load ~${(report.firstLoadGzip / 1024).toFixed(1)} KiB gzip; policy ${(weights.length / 1048576).toFixed(2)} MiB lazy`);
  return report;
}

build();
if (process.argv.includes('--serve')) serve(OUT, Number(process.env.PORT || 8080));
