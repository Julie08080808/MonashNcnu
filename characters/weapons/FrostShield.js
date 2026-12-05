// 寒晶巨盾 — Glacia's great shield: silver rim with gold corner guards, deep-blue face with a glowing
// snowflake, and a cluster of ice crystals breaking out of the edge. Strapped to the left forearm.
// Local frame: face toward +Z, up = +Y.
import * as THREE from 'three';
import { crystal, part, canvasTexture, mergeStatic } from '../core/ProceduralParts.js';
import { sparkMaterial, SparkCloud, mountAt, stdMat, markShared } from './common.js';

let tpl;
function outline(k = 1) {
  const s = new THREE.Shape();
  const P = [[0, .4], [.27, .31], [.29, -.04], [0, -.42], [-.29, -.04], [-.27, .31]];
  s.moveTo(P[0][0] * k, P[0][1] * k); for (const [x, y] of P.slice(1)) s.lineTo(x * k, y * k); s.closePath();
  return s;
}
function template() {
  if (tpl) return tpl;
  const silver = stdMat('fs_silver', { color: '#c9d4e0', metalness: .85, roughness: .3 });
  const gold = stdMat('fs_gold', { color: '#d6b25a', metalness: .85, roughness: .32 });
  const ice = stdMat('fs_ice', { color: '#a8e4ff', emissive: '#3fb6ff', emissiveIntensity: .9, roughness: .08, metalness: .1, transparent: true, opacity: .82 });
  const faceTex = markShared(canvasTexture(256, 256, (c, W) => {
    const g = c.createRadialGradient(W / 2, W / 2, 10, W / 2, W / 2, W * .7); g.addColorStop(0, '#2f7fd6'); g.addColorStop(1, '#123b7a');
    c.fillStyle = g; c.fillRect(0, 0, W, W);
    c.translate(W / 2, W / 2); c.strokeStyle = '#e9f8ff'; c.lineCap = 'round'; c.lineWidth = 9; c.shadowColor = '#7fd8ff'; c.shadowBlur = 18;
    for (let i = 0; i < 6; i++) { c.rotate(Math.PI / 3); c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -78); c.moveTo(0, -44); c.lineTo(-18, -62); c.moveTo(0, -44); c.lineTo(18, -62); c.moveTo(0, -20); c.lineTo(-12, -30); c.moveTo(0, -20); c.lineTo(12, -30); c.stroke(); }
  }));
  const face = stdMat('fs_face', { map: faceTex, emissive: '#ffffff', emissiveMap: faceTex, emissiveIntensity: .45, roughness: .35, metalness: .3 });
  const t = new THREE.Group(); t.name = 'frostShield';
  const rim = new THREE.ExtrudeGeometry(outline(), { depth: .05, bevelEnabled: true, bevelThickness: .012, bevelSize: .014, bevelSegments: 2 });
  rim.translate(0, 0, -.04); part(t, rim, silver);
  const fg = new THREE.ShapeGeometry(outline(.8), 1);
  const uv = fg.attributes.uv, p = fg.attributes.position;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + .25) / .5, (p.getY(i) + .34) / .68);
  part(t, fg, face, [0, .0, .024]);
  const inner = new THREE.ExtrudeGeometry(outline(.84), { depth: .008, bevelEnabled: false }); inner.translate(0, 0, .014);
  part(t, inner, gold);
  // gold corner guards
  for (const s of [-1, 1]) {
    const g = new THREE.Shape(); g.moveTo(0, 0); g.lineTo(s * .13, -.05); g.lineTo(s * .13, -.2); g.lineTo(s * .08, -.18); g.lineTo(s * .08, -.08); g.lineTo(0, -.045); g.closePath();
    const geo = new THREE.ExtrudeGeometry(g, { depth: .03, bevelEnabled: true, bevelThickness: .006, bevelSize: .006, bevelSegments: 1 });
    part(t, geo, gold, [s * .15, .36, .02]);
  }
  // handle on the back
  part(t, new THREE.TorusGeometry(.06, .012, 6, 14, Math.PI), silver, [0, 0, -.05], [0, Math.PI / 2, Math.PI / 2]);
  // ice crystals bursting from the right edge
  for (const [x, y, h, rz] of [[.3, .2, .3, -.35], [.34, .05, .22, -.9], [.26, .36, .2, .1], [.2, -.3, .18, -1.9], [.32, -.12, .16, -1.3]]) part(t, crystal(.045, h * .65, h * .35, 5), ice, [x, y, .0], [0, 0, rz]);
  mergeStatic(t);
  t.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  tpl = t; return tpl;
}

export class FrostShield {
  constructor({ particles = 18 } = {}) {
    this.object = new THREE.Group(); this.object.name = 'weapon:frostShield';
    this.mesh = template().clone(true); this.mesh.scale.setScalar(1.05); this.object.add(this.mesh);
    this.sparks = new SparkCloud(sparkMaterial('#bfefff', 4), particles, (i, t, s, out) => {
      const life = (t * (.25 + s[0] * .3) + s[1]) % 1;
      out.set((s[2] - .5) * .7 + .1, -.35 + life * .9, .08 + s[0] * .1);
    });
    this.mesh.add(this.sparks.points);
    this.t = Math.random() * 10; this.intensity = 1;
  }
  flare(k = 1) { this.intensity = 1 + k; }
  update(dt) {
    this.t += dt; this.intensity += (1 - this.intensity) * Math.min(1, dt * 3);
    this.sparks.update(this.t);
    this.mesh.scale.setScalar(1.05 * (1 + (this.intensity - 1) * .06));
  }
  /** Strapped to the left forearm, face pointing out of the back of the hand. */
  mount(sk) { mountAt(this.object, sk.handL || sk.handR, [.06, -.06, .02], [Math.PI / 2, 0, -.1]); }
  dispose() { this.sparks.dispose(); this.object.removeFromParent(); }
}
