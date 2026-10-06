// Keyboard and pointer input in game-pixel coordinates.

const GAME_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Enter', 'Escape', 'Backspace',
]);

export class Input {
  constructor(screen) {
    this.screen = screen;
    this.held = new Set();
    this.pressed = [];
    this.pointers = new Map();
    this.clicks = [];
    this.lastPointer = null;
    this.touchMode = matchMedia('(pointer: coarse)').matches;
    this.hover = null;
    this.isActive = () => true;
    const canvas = screen.canvas;
    window.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!this.isActive()) return;
      if (GAME_KEYS.has(event.code)) event.preventDefault();
      if (!event.repeat) this.pressed.push(event.code);
      this.held.add(event.code);
      this.touchMode = false;
    });
    window.addEventListener('keyup', (event) => this.held.delete(event.code));
    document.addEventListener('focusin', (event) => {
      if (event.target !== canvas) this.clear();
    });
    window.addEventListener('blur', () => {
      this.held.clear();
      this.pointers.clear();
    });
    const point = (event) => this.screen.toGame(event.clientX, event.clientY);
    canvas.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (error) {
        // Pointer capture is best effort.
      }
      const [x, y] = point(event);
      this.touchMode = event.pointerType === 'touch' || event.pointerType === 'pen';
      this.pointers.set(event.pointerId, { id: event.pointerId, x, y, startX: x, startY: y, fresh: true, type: event.pointerType });
      this.lastPointer = { x, y };
    });
    canvas.addEventListener('pointermove', (event) => {
      const [x, y] = point(event);
      const pointer = this.pointers.get(event.pointerId);
      if (pointer) {
        pointer.x = x;
        pointer.y = y;
      }
      if (event.pointerType === 'mouse') this.hover = { x, y };
    });
    const release = (event) => {
      const pointer = this.pointers.get(event.pointerId);
      if (!pointer) return;
      const [x, y] = point(event);
      this.pointers.delete(event.pointerId);
      if (event.type === 'pointerup') this.clicks.push({ x, y, startX: pointer.startX, startY: pointer.startY, id: event.pointerId, consumed: pointer.consumed });
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') this.hover = null;
    });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  isHeld(...codes) {
    return codes.some((code) => this.held.has(code));
  }

  clear() {
    this.held.clear();
    this.pressed.length = 0;
    this.pointers.clear();
    this.clicks.length = 0;
  }

  wasPressed(...codes) {
    return this.pressed.some((code) => codes.includes(code));
  }

  consume(...codes) {
    const index = this.pressed.findIndex((code) => codes.includes(code));
    if (index < 0) return false;
    this.pressed.splice(index, 1);
    return true;
  }

  // A click or tap released inside a rectangle this frame.
  clicked(x, y, w, h) {
    for (const click of this.clicks) {
      if (click.used) continue;
      const inside = (px, py) => px >= x && px < x + w && py >= y && py < y + h;
      if (inside(click.x, click.y) && inside(click.startX, click.startY)) {
        click.used = true;
        return true;
      }
    }
    return false;
  }

  pressedIn(x, y, w, h) {
    for (const pointer of this.pointers.values()) {
      if (pointer.startX >= x && pointer.startX < x + w && pointer.startY >= y && pointer.startY < y + h) return pointer;
    }
    return null;
  }

  hovering(x, y, w, h) {
    const h0 = this.hover;
    return Boolean(h0 && h0.x >= x && h0.x < x + w && h0.y >= y && h0.y < y + h);
  }

  endFrame() {
    this.pressed.length = 0;
    this.clicks.length = 0;
    for (const pointer of this.pointers.values()) pointer.fresh = false;
  }

  movement() {
    const up = this.isHeld('KeyW', 'ArrowUp');
    const down = this.isHeld('KeyS', 'ArrowDown');
    const left = this.isHeld('KeyA', 'ArrowLeft');
    const right = this.isHeld('KeyD', 'ArrowRight');
    const vertical = (down ? 1 : 0) - (up ? 1 : 0);
    const horizontal = (right ? 1 : 0) - (left ? 1 : 0);
    return MOVE_LOOKUP[`${horizontal},${vertical}`];
  }
}

export const MOVE_LOOKUP = {
  '0,0': 0, '0,-1': 1, '1,-1': 2, '1,0': 3, '1,1': 4, '0,1': 5, '-1,1': 6, '-1,0': 7, '-1,-1': 8,
};

// Joystick vector to one of the eight movement directions (as the game's
// original touch mapping: 45-degree sectors starting east).
export function moveFromVector(dx, dy, deadzone) {
  if (Math.hypot(dx, dy) < deadzone) return 0;
  const sector = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  return [3, 4, 5, 6, 7, 8, 1, 2][sector];
}
