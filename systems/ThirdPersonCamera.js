// 第三人稱追焦鏡頭（透視）：鏡頭在角色背後偏上方，用滑鼠／手指拖曳轉視角，滾輪縮放距離。
// 介面和 CameraController 一樣（follow / offset / zoom / update / apply / bindWheel / zoomBy / setZoom），
// 所以 maze-engine.js 不用知道現在用的是哪一種鏡頭。
import * as THREE from 'three';

const HEAD = 1.45; // 鏡頭看向角色頭部附近（公尺）

export class ThirdPersonCamera {
  constructor(camera, {
    zoom = 3.8, minZoom = 2.0, maxZoom = 8.5, damping = 9, zoomDamping = 10,
    yaw = Math.PI / 4, pitch = .3, minPitch = .06, maxPitch = 1.25, dragSpeed = .0055,
  } = {}) {
    this.camera = camera;
    this.follow = new THREE.Vector3();
    this.offset = new THREE.Vector3(0, 1, 1);   // 角色 → 鏡頭 的方向（遮擋淡出會用到）
    this.zoom = zoom; this.targetZoom = zoom;   // 這裡的 zoom ＝ 鏡頭離角色的距離
    this.yaw = yaw; this.pitch = pitch;
    Object.assign(this, { minZoom, maxZoom, damping, zoomDamping, minPitch, maxPitch, dragSpeed });
    this.onZoom = null;
    this._target = new THREE.Vector3();
    this.blockers = [];   // 擋住鏡頭的高牆：[{ id, r:[minX,minZ,maxX,maxZ] }]；鏡頭會往主角靠近而不是穿牆（所以不需要把建築變透明）
    this._f = 1;          // 目前鏡頭拉近的比例（1＝完全拉開）
  }

  snap(pos) { this.follow.set(pos.x, pos.y, pos.z); this.apply(); }

  update(dt, pos) {
    this.follow.lerp(pos, 1 - Math.exp(-this.damping * dt));
    if (Math.abs(this.targetZoom - this.zoom) > 1e-3) {
      this.zoom += (this.targetZoom - this.zoom) * (1 - Math.exp(-this.zoomDamping * dt));
      this.onZoom?.(this.zoom);
    }
    this.apply();
  }

  apply() {
    const cp = Math.cos(this.pitch);
    this.offset.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp).multiplyScalar(this.zoom);
    this._target.copy(this.follow); this._target.y += HEAD;
    // 鏡頭碰撞：主角到鏡頭之間有高牆，就把鏡頭拉近到牆前面（拉近很快、放開比較慢，避免畫面抖）
    const want = this._clearFraction(this._target, this.offset);
    this._f += (want - this._f) * (want < this._f ? .5 : .08);
    this.camera.position.copy(this._target).addScaledVector(this.offset, this._f);
    this.camera.lookAt(this._target);
  }

  /** 0.25～1：從主角往鏡頭方向，離第一面牆多遠（比例）。只看水平方向（牆夠高，視為擋住）。 */
  _clearFraction(T, off) {
    let tHit = 1; const pad = .35;
    for (const { r } of this.blockers) {
      let t0 = 0, t1 = 1;
      for (const [o, d, lo, hi] of [[T.x, off.x, r[0] - pad, r[2] + pad], [T.z, off.z, r[1] - pad, r[3] + pad]]) {
        if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) { t0 = 2; break; } continue; }
        let a = (lo - o) / d, b = (hi - o) / d; if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) break;
      }
      if (t0 <= t1 && t0 < tHit && t0 > 0) tHit = t0;
    }
    return Math.max(.3, tHit);
  }

  setZoom(z) { this.targetZoom = THREE.MathUtils.clamp(z, this.minZoom, this.maxZoom); }
  zoomBy(f) { this.setZoom(this.targetZoom * f); }
  rotateBy(dx, dy) {
    this.yaw -= dx * this.dragSpeed;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * this.dragSpeed, this.minPitch, this.maxPitch);
  }

  /** 滾輪縮放 ＋ 在 3D 畫面上拖曳轉視角（只吃畫布上的操作，按鈕和搖桿不受影響）。回傳解除函式。 */
  bindWheel(el) {
    const wheel = e => { e.preventDefault(); this.zoomBy(Math.exp(Math.sign(e.deltaY) * .1)); };
    let drag = null;
    const down = e => {
      if (e.target.tagName !== 'CANVAS' || drag) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.target.setPointerCapture?.(e.pointerId);
    };
    const move = e => {
      if (!drag || e.pointerId !== drag.id) return;
      this.rotateBy(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX; drag.y = e.clientY;
    };
    const up = e => { if (drag && e.pointerId === drag.id) drag = null; };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    const canvas = el.querySelector('canvas'); if (canvas) canvas.style.touchAction = 'none';
    return () => {
      el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
    };
  }
}
