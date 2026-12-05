// 森息法杖 — Sylva's staff: twisted living wood wrapped in vines, a curling crook cradling a glowing
// leaf-green crystal, leaves and white blossoms, with drifting fireflies. Held in the right fist.
// Local frame: shaft along +Y, grip at the origin.
import * as THREE from 'three';
import { crystal, part, strand, mergeStatic, V3 } from '../core/ProceduralParts.js';
import { sparkMaterial, SparkCloud, mountAt, stdMat } from './common.js';

let tpl;
function template() {
  if (tpl) return tpl;
  const wood = stdMat('vs_wood', { color: '#7a5230', roughness: .85 });
  const woodDark = stdMat('vs_woodDark', { color: '#553620', roughness: .9 });
  const vine = stdMat('vs_vine', { color: '#5fae3c', roughness: .6 });
  const leafM = stdMat('vs_leaf', { color: '#7ccf4e', roughness: .55, side: THREE.DoubleSide });
  const petal = stdMat('vs_petal', { color: '#fbfbf2', roughness: .6 });
  const gem = stdMat('vs_gem', { color: '#b6ff8a', emissive: '#5cff3a', emissiveIntensity: 1.7, roughness: .1, transparent: true, opacity: .9 });
  const t = new THREE.Group(); t.name = 'vineStaff';
  const shaft = []; for (let i = 0; i <= 10; i++) { const y = -.62 + i * .14; shaft.push(V3(Math.sin(i * 1.3) * .012, y, Math.cos(i * 1.1) * .01)); }
  part(t, strand(shaft, { width: .024, thickness: .024, profile: x => 1 - x * .2, segs: 30, radial: 8, up: V3(0, 0, 1) }), wood);
  for (const ph of [0, Math.PI]) { // twisting roots
    const pts = []; for (let i = 0; i <= 24; i++) { const y = -.5 + i * .052, a = i * .55 + ph; pts.push(V3(Math.cos(a) * .026, y, Math.sin(a) * .026)); }
    part(t, strand(pts, { width: .011, thickness: .011, profile: () => 1, segs: 60, radial: 5, up: V3(0, 1, 0) }), woodDark);
  }
  // crook: spirals around the crystal
  const crook = []; for (let i = 0; i <= 16; i++) { const a = -Math.PI / 2 + i / 16 * Math.PI * 1.75, r = .14 - i * .004; crook.push(V3(.01 + Math.cos(a) * r, .86 + Math.sin(a) * r + .0, 0)); }
  crook.unshift(V3(0, .72, 0));
  part(t, strand(crook, { width: .022, thickness: .02, profile: x => 1 - x * .6, segs: 40, radial: 8, up: V3(0, 0, 1) }), wood);
  const vinePts = []; for (let i = 0; i <= 30; i++) { const y = -.1 + i * .032, a = i * .7; vinePts.push(V3(Math.cos(a) * .032, y, Math.sin(a) * .032)); }
  part(t, strand(vinePts, { width: .006, thickness: .006, profile: () => 1, segs: 70, radial: 4, up: V3(0, 1, 0) }), vine);
  part(t, crystal(.05, .1, .07, 6), gem, [.01, .86, 0]).userData.keep = true;
  const leaf = new THREE.SphereGeometry(.04, 8, 6); leaf.scale(1, .4, .12);
  for (const [x, y, z, ry, rz] of [[.12, .76, .03, .3, .5], [-.11, .82, .02, -.2, -.6], [.06, 1.0, -.03, 1.2, .9], [-.05, .64, .04, .4, -.3], [.04, .55, -.04, 2, .4]]) part(t, leaf, leafM, [x, y, z], [0, ry, rz]);
  const pet = new THREE.SphereGeometry(.022, 8, 6); pet.scale(1, .5, .3);
  for (const [cx, cy] of [[-.13, .9], [.15, .66]]) {
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; part(t, pet, petal, [cx + Math.cos(a) * .02, cy + Math.sin(a) * .02, .03], [0, 0, a]); }
    part(t, new THREE.SphereGeometry(.01, 6, 4), stdMat('vs_pollen', { color: '#f6d36a', roughness: .5 }), [cx, cy, .04]);
  }
  mergeStatic(t);
  t.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  tpl = t; return tpl;
}

export class VineStaff {
  constructor({ particles = 20 } = {}) {
    this.object = new THREE.Group(); this.object.name = 'weapon:vineStaff';
    this.mesh = template().clone(true); this.mesh.scale.setScalar(.9); this.object.add(this.mesh);
    this.sparks = new SparkCloud(sparkMaterial('#c6ff8a', 5, 1.6), particles, (i, t, s, out) => {
      const a = s[0] * 6.28 + t * (.4 + s[1] * .6), r = .12 + s[2] * .25 + (this.intensity - 1) * .15;
      out.set(Math.cos(a) * r, .7 + Math.sin(t * (.7 + s[1]) + s[2] * 6) * .25 + s[0] * .3, Math.sin(a) * r);
    });
    this.mesh.add(this.sparks.points);
    this.t = Math.random() * 10; this.intensity = 1;
  }
  flare(k = 1) { this.intensity = 1 + k; }
  update(dt) { this.t += dt; this.intensity += (1 - this.intensity) * Math.min(1, dt * 3); this.sparks.update(this.t); }
  mount(sk) { mountAt(this.object, sk.handR, [0, -.08, 0], [Math.PI / 2 - .4, 0, .35]); }
  dispose() { this.sparks.dispose(); this.object.removeFromParent(); }
}
