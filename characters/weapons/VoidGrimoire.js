// 虛印魔書 — Noctis's grimoire: an open black tome with silver diamond seals and glowing rune pages,
// floating above the left palm, orbited by small void cubes. The book keeps itself level (pages up,
// facing the character's front) regardless of the arm pose.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { part, rhombus, canvasTexture, mergeStatic } from '../core/ProceduralParts.js';
import { sparkMaterial, SparkCloud, mountAt, stdMat, basicMat, markShared } from './common.js';

let tpl;
function template() {
  if (tpl) return tpl;
  const cover = stdMat('vg_cover', { color: '#17151c', roughness: .55, metalness: .3 });
  const silver = stdMat('vg_silver', { color: '#dcdbe6', metalness: .85, roughness: .28 });
  const pageTex = markShared(canvasTexture(128, 160, (c, W, H) => {
    c.fillStyle = '#f3f0fa'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#7d5cff'; c.lineWidth = 3; c.shadowColor = '#a98bff'; c.shadowBlur = 8;
    c.beginPath(); c.arc(W / 2, H / 2, 34, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(W / 2, H / 2 - 30); c.lineTo(W / 2 + 22, H / 2); c.lineTo(W / 2, H / 2 + 30); c.lineTo(W / 2 - 22, H / 2); c.closePath(); c.stroke();
    for (let y = 14; y < H - 10; y += 12) if (y < H / 2 - 40 || y > H / 2 + 40) { c.beginPath(); c.moveTo(14, y); c.lineTo(W - 14 - (y * 7 % 30), y); c.stroke(); }
  }));
  const pages = stdMat('vg_pages', { color: '#ffffff', map: pageTex, emissive: '#ffffff', emissiveMap: pageTex, emissiveIntensity: .55, roughness: .8 });
  const t = new THREE.Group(); t.name = 'voidGrimoire';
  for (const s of [-1, 1]) { // two halves opened in a shallow V
    const h = new THREE.Group(); h.rotation.z = s * -.18; t.add(h);
    part(h, new RoundedBoxGeometry(.19, .018, .25, 2, .006), cover, [s * .1, 0, 0]);
    part(h, new RoundedBoxGeometry(.175, .026, .23, 2, .004), stdMat('vg_paper', { color: '#ecebf2', roughness: .9 }), [s * .095, .018, 0]);
    const pg = new THREE.PlaneGeometry(.17, .22); pg.rotateX(-Math.PI / 2);
    part(h, pg, pages, [s * .095, .032, 0]);
    const seal = part(h, rhombus(.035, .05, .006, .002), silver, [s * .1, -.013, 0], [Math.PI / 2, 0, 0]);
    seal.scale.set(1, 1, 1);
    for (const z of [-.11, .11]) part(h, new RoundedBoxGeometry(.04, .022, .02, 1, .004), silver, [s * .18, 0, z]);
  }
  part(t, new RoundedBoxGeometry(.03, .03, .25, 2, .01), cover, [0, -.004, 0]);
  mergeStatic(t);
  t.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  tpl = t; return tpl;
}

const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _e = new THREE.Euler();
export class VoidGrimoire {
  constructor({ particles = 22 } = {}) {
    this.object = new THREE.Group(); this.object.name = 'weapon:voidGrimoire';
    this.book = template().clone(true); this.book.scale.setScalar(1.25); this.object.add(this.book);
    const cubeMat = stdMat('vg_cube', { color: '#e8e4ff', emissive: '#8a6cff', emissiveIntensity: .8, roughness: .2, transparent: true, opacity: .7 });
    this.cubes = [0, 1, 2].map(i => { const m = new THREE.Mesh(new RoundedBoxGeometry(.06, .06, .06, 1, .008), cubeMat); m.geometry.userData.shared = false; this.object.add(m); return m; });
    this.cubeGeo = this.cubes.map(c => c.geometry);
    this.sparks = new SparkCloud(sparkMaterial('#b9a6ff', 5, 1.6), particles, (i, t, s, out) => {
      const a = s[0] * 6.28 + t * (1 + s[1]), life = (t * .5 + s[2]) % 1, r = .1 + life * .18;
      out.set(Math.cos(a) * r, .04 + life * .3, Math.sin(a) * r);
    });
    this.object.add(this.sparks.points);
    this.t = Math.random() * 10; this.intensity = 1;
    this.matGlow = basicMat('vg_glow', { color: '#ffffff' });
  }
  flare(k = 1) { this.intensity = 1 + k; }
  update(dt, ctx, character) {
    this.t += dt; this.intensity += (1 - this.intensity) * Math.min(1, dt * 3);
    const t = this.t;
    this.book.position.set(0, .05 + Math.sin(t * 2.2) * .02, 0);
    this.cubes.forEach((c, i) => {
      const a = t * (1.2 + i * .25) + i * 2.1, r = .26 + (this.intensity - 1) * .15;
      c.position.set(Math.cos(a) * r, .12 + Math.sin(t * 1.7 + i) * .06, Math.sin(a) * r);
      c.rotation.set(t * .8 + i, t * 1.1, 0);
    });
    this.sparks.update(t);
    // keep the book level and facing the character's front: world rotation = model yaw · tilt
    const parent = this.object.parent, model = character?.model;
    if (parent && model) {
      model.getWorldQuaternion(_q);
      _q.multiply(_qp.setFromEuler(_e.set(-.55, 0, 0)));
      parent.getWorldQuaternion(_qp).invert();
      this.object.quaternion.copy(_qp.multiply(_q));
    }
  }
  mount(sk) { mountAt(this.object, sk.handL || sk.handR, [0, -.14, .06]); }
  dispose() { this.sparks.dispose(); for (const g of this.cubeGeo) g.dispose(); this.object.removeFromParent(); }
}
