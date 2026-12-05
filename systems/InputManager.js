// Keyboard (+ optional analog stick) input. Produces a movement axis where y = -1 means "forward" (up the
// screen), plus run / jump flags. Jump is edge-triggered and consumed once per press.

const MOVE = {
  w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1],
  a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0],
};
const TYPING = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

export class InputManager {
  constructor(target = window) {
    this.target = target;
    this.keys = new Set();
    this.analog = { x: 0, y: 0 };
    this.axis = { x: 0, y: 0 };
    this.run = false;
    this._jumpQueued = false;
    this.enabled = true;
    this._down = e => this._onKey(e, true);
    this._up = e => this._onKey(e, false);
    this._blur = () => this.clear();
    this._vis = () => { if (document.hidden) this.clear(); };
    target.addEventListener('keydown', this._down);
    target.addEventListener('keyup', this._up);
    window.addEventListener('blur', this._blur);
    document.addEventListener('visibilitychange', this._vis);
  }

  _onKey(e, down) {
    if (TYPING.has(e.target?.tagName)) return;
    const k = e.key === ' ' ? 'space' : e.key.toLowerCase();
    const handled = k in MOVE || k === 'shift' || k === 'space';
    if (!handled || (down && !this.enabled)) return; // menus own the keyboard while input is disabled
    e.preventDefault(); // also stops Space from "clicking" a focused button
    if (down) {
      if (k === 'space' && !e.repeat && this.enabled) this._jumpQueued = true;
      this.keys.add(k);
    } else this.keys.delete(k);
    this.run = this.keys.has('shift');
    this._recompute();
  }

  _recompute() {
    let x = 0, y = 0;
    for (const k of this.keys) { const m = MOVE[k]; if (m) { x += m[0]; y += m[1]; } }
    x = Math.max(-1, Math.min(1, x + this.analog.x));
    y = Math.max(-1, Math.min(1, y + this.analog.y));
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; } // diagonal keys never move faster
    if (!this.enabled) x = y = 0;          // e.g. while a menu overlay is open
    this.axis.x = x; this.axis.y = y;
  }

  /** Analog input from an on-screen joystick or gamepad, components in [-1, 1]. */
  setAnalog(x, y) {
    this.analog.x = Math.max(-1, Math.min(1, Number(x) || 0));
    this.analog.y = Math.max(-1, Math.min(1, Number(y) || 0));
    this._recompute();
  }
  /** Pause / resume gameplay input (menus); keys held meanwhile are forgotten. */
  setEnabled(v) { this.enabled = !!v; this.clear(); }
  /** Programmatic jump (touch button, network replay…). */
  pressJump() { if (this.enabled) this._jumpQueued = true; }
  consumeJump() { const j = this._jumpQueued; this._jumpQueued = false; return j; }

  clear() {
    this.keys.clear(); this.analog.x = this.analog.y = 0; this.run = false; this._jumpQueued = false;
    this._recompute();
  }

  dispose() {
    this.target.removeEventListener('keydown', this._down);
    this.target.removeEventListener('keyup', this._up);
    window.removeEventListener('blur', this._blur);
    document.removeEventListener('visibilitychange', this._vis);
  }
}
