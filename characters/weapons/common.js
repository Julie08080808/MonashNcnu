// Shared weapon helpers: additive spark particles (one draw call per cloud, updated in place),
// cached materials, and mounting into a hand socket.
import * as THREE from 'three';
import { canvasTexture } from '../core/ProceduralParts.js';

export const markShared = o => { o.userData.shared = true; return o; };

let dot;
const dotTexture = () => dot ||= markShared(canvasTexture(32, 32, (c, w) => {
  const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  g.addColorStop(0, '#fff'); g.addColorStop(.4, '#ffffff88'); g.addColorStop(1, '#fff0');
  c.fillStyle = g; c.fillRect(0, 0, w, w);
}));

const sparkCache = new Map();
/** Additive, screen-sized point material (works with the orthographic camera). */
export function sparkMaterial(color, size = 5, k = 1.5) {
  const key = color + size + k;
  if (!sparkCache.has(key)) sparkCache.set(key, markShared(new THREE.PointsMaterial({
    name: 'spark' + color, size, sizeAttenuation: false, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, color: new THREE.Color(color).multiplyScalar(k), map: dotTexture(),
  })));
  return sparkCache.get(key);
}

const matCache = new Map();
/** Cached MeshStandardMaterial (shared between instances, never disposed per instance). */
export function stdMat(name, params) {
  if (!matCache.has(name)) matCache.set(name, markShared(new THREE.MeshStandardMaterial({ name, ...params })));
  return matCache.get(name);
}
export function basicMat(name, params) {
  if (!matCache.has(name)) matCache.set(name, markShared(new THREE.MeshBasicMaterial({ name, ...params })));
  return matCache.get(name);
}

/** Particle cloud. `fn(i, t, seed[3], outVector3)` writes each particle's local position. */
export class SparkCloud {
  constructor(material, count, fn, bounds = new THREE.Sphere(new THREE.Vector3(0, .5, 0), 1.5)) {
    this.n = count; this.fn = fn;
    this.seed = Float32Array.from({ length: count * 3 }, () => Math.random());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.boundingSphere = bounds;
    this.points = new THREE.Points(g, material); this.points.frustumCulled = false;
    this.points.userData.noShadow = true;
    this._v = new THREE.Vector3(); this._s = new Float32Array(3);
  }
  update(t) {
    const p = this.points.geometry.attributes.position, s = this.seed, v = this._v, sd = this._s;
    for (let i = 0; i < this.n; i++) {
      sd[0] = s[i * 3]; sd[1] = s[i * 3 + 1]; sd[2] = s[i * 3 + 2];
      this.fn(i, t, sd, v); p.setXYZ(i, v.x, v.y, v.z);
    }
    p.needsUpdate = true;
  }
  dispose() { this.points.geometry.dispose(); this.points.removeFromParent(); }
}

export function mountAt(obj, parent, pos = [0, 0, 0], rot = [0, 0, 0]) {
  if (!parent) return false;
  obj.position.set(...pos); obj.rotation.set(...rot); parent.add(obj);
  return true;
}
