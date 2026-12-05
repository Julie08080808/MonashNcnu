// 雷鳴長弓 — Volt's longbow: dark recurve limbs with gold tips, violet crystal spurs, a glowing
// lightning string and crackling sparks. Held in the left fist. Local frame: limbs along Y, belly toward +Z.
import * as THREE from 'three';
import { crystal, part, strand, band, mergeStatic, V3 } from '../core/ProceduralParts.js';
import { sparkMaterial, SparkCloud, mountAt, stdMat, basicMat } from './common.js';

let tpl;
function template() {
  if (tpl) return tpl;
  const limb = stdMat('tb_limb', { color: '#2a2535', metalness: .6, roughness: .35 });
  const gold = stdMat('tb_gold', { color: '#d9b56a', metalness: .85, roughness: .3 });
  const gem = stdMat('tb_gem', { color: '#c48bff', emissive: '#a855f7', emissiveIntensity: 1.6, roughness: .15 });
  const str = basicMat('tb_string', { color: new THREE.Color('#d9b3ff').multiplyScalar(1.8) });
  const t = new THREE.Group(); t.name = 'thunderBow';
  const half = s => [V3(0, 0, .09), V3(0, s * .18, .13), V3(0, s * .36, .11), V3(0, s * .5, .04), V3(0, s * .56, -.03), V3(0, s * .6, -.01)];
  for (const s of [1, -1]) {
    part(t, strand(half(s), { width: .026, thickness: .018, profile: x => 1 - x * .55, segs: 18, radial: 6, up: V3(1, 0, 0) }), limb);
    part(t, crystal(.022, .1, .03, 4), gold, [0, s * .6, -.01], [s > 0 ? -.5 : Math.PI + .5, 0, 0]);
    for (const y of [.26, .42]) part(t, crystal(.03, .09, .02, 4), gem, [0, s * y, .14 - (y - .26) * .3], [s > 0 ? .9 : Math.PI - .9, 0, 0]);
  }
  part(t, band(.028, 0, .01, .055, 12, 4), gold, [0, 0, .09]);
  part(t, crystal(.035, .045, .045, 4), gem, [0, 0, .125], [Math.PI / 2, 0, 0]);
  part(t, strand([V3(0, .585, -.02), V3(0, 0, -.025), V3(0, -.585, -.02)], { width: .005, thickness: .005, profile: () => 1, segs: 4, radial: 4 }), str).userData.keep = true;
  mergeStatic(t);
  t.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  tpl = t; return tpl;
}

const _q = new THREE.Quaternion(), _qt = new THREE.Quaternion(), _e = new THREE.Euler();
export class ThunderBow {
  constructor({ particles = 22 } = {}) {
    this.object = new THREE.Group(); this.object.name = 'weapon:thunderBow';
    this.mesh = template().clone(true); this.mesh.scale.setScalar(1.15); this.object.add(this.mesh);
    this.sparks = new SparkCloud(sparkMaterial('#c896ff', 5, 1.8), particles, (i, t, s, out) => {
      const side = i % 2 ? 1 : -1, ph = Math.floor(t * 12 + s[0] * 7); // crackle: jump positions in steps
      const r = Math.sin(ph * 12.9898 + i * 78.233) * 43758.5453 % 1;
      out.set((r - .5) * .12, side * (.1 + Math.abs(r) * .45), .08 + (s[1] - .5) * .12);
    });
    this.mesh.add(this.sparks.points);
    this.t = Math.random() * 10; this.intensity = 1;
  }
  flare(k = 1) { this.intensity = 1 + k; }
  update(dt, ctx, character) {
    this.t += dt; this.intensity += (1 - this.intensity) * Math.min(1, dt * 3);
    this.sparks.update(this.t);
    this.sparks.points.material.opacity = .65 + .35 * Math.abs(Math.sin(this.t * 23));
    // a longbow is held upright whatever the arm does: world rotation = model yaw · small cant
    const parent = this.object.parent, model = character?.model;
    if (parent && model) {
      model.getWorldQuaternion(_q);
      _q.multiply(_qt.setFromEuler(_e.set(.08, .35, .12)));
      parent.getWorldQuaternion(_qt).invert();
      this.object.quaternion.copy(_qt.multiply(_q));
    }
  }
  mount(sk) { mountAt(this.object, sk.handL || sk.handR, [0, -.07, -.06]); }
  dispose() { this.sparks.dispose(); this.object.removeFromParent(); }
}
