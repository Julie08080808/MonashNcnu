// Wind-element glaive: metal shaft, gold fittings, teal crystal and a translucent emissive crescent blade,
// plus a few swirling wind ribbons and a small particle cloud. Independent object: attach to any socket.
// Local frame: shaft along +Y, grip (where the hand holds it) at the origin.
import * as THREE from 'three';
import { lathe, band, crystal, strand, part, canvasTexture, mergeStatic, V3 } from '../core/ProceduralParts.js';

let shared;
function getShared() {
  if (shared) return shared;
  const mark = o => { o.userData.shared = true; return o; };
  const mats = {
    metal: mark(new THREE.MeshStandardMaterial({ name: 'gl_metal', color: '#d3dbe3', metalness: .9, roughness: .28 })),
    gold: mark(new THREE.MeshStandardMaterial({ name: 'gl_gold', color: '#d9a441', metalness: .85, roughness: .32 })),
    gem: mark(new THREE.MeshStandardMaterial({ name: 'gl_gem', color: '#2fe0c4', emissive: '#22d6b8', emissiveIntensity: 1.6, roughness: .15, metalness: .1 })),
    blade: mark(new THREE.MeshStandardMaterial({ name: 'gl_blade', color: '#7ff7e4', emissive: '#28e0c2', emissiveIntensity: 1.25, roughness: .2, transparent: true, opacity: .72, side: THREE.DoubleSide, depthWrite: false })),
    core: mark(new THREE.MeshBasicMaterial({ name: 'gl_core', color: new THREE.Color('#bffff4').multiplyScalar(1.6), transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
    ribbon: mark(new THREE.MeshBasicMaterial({ name: 'gl_ribbon', color: new THREE.Color('#3ff2d2').multiplyScalar(1.3), transparent: true, opacity: .32, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
    spark: mark(new THREE.PointsMaterial({
      name: 'gl_spark', size: 5, sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      color: new THREE.Color('#8ffff0').multiplyScalar(1.5),
      map: canvasTexture(32, 32, (c, w) => { const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, '#fff'); g.addColorStop(.4, '#ffffff88'); g.addColorStop(1, '#fff0'); c.fillStyle = g; c.fillRect(0, 0, w, w); }),
    })),
  };

  const blade = new THREE.Shape();
  blade.moveTo(-.02, .78);
  blade.bezierCurveTo(.34, .86, .52, 1.22, .22, 1.62);          // outer edge to the tip
  blade.bezierCurveTo(.30, 1.27, .17, 1.02, -.03, .95);          // inner edge back to the socket
  blade.closePath();
  const spur = new THREE.Shape();
  spur.moveTo(.0, .8); spur.bezierCurveTo(-.2, .82, -.3, .98, -.24, 1.12); spur.bezierCurveTo(-.2, .98, -.12, .9, .0, .9); spur.closePath();
  const ext = { depth: .012, bevelEnabled: true, bevelThickness: .008, bevelSize: .012, bevelSegments: 2, curveSegments: 18 };
  const geo = {
    shaft: lathe([[.016, -.62], [.019, -.6], [.019, .74], [.016, .76]], 10),
    grip: lathe([[.024, -.14], [.026, -.1], [.026, .12], [.024, .16]], 10),
    blade: new THREE.ExtrudeGeometry(blade, ext).translate(0, 0, -.006),
    bladeCore: new THREE.ShapeGeometry(blade, 18),
    spur: new THREE.ExtrudeGeometry(spur, ext).translate(0, 0, -.006),
    ribbonA: strand(Array.from({ length: 9 }, (_, i) => { const a = i / 8 * Math.PI * 1.6; return V3(Math.cos(a) * .3 + .1, .85 + i * .07, Math.sin(a) * .3); }), { width: .045, thickness: .002, profile: t => Math.sin(t * Math.PI), segs: 24, radial: 4, up: V3(0, 1, 0) }),
    ribbonB: strand(Array.from({ length: 9 }, (_, i) => { const a = i / 8 * Math.PI * 1.4 + 2; return V3(Math.cos(a) * .22 + .12, 1.0 + i * .06, Math.sin(a) * .22); }), { width: .035, thickness: .002, profile: t => Math.sin(t * Math.PI), segs: 24, radial: 4, up: V3(0, 1, 0) }),
  };
  for (const g of Object.values(geo)) g.userData.shared = true;

  // static template (merged per material)
  const t = new THREE.Group(); t.name = 'windGlaive';
  part(t, geo.shaft, mats.metal);
  part(t, geo.grip, mats.gold);
  for (const y of [-.58, .62, .7]) part(t, band(.022, y, .008, .012, 12, 4), mats.gold);
  part(t, lathe([[.02, .72], [.045, .76], [.05, .8], [.03, .84], [.0, .86]], 10), mats.gold);          // blade socket
  part(t, crystal(.055, .09, .07), mats.gem, [0, .84, .03]);                                        // socket gem
  part(t, crystal(.04, .06, .1), mats.gem, [0, -.7, 0]);                                           // pommel gem
  part(t, lathe([[.0, -.6], [.03, -.62], [.034, -.6], [.022, -.56]], 10), mats.gold);
  part(t, geo.blade, mats.blade).userData.keep = true;
  part(t, geo.bladeCore, mats.core, [0, 0, 0], [0, 0, 0], [.92, .97, 1]).userData.keep = true;
  part(t, geo.spur, mats.blade).userData.keep = true;
  mergeStatic(t);
  t.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; if (o.isMesh && o.material.transparent) o.userData.noShadow = true; });
  shared = { mats, geo, template: t };
  return shared;
}

export class WindGlaive {
  constructor({ particles = 28, scale = .82 } = {}) {
    const S = getShared();
    this.object = new THREE.Group(); this.object.name = 'weapon:windGlaive';
    this.mesh = S.template.clone(true); this.object.add(this.mesh);
    this.mesh.scale.setScalar(scale);
    // wind ribbons spin around the blade
    this.ribbons = new THREE.Group(); this.mesh.add(this.ribbons);
    const ra = new THREE.Mesh(S.geo.ribbonA, S.mats.ribbon), rb = new THREE.Mesh(S.geo.ribbonB, S.mats.ribbon);
    ra.userData.noShadow = rb.userData.noShadow = true; this.ribbons.add(ra, rb);
    // particles (one draw call, positions updated in place — no per-frame allocation)
    this.n = particles;
    const pos = new Float32Array(particles * 3);
    this.seed = Float32Array.from({ length: particles * 3 }, () => Math.random());
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(.1, 1.1, 0), 1);
    this.points = new THREE.Points(g, S.mats.spark); this.points.frustumCulled = false;
    this.mesh.add(this.points);
    this.t = Math.random() * 10; this.intensity = 1;
  }
  /** Bright pulse during attacks/skills. */
  flare(k = 1) { this.intensity = 1 + k; }
  update(dt, ctx) {
    this.t += dt;
    this.intensity += (1 - this.intensity) * Math.min(1, dt * 4);
    const speedBoost = ctx ? Math.min(1.5, ctx.speedRatio || 0) : 0;
    this.ribbons.rotation.y += dt * (2.2 + speedBoost * 2 + (this.intensity - 1) * 6);
    this.ribbons.scale.setScalar(.95 + Math.sin(this.t * 3) * .05 + (this.intensity - 1) * .25);
    const p = this.points.geometry.attributes.position, s = this.seed;
    for (let i = 0; i < this.n; i++) {
      const life = (this.t * (.35 + s[i * 3] * .4) + s[i * 3 + 1]) % 1;
      const a = s[i * 3 + 2] * 6.283 + this.t * (1.8 + s[i * 3] * 1.5);
      const r = .12 + life * .32 + (this.intensity - 1) * .2;
      p.setXYZ(i, .12 + Math.cos(a) * r, .78 + life * .95, Math.sin(a) * r);
    }
    p.needsUpdate = true;
    this.points.material.opacity = .9;
  }
  dispose() { this.object.removeFromParent(); this.points.geometry.dispose(); }
}

export const WEAPONS = { windGlaive: WindGlaive };
export function createWeapon(type, opts) { const W = WEAPONS[type]; return W ? new W(opts) : null; }
