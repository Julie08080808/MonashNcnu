// Isometric-style third-person follow camera for the orthographic diorama view.
// Damped follow with a small look-ahead, plus wheel / API zoom within limits.
import * as THREE from 'three';

export class CameraController {
  constructor(camera, {
    offset = new THREE.Vector3(1, 1.15, 1).normalize().multiplyScalar(60),
    zoom = 6.4, minZoom = 4.6, maxZoom = 10, damping = 7, lookAhead = .18, zoomDamping = 10,
  } = {}) {
    this.camera = camera;
    this.offset = offset;
    this.follow = new THREE.Vector3();
    this.zoom = zoom; this.targetZoom = zoom;
    Object.assign(this, { minZoom, maxZoom, damping, lookAhead, zoomDamping });
    this.onZoom = null; // set by the engine to update the projection
    this._goal = new THREE.Vector3();
  }

  /** Instantly frame a point (spawn, teleport). */
  snap(pos) { this.follow.set(pos.x, pos.y, pos.z); this.apply(); }

  /**
   * @param {number} dt seconds
   * @param {THREE.Vector3} pos target ground position
   * @param {THREE.Vector3} [vel] horizontal velocity for look-ahead
   */
  update(dt, pos, vel) {
    const g = this._goal.copy(pos);
    if (vel) { g.x += vel.x * this.lookAhead; g.z += vel.z * this.lookAhead; }
    this.follow.lerp(g, 1 - Math.exp(-this.damping * dt));
    if (Math.abs(this.targetZoom - this.zoom) > 1e-3) {
      this.zoom += (this.targetZoom - this.zoom) * (1 - Math.exp(-this.zoomDamping * dt));
      this.onZoom?.(this.zoom);
    }
    this.apply();
  }

  apply() {
    this.camera.position.copy(this.follow).add(this.offset);
    this.camera.lookAt(this.follow);
  }

  setZoom(z) { this.targetZoom = THREE.MathUtils.clamp(z, this.minZoom, this.maxZoom); }
  zoomBy(f) { this.setZoom(this.targetZoom * f); }

  /** Mouse-wheel zoom on an element. Returns a detach function. */
  bindWheel(el) {
    const h = e => { e.preventDefault(); this.zoomBy(Math.exp(Math.sign(e.deltaY) * .1)); };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }
}
