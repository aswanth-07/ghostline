// Crisp pixel primitives. Canvas paths anti-alias; these helpers rasterise
// with whole-pixel rectangles so every edge stays hard.

const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export function makeCanvas(width, height) {
  const element = document.createElement('canvas');
  element.width = Math.max(1, Math.ceil(width));
  element.height = Math.max(1, Math.ceil(height));
  const ctx = element.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return [element, ctx];
}

const patternCache = new Map();

// Ordered-dither fill: `level` in 0..16 lit pixels per 4x4 cell.
export function ditherPattern(ctx, color, level) {
  const key = `${color}|${level}`;
  let pattern = patternCache.get(key);
  if (pattern) return pattern;
  const [tile, tctx] = makeCanvas(4, 4);
  tctx.fillStyle = color;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (BAYER4[y][x] < level) tctx.fillRect(x, y, 1, 1);
  pattern = ctx.createPattern(tile, 'repeat');
  patternCache.set(key, pattern);
  return pattern;
}

// Scanline polygon fill with the current fillStyle.
export function fillPolygon(ctx, points) {
  if (points.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of points) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const top = Math.ceil(minY - 0.5);
  const bottom = Math.floor(maxY - 0.5);
  const crossings = [];
  for (let y = top; y <= bottom; y++) {
    const sampleY = y + 0.5;
    crossings.length = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if ((yi <= sampleY && yj > sampleY) || (yj <= sampleY && yi > sampleY)) {
        crossings.push(xi + ((sampleY - yi) / (yj - yi)) * (xj - xi));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const x0 = Math.round(crossings[k]);
      const x1 = Math.round(crossings[k + 1]);
      if (x1 > x0) ctx.fillRect(x0, y, x1 - x0, 1);
    }
  }
}

export function fillCircle(ctx, cx, cy, radius) {
  const r = Math.max(0, radius);
  const top = Math.ceil(cy - r - 0.5);
  const bottom = Math.floor(cy + r - 0.5);
  for (let y = top; y <= bottom; y++) {
    const dy = y + 0.5 - cy;
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    const x0 = Math.round(cx - half);
    const x1 = Math.round(cx + half);
    if (x1 > x0) ctx.fillRect(x0, y, x1 - x0, 1);
  }
}

// One-pixel ring (midpoint circle).
export function strokeCircle(ctx, cx, cy, radius) {
  const r = Math.round(radius);
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  let x = r;
  let y = 0;
  let error = 1 - r;
  while (x >= y) {
    for (const [px, py] of [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]]) {
      ctx.fillRect(x0 + px, y0 + py, 1, 1);
    }
    y += 1;
    if (error < 0) error += 2 * y + 1;
    else {
      x -= 1;
      error += 2 * (y - x) + 1;
    }
  }
}

// Dashed / partial ring from angle a0 to a1 (radians, clockwise on screen).
export function arc(ctx, cx, cy, radius, a0, a1, step = 1) {
  const circumference = Math.max(8, Math.round(radius * Math.abs(a1 - a0)));
  const seen = new Set();
  for (let i = 0; i <= circumference; i += step) {
    const angle = a0 + ((a1 - a0) * i) / circumference;
    const x = Math.round(cx + Math.cos(angle) * radius);
    const y = Math.round(cy + Math.sin(angle) * radius);
    const key = x * 4096 + y;
    if (seen.has(key)) continue;
    seen.add(key);
    ctx.fillRect(x, y, 1, 1);
  }
}

export function line(ctx, x0, y0, x1, y1, dash = 0) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  let n = 0;
  for (;;) {
    if (!dash || Math.floor(n / dash) % 2 === 0) ctx.fillRect(x0, y0, 1, 1);
    n += 1;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * error;
    if (e2 >= dy) {
      error += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      error += dx;
      y0 += sy;
    }
  }
}

// Dithered radial light: alpha steps 0..1 baked with a Bayer matrix.
const lightCache = new Map();
export function lightSprite(radius, color = '#fff', bands = 4) {
  const key = `${radius}|${color}|${bands}`;
  let sprite = lightCache.get(key);
  if (sprite) return sprite;
  const size = radius * 2;
  const [element, ctx] = makeCanvas(size, size);
  ctx.fillStyle = color;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - radius, y + 0.5 - radius) / radius;
      if (d >= 1) continue;
      const intensity = (1 - d) * bands;
      const level = Math.floor(intensity);
      const fraction = intensity - level;
      const lit = BAYER4[y & 3][x & 3] / 16 < fraction ? level + 1 : level;
      if (lit <= 0) continue;
      ctx.globalAlpha = Math.min(1, lit / bands);
      ctx.fillRect(x, y, 1, 1);
    }
  }
  ctx.globalAlpha = 1;
  lightCache.set(key, element);
  return element;
}

// Bevelled pixel panel used across the UI.
export function panel(ctx, x, y, w, h, { fill = '#12122a', border = '#2e2e5a', highlight = '#4a4a86', shadow = '#05050a' } = {}) {
  x = Math.round(x);
  y = Math.round(y);
  w = Math.round(w);
  h = Math.round(h);
  ctx.fillStyle = shadow;
  ctx.fillRect(x + 1, y + h, w, 1);
  ctx.fillRect(x + w, y + 1, 1, h);
  ctx.fillStyle = border;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fill;
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = highlight;
  ctx.fillRect(x + 1, y + 1, w - 2, 1);
}

export function hash2(x, y, seed = 0) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function bayer(x, y) {
  return BAYER4[y & 3][x & 3] / 16;
}
