// 熾焰拳套 — Pyra's oversized stone-plated gauntlets with molten cores glowing between the plates and
// embers rising off them. One instance mounts a gauntlet on each hand.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { part, lathe, band, mergeStatic } from '../core/ProceduralParts.js';
import { sparkMaterial, SparkCloud, mountAt, stdMat } from './common.js';

let tpl;
function template() {
  if (tpl) return tpl;
  const plate = stdMat('fg_plate', { color: '#3b302e', metalness: .3, roughness: .7 });
  const core = stdMat('fg_core', { color: '#ffb040', emissive: '#ff6a1a', emissiveIntensity: 2.2, roughness: .4 });
  const gold = stdMat('fg_gold', { color: '#c9965a', metalness: .8, roughness: .35 });
  const t = new THREE.Group(); t.name = 'flameGauntlet';
  part(t, new RoundedBoxGeometry(.15, .15, .15, 3, .04), core, [0, -.07, .01]);                 // molten core
  part(t, new RoundedBoxGeometry(.17, .11, .1, 3, .03), plate, [0, -.04, -.035]);              // back of hand
  for (let i = 0; i < 4; i++) part(t, new RoundedBoxGeometry(.04, .075, .055, 2, .014), plate, [-.06 + i * .04, -.115, .045], [.25, 0, 0]); // knuckles
  for (let i = 0; i < 4; i++) part(t, new RoundedBoxGeometry(.038, .05, .07, 2, .014), plate, [-.06 + i * .04, -.07, .085]); // fingers
  part(t, new RoundedBoxGeometry(.05, .07, .06, 2, .016), plate, [.09, -.06, .05], [0, 0, -.35]);   // thumb
  part(t, lathe([[.07, .05], [.085, .02], [.09, -.02]], 14), plate);                              // cuff
  part(t, band(.088, .0, .008, .012, 14, 4), gold);
  mergeStatic(t);
  t.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  tpl = t; return tpl;
}

export class FlameGauntlets {
  constructor({ particles = 26 } = {}) {
    this.object = new THREE.Group(); this.object.name = 'weapon:flameGauntlets';
    this.left = template().clone(true); this.right = template().clone(true);
    this.left.scale.set(-1.15, 1.15, 1.15); this.right.scale.setScalar(1.15);
    this.object.add(this.left, this.right);
    const mat = sparkMaterial('#ffa040', 6, 1.8);
    const ember = (i, t, s, out) => { const life = (t * (.6 + s[0] * .5) + s[1]) % 1; out.set((s[2] - .5) * .14 + Math.sin(t * 5 + i) * .02, -.05 + life * .32, (s[0] - .5) * .12); };
    this.sparks = [new SparkCloud(mat, particles >> 1, ember), new SparkCloud(mat, particles >> 1, ember)];
    this.left.add(this.sparks[0].points); this.right.add(this.sparks[1].points);
    this.t = Math.random() * 10; this.intensity = 1;
  }
  flare(k = 1) { this.intensity = 1 + k; }
  update(dt) {
    this.t += dt; this.intensity += (1 - this.intensity) * Math.min(1, dt * 3);
    for (const s of this.sparks) s.update(this.t * (1 + (this.intensity - 1) * .8));
  }
  mount(sk) {
    mountAt(this.left, sk.handL || sk.handR, [0, -.02, .01]);
    mountAt(this.right, sk.handR, [0, -.02, .01]);
  }
  unmount() { this.left.removeFromParent(); this.right.removeFromParent(); }
  dispose() { for (const s of this.sparks) s.dispose(); this.unmount(); }
}
