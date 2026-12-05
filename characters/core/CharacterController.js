// Movement & physics for any character: camera-relative 8-way movement, acceleration / deceleration,
// smooth turning, gravity, jumping, step-up, and collision via CharacterCollider.
// It knows nothing about the model — it moves `character.root` and exposes state for the animator.
import * as THREE from 'three';

const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _wish = new THREE.Vector3();

function approach(cur, target, maxDelta) {
  const d = target - cur;
  return Math.abs(d) <= maxDelta ? target : cur + Math.sign(d) * maxDelta;
}

export class CharacterController {
  /**
   * @param {import('./BaseCharacter.js').BaseCharacter} character
   * @param {import('./CharacterCollider.js').CharacterCollider} collider
   */
  constructor(character, collider) {
    this.character = character;
    this.collider = collider;
    this.m = character.config.movement;
    this.velocity = new THREE.Vector3();   // horizontal x/z (m/s) + vertical y
    this.grounded = true;
    this.yaw = 0;                          // facing angle around +Y (0 = +Z)
    this.facing = new THREE.Vector3(0, 0, 1);
    this.inputStrength = 0;
    this.running = false;
    this.landImpact = 0;                   // vertical speed at last landing (for squash)
    this.events = [];                      // 'jump' | 'land' this frame
    this.enabled = true;
    this.speedMul = 1;                     // status effects (slow / speed boost)
  }

  get position() { return this.character.root.position; }
  get horizontalSpeed() { return Math.hypot(this.velocity.x, this.velocity.z); }

  /** Place on the map at a safe height and reset motion. */
  teleport(x, y, z) {
    this.position.set(x, Math.max(y, this.collider.groundAt(x, z)), z);
    this.velocity.set(0, 0, 0); this.grounded = true;
  }
  setYaw(yaw) { this.yaw = yaw; this.facing.set(Math.sin(yaw), 0, Math.cos(yaw)); this.character.model.rotation.y = yaw; }

  /**
   * @param {number} dt
   * @param {{axis:{x:number,y:number}, run:boolean, jump:boolean}} input  axis.y = -1 → forward
   * @param {THREE.Camera} camera  movement is relative to the camera's ground-projected view
   */
  update(dt, input, camera) {
    this.events.length = 0;
    const m = this.m, pos = this.position, v = this.velocity;
    const alive = this.enabled && this.character.alive;

    // ---- desired horizontal velocity (camera relative, normalised so diagonals are not faster)
    camera.getWorldDirection(_fwd); _fwd.y = 0; _fwd.normalize();
    _right.crossVectors(_fwd, camera.up).normalize();
    _wish.set(0, 0, 0);
    if (alive) _wish.addScaledVector(_right, input.axis.x).addScaledVector(_fwd, -input.axis.y);
    let strength = Math.min(1, _wish.length());
    if (strength > 1e-3) _wish.divideScalar(_wish.length()); else strength = 0;
    if (this.character.animator?.locksMovement) strength *= .25;
    this.inputStrength = strength;
    this.running = alive && input.run && strength > .1;
    const speed = (this.running ? m.runSpeed : m.walkSpeed) * strength * this.speedMul;
    const tx = _wish.x * speed, tz = _wish.z * speed;

    // ---- acceleration toward target (per-axis "approach" keeps it frame-rate independent)
    const accel = (strength > 0 ? m.acceleration : m.deceleration) * (this.grounded ? 1 : m.airControl);
    const cur = Math.hypot(v.x, v.z), tgt = Math.hypot(tx, tz);
    const rate = tgt > cur ? accel : Math.max(accel, m.deceleration * (this.grounded ? 1 : m.airControl));
    const dvx = tx - v.x, dvz = tz - v.z, dl = Math.hypot(dvx, dvz), step = rate * dt;
    if (dl <= step) { v.x = tx; v.z = tz; } else { v.x += dvx / dl * step; v.z += dvz / dl * step; }

    // ---- integrate with axis-separated collision (slides along walls); sub-step big moves
    const dx = v.x * dt, dz = v.z * dt;
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (this.collider.radius * .5)));
    for (let i = 0; i < n; i++) {
      const sx = dx / n, sz = dz / n;
      if (sx && this.collider.canOccupy(pos.x + sx, pos.z, pos.y)) pos.x += sx; else if (sx) v.x = 0;
      if (sz && this.collider.canOccupy(pos.x, pos.z + sz, pos.y)) pos.z += sz; else if (sz) v.z = 0;
    }

    // ---- vertical: jump, gravity, landing, step up/down
    const ground = this.collider.groundAt(pos.x, pos.z);
    if (this.grounded && alive && input.jump && !this.character.animator?.locksMovement) {
      v.y = Math.sqrt(2 * m.gravity * m.jumpHeight);
      this.grounded = false; this.events.push('jump');
    }
    if (this.grounded) {
      if (pos.y - ground > .06) { this.grounded = false; v.y = 0; } // walked off a ledge
      else { pos.y = approach(pos.y, ground, dt * 3); v.y = 0; }      // smooth step up/down
    }
    if (!this.grounded) {
      v.y = Math.max(-m.maxFall, v.y - m.gravity * dt);
      pos.y += v.y * dt;
      if (pos.y <= ground) {
        this.landImpact = -v.y; pos.y = ground; v.y = 0; this.grounded = true; this.events.push('land');
      }
    }
    if (pos.y < -20) this.events.push('outOfWorld');

    // ---- smooth turn toward movement direction
    if (strength > .05 && alive) {
      const target = Math.atan2(_wish.x, _wish.z);
      let d = target - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * (1 - Math.exp(-m.turnSpeed * dt));
      this.facing.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    }
    this.character.model.rotation.y = this.yaw;
  }
}
