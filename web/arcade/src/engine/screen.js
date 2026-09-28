// Pixel-perfect presentation: the game renders into a low-resolution canvas
// whose every game pixel covers an integer number of device pixels, so the
// browser's nearest-neighbour upscale is exact on any phone or monitor.

export class Screen {
  constructor(canvas, crt) {
    this.canvas = canvas;
    this.crt = crt;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.width = 320;
    this.height = 180;
    this.scale = 1;
    this.dpr = 1;
    this.listeners = [];
    const resize = () => this.resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 120));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
    this.resize();
  }

  onResize(listener) {
    this.listeners.push(listener);
  }

  get portrait() {
    return this.height > this.width * 1.05;
  }

  resize() {
    const dpr = Math.max(1, Math.min(4, window.devicePixelRatio || 1));
    const viewport = window.visualViewport;
    const cssW = Math.max(1, Math.round(viewport ? viewport.width : window.innerWidth));
    const cssH = Math.max(1, Math.round(viewport ? viewport.height : window.innerHeight));
    const deviceW = Math.round(cssW * dpr);
    const deviceH = Math.round(cssH * dpr);
    const landscape = deviceW >= deviceH;
    // Game pixels along the short side: enough world to read the situation,
    // chunky enough that the pixels are the point.
    const target = landscape ? 360 : 380;
    const scale = Math.max(1, Math.round(Math.min(deviceW, deviceH) / target));
    const width = Math.ceil(deviceW / scale);
    const height = Math.ceil(deviceH / scale);
    const changed = width !== this.width || height !== this.height || scale !== this.scale || dpr !== this.dpr;
    this.width = width;
    this.height = height;
    this.scale = scale;
    this.dpr = dpr;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    const styleW = `${(width * scale) / dpr}px`;
    const styleH = `${(height * scale) / dpr}px`;
    for (const element of [this.canvas, this.crt]) {
      element.style.width = styleW;
      element.style.height = styleH;
    }
    this.crt.style.setProperty('--px', `${scale / dpr}px`);
    this.ctx.imageSmoothingEnabled = false;
    if (changed) for (const listener of this.listeners) listener(this);
  }

  // Client coordinates to game pixels.
  toGame(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return [
      ((clientX - rect.left) / rect.width) * this.width,
      ((clientY - rect.top) / rect.height) * this.height,
    ];
  }

  setCrt(enabled) {
    this.crt.classList.toggle('on', Boolean(enabled));
  }
}
