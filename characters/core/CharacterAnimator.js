// Animation state machine + two interchangeable drivers:
//  - ProceduralDriver: poses a pivot-based rig with per-state pose functions (used by the procedural hero)
//  - ClipDriver:       plays AnimationClips from a GLB through THREE.AnimationMixer
// Both receive the same state names (STATES) and cross-fade between them, so swapping the model for a
// rigged GLB later does not change any gameplay code.
import * as THREE from 'three';
import { STATES } from '../config/characterConfig.js';

const ONE_SHOT = new Set([STATES.ATTACK, STATES.SKILL, STATES.HIT, STATES.DEATH]);
const smooth = t => t * t * (3 - 2 * t);

/* ------------------------------------------------------------------ pose buffer */
export class Pose {
  constructor(names) {
    this.names = names; this.idx = {};
    names.forEach((n, i) => { this.idx[n] = i * 3; });
    this.r = new Float32Array(names.length * 3);
    this.p = new Float32Array(3); // hips translation offset
  }
  reset() { this.r.fill(0); this.p.fill(0); return this; }
  set(n, x = 0, y = 0, z = 0) { const i = this.idx[n]; if (i === undefined) return this; this.r[i] = x; this.r[i + 1] = y; this.r[i + 2] = z; return this; }
  add(n, x = 0, y = 0, z = 0) { const i = this.idx[n]; if (i === undefined) return this; this.r[i] += x; this.r[i + 1] += y; this.r[i + 2] += z; return this; }
  hips(x = 0, y = 0, z = 0) { this.p[0] = x; this.p[1] = y; this.p[2] = z; return this; }
  copy(o) { this.r.set(o.r); this.p.set(o.p); return this; }
  blend(a, b, w) {
    for (let i = 0; i < this.r.length; i++) this.r[i] = a.r[i] + (b.r[i] - a.r[i]) * w;
    for (let i = 0; i < 3; i++) this.p[i] = a.p[i] + (b.p[i] - a.p[i]) * w;
    return this;
  }
}

/* ------------------------------------------------------------------ procedural driver */
export class ProceduralDriver {
  /**
   * @param {{joints:Record<string,THREE.Object3D>, hips:THREE.Object3D}} rig
   * @param {Record<string,{fn:(P:Pose,t:number,ctx:object)=>void, duration?:number}>} clips
   */
  constructor(rig, clips, crossfade = .18) {
    this.rig = rig; this.clips = clips; this.crossfade = crossfade;
    this.names = Object.keys(rig.joints);
    this.bind = this.names.map(n => rig.joints[n].rotation.clone());
    this.hipsBase = rig.hips.position.clone();
    this.cur = new Pose(this.names); this.prev = new Pose(this.names); this.from = new Pose(this.names); this.out = new Pose(this.names);
    this.state = null; this.fade = 1;
  }
  duration(state) { return this.clips[state]?.duration ?? 0; }
  play(state, restart = false) {
    if (state === this.state && !restart) return;
    this.from.copy(this.out); // freeze the currently displayed pose and fade from it
    this.state = state; this.fade = 0;
  }
  update(dt, t, ctx) {
    const clip = this.clips[this.state] || this.clips[STATES.IDLE];
    clip.fn(this.cur.reset(), t, ctx);
    this.fade = Math.min(1, this.fade + dt / Math.max(1e-3, this.crossfade));
    this.out.blend(this.from, this.cur, smooth(this.fade));
    // additive layers (landing squash, hit flinch) on top of the blended pose
    ctx.additive?.(this.out, ctx);
    const r = this.out.r;
    this.names.forEach((n, i) => { const b = this.bind[i], j = this.rig.joints[n]; j.rotation.set(b.x + r[i * 3], b.y + r[i * 3 + 1], b.z + r[i * 3 + 2]); });
    this.rig.hips.position.set(this.hipsBase.x + this.out.p[0], this.hipsBase.y + this.out.p[1], this.hipsBase.z + this.out.p[2]);
  }
}

/* ------------------------------------------------------------------ clip driver (GLB) */
export class ClipDriver {
  constructor(root, clips, names, crossfade = .18) {
    this.mixer = new THREE.AnimationMixer(root); this.crossfade = crossfade; this.actions = {};
    for (const [state, clipName] of Object.entries(names)) {
      const clip = THREE.AnimationClip.findByName(clips, clipName) || clips.find(c => c.name.toLowerCase().includes(clipName.toLowerCase()));
      if (!clip) continue;
      const a = this.mixer.clipAction(clip);
      if (ONE_SHOT.has(state) || state === STATES.JUMP) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions[state] = a;
    }
    this.state = null; this.current = null;
  }
  duration(state) { return this.actions[state]?.getClip().duration ?? .5; }
  play(state, restart = false) {
    if (state === this.state && !restart) return;
    this.state = state;
    const next = this.actions[state] || (state === STATES.RUN && this.actions[STATES.WALK]) || (state === STATES.FALL && this.actions[STATES.JUMP]) || this.actions[STATES.IDLE];
    if (!next || (next === this.current && !restart)) return;
    next.reset().setEffectiveWeight(1).play();
    if (this.current) next.crossFadeFrom(this.current, this.crossfade, true);
    this.current = next;
  }
  update(dt, t, ctx) {
    if (this.current && (this.state === STATES.WALK || this.state === STATES.RUN)) this.current.setEffectiveTimeScale(THREE.MathUtils.clamp(ctx.speedRatio * 1.2, .6, 1.6));
    this.mixer.update(dt);
  }
  dispose() { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.mixer.getRoot()); }
}

/* ------------------------------------------------------------------ state machine */
export class CharacterAnimator {
  constructor(config, driver) {
    this.config = config; this.driver = driver;
    this.state = STATES.IDLE; this.time = 0;
    this.oneShot = null;          // { state, t, duration }
    this.ctx = { phase: 0, speed: 0, speedRatio: 0, vy: 0, grounded: true, land: 0, hit: 0, time: 0, turn: 0, additive: null };
    this.onStateChange = null;
    driver.play(this.state);
  }
  /** ATTACK / SKILL / HIT / DEATH. Returns false if a higher-priority action is running. */
  trigger(state) {
    if (this.state === STATES.DEATH) return false;
    if (state === STATES.HIT && this.oneShot && this.oneShot.state !== STATES.HIT) { this.ctx.hit = 1; return true; } // flinch additively
    this.oneShot = { state, t: 0, duration: this.driver.duration(state) || .5 };
    this._restart = true;
    if (state === STATES.HIT) this.ctx.hit = 1;
    return true;
  }
  revive() { this.oneShot = null; this.state = null; this._set(STATES.IDLE); }
  get locksMovement() { return !!this.oneShot && (this.oneShot.state === STATES.DEATH || this.oneShot.state === STATES.SKILL); }
  get busy() { return !!this.oneShot; }

  _set(s, restart = false) {
    if (s === this.state && !restart) return;
    const prev = this.state; this.state = s; this.time = 0; this.driver.play(s, restart);
    this.onStateChange?.(s, prev);
  }

  /** @param {import('./CharacterController.js').CharacterController} c */
  update(dt, c) {
    const ctx = this.ctx, m = this.config.movement;
    const speed = c.horizontalSpeed;
    ctx.speed = speed; ctx.speedRatio = speed / m.walkSpeed; ctx.vy = c.velocity.y; ctx.grounded = c.grounded;
    ctx.time += dt; ctx.runBlend = THREE.MathUtils.clamp((speed - m.walkSpeed) / (m.runSpeed - m.walkSpeed), 0, 1);
    // stride phase advances with distance travelled → feet don't skate at any speed
    ctx.phase += speed * dt / (.95 + ctx.runBlend * .55) * Math.PI;
    if (c.events.includes('land')) ctx.land = Math.min(1, c.landImpact / 9);
    ctx.land = Math.max(0, ctx.land - dt * 4.5);
    ctx.hit = Math.max(0, ctx.hit - dt * 3.5);

    let next;
    if (this.oneShot) {
      this.oneShot.t += dt;
      if (this.oneShot.t >= this.oneShot.duration && this.oneShot.state !== STATES.DEATH) this.oneShot = null;
    }
    if (this.oneShot) next = this.oneShot.state;
    else if (!c.grounded) next = c.locomotion === STATES.JUMP || c.locomotion === STATES.FALL
      ? c.locomotion : c.velocity.y > .5 ? STATES.JUMP : STATES.FALL;
    else if (speed > .25 && c.locomotion === STATES.RUN) next = STATES.RUN;
    else if (speed > .25 && c.locomotion === STATES.WALK) next = STATES.WALK;
    else if (speed > m.runSpeed * this.config.runThreshold) next = STATES.RUN;
    else if (speed > .25) next = STATES.WALK;
    else next = STATES.IDLE;
    // a one-shot triggered again while already playing restarts its clip
    this._set(next, this._restart && !!this.oneShot);
    this._restart = false;
    this.time += dt;
    this.driver.update(dt, this.oneShot ? this.oneShot.t : this.time, ctx);
  }
  dispose() { this.driver.dispose?.(); }
}
