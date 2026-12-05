// Wind Hero — chibi (~2.6 heads) hooded wind ranger, sculpted procedurally from lathe shells, swept
// hair locks, extruded silhouettes and a painted face decal, on a pivot rig:
//   hips ─ spine ─ chest ─ neck ─ head
//                       ├ shoulderL ─ elbowL ─ handL
//                       ├ shoulderR ─ elbowR ─ handR (weapon socket)
//                       └ capeAnchor (cloth-like cape, simulated per frame)
//        ├ thighL ─ kneeL ─ footL
//        └ thighR ─ kneeR ─ footR
// The model template is built once and cloned per instance (shared geometry & materials).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BaseCharacter } from '../core/BaseCharacter.js';
import { STATES } from '../config/characterConfig.js';
import { lathe, band, strand, crystal, rhombus, canvasTexture, deform, part, mergeStatic, sph, V3 } from '../core/ProceduralParts.js';
import { createWeapon } from '../weapons/WindGlaive.js';

const PI = Math.PI;
const HEAD_R = .29;
const HEAD_C = V3(0, .27, 0); // head centre in head-joint space
const JOINTS = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulderL', 'elbowL', 'handL', 'shoulderR', 'elbowR', 'handR', 'thighL', 'kneeL', 'footL', 'thighR', 'kneeR', 'footR'];

/* ================================================================== materials & textures */
function makeMaterials(C) {
  const std = (name, color, rough = .7, metal = 0, extra = {}) => {
    const m = new THREE.MeshStandardMaterial({ name, color, roughness: rough, metalness: metal, ...extra });
    m.userData.shared = true; return m;
  };
  return {
    skin: std('skin', C.skin, .62),
    hair: std('hair', C.hair, .45, .05),
    hood: std('hood', C.hood, .78, 0, { side: THREE.DoubleSide }),
    hoodInner: std('hoodInner', C.hoodInner, .9, 0, { side: THREE.BackSide }),
    gold: std('gold', C.gold, .32, .85),
    tunic: std('tunic', C.tunic, .7),
    tunicDark: std('tunicDark', C.tunicDark, .75, 0, { side: THREE.DoubleSide }),
    teal: std('teal', C.teal, .3, .1, { emissive: C.teal, emissiveIntensity: 1.4 }),
    tealCloth: std('tealCloth', '#22a08d', .6),
    leather: std('leather', C.leather, .62, .05),
    leatherDark: std('leatherDark', C.leatherDark, .7, .05),
    pants: std('pants', C.pants, .85),
    metal: std('metal', C.metal, .3, .9),
    face: std('face', '#ffffff', .62, 0, { map: faceTexture(C), transparent: true, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }),
    cape: std('cape', '#ffffff', .82, 0, { map: capeTexture(C), side: THREE.DoubleSide }),
  };
}

// Face decal: painted on a sphere patch. Coordinates are drawn in (phi, theta) so features land exactly.
const FACE = { phi: .95, t0: .34 * PI, t1: .80 * PI, W: 512, H: 384 };
function faceTexture(C) {
  return canvasTexture(FACE.W, FACE.H, (c, W, H) => {
    const X = phi => (phi + FACE.phi) / (2 * FACE.phi) * W, Y = th => (th - FACE.t0) / (FACE.t1 - FACE.t0) * H;
    const sx = W / (2 * FACE.phi), sy = H / (FACE.t1 - FACE.t0); // px per radian
    c.clearRect(0, 0, W, H);
    c.lineCap = c.lineJoin = 'round';
    // blush
    for (const s of [-1, 1]) {
      const g = c.createRadialGradient(X(s * .45), Y(.665 * PI), 0, X(s * .45), Y(.665 * PI), 40);
      g.addColorStop(0, 'rgba(255,140,140,.32)'); g.addColorStop(1, 'rgba(255,140,140,0)');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    }
    // eyes (s = -1 viewer-left / character-right, +1 viewer-right)
    for (const s of [-1, 1]) {
      const cx = X(s * .35), cy = Y(.575 * PI), rx = .2 * sx, ry = .215 * sy;
      const inner = -s; // direction towards the nose, in canvas x
      c.save();
      // eye opening: stern, flatter upper lid sloping down towards the nose
      c.beginPath();
      c.moveTo(cx - inner * rx * 1.02, cy - ry * .42);
      c.quadraticCurveTo(cx, cy - ry * .72, cx + inner * rx * .95, cy - ry * .18);
      c.quadraticCurveTo(cx + inner * rx * .9, cy + ry * .75, cx, cy + ry * .8);
      c.quadraticCurveTo(cx - inner * rx * 1.05, cy + ry * .7, cx - inner * rx * 1.02, cy - ry * .42);
      c.closePath();
      c.fillStyle = '#fbfdfd'; c.fill();
      c.clip();
      // iris
      const ig = c.createLinearGradient(0, cy - ry * .7, 0, cy + ry * .8);
      ig.addColorStop(0, '#08403d'); ig.addColorStop(.45, '#14a892'); ig.addColorStop(1, '#7af7e2');
      c.fillStyle = ig; c.beginPath(); c.ellipse(cx + inner * rx * .08, cy + ry * .08, rx * .62, ry * .78, 0, 0, PI * 2); c.fill();
      c.strokeStyle = '#06302d'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#052624'; c.beginPath(); c.ellipse(cx + inner * rx * .08, cy + ry * .1, rx * .26, ry * .36, 0, 0, PI * 2); c.fill();
      // lid shadow
      const sh = c.createLinearGradient(0, cy - ry * .7, 0, cy - ry * .1); sh.addColorStop(0, 'rgba(10,40,45,.55)'); sh.addColorStop(1, 'rgba(10,40,45,0)');
      c.fillStyle = sh; c.fillRect(cx - rx * 1.2, cy - ry, rx * 2.4, ry);
      // highlights
      c.fillStyle = '#ffffff';
      c.beginPath(); c.ellipse(cx - inner * rx * .18, cy - ry * .12, rx * .17, ry * .14, 0, 0, PI * 2); c.fill();
      c.beginPath(); c.arc(cx + inner * rx * .28, cy + ry * .42, rx * .08, 0, PI * 2); c.fill();
      c.restore();
      // upper lash line (thick) + flick at the outer corner
      c.strokeStyle = '#26202a'; c.lineWidth = 9;
      c.beginPath(); c.moveTo(cx - inner * rx * 1.12, cy - ry * .36);
      c.quadraticCurveTo(cx, cy - ry * .74, cx + inner * rx * .98, cy - ry * .2); c.stroke();
      c.lineWidth = 5; c.beginPath(); c.moveTo(cx - inner * rx * 1.05, cy - ry * .38); c.lineTo(cx - inner * rx * 1.28, cy - ry * .2); c.stroke();
      // lower lash
      c.strokeStyle = 'rgba(70,50,60,.55)'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(cx - inner * rx * .8, cy + ry * .66); c.quadraticCurveTo(cx, cy + ry * .86, cx + inner * rx * .6, cy + ry * .68); c.stroke();
      // brows: silver, angled down towards the nose (determined look)
      c.strokeStyle = '#9aa6b2'; c.lineWidth = 8;
      c.beginPath(); c.moveTo(cx - inner * rx * 1.0, Y(.455 * PI)); c.quadraticCurveTo(cx, Y(.44 * PI), cx + inner * rx * 1.0, Y(.485 * PI)); c.stroke();
    }
    // nose + mouth
    c.fillStyle = 'rgba(200,120,110,.55)'; c.beginPath(); c.ellipse(X(0), Y(.655 * PI), 4, 3, 0, 0, PI * 2); c.fill();
    c.strokeStyle = '#7a3f3f'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(X(-.09), Y(.712 * PI)); c.quadraticCurveTo(X(0), Y(.705 * PI), X(.09), Y(.716 * PI)); c.stroke();
    // teal forehead chevron (below the 3D gem) and cheek wind-marks
    c.strokeStyle = C.teal; c.lineWidth = 6;
    c.beginPath(); c.moveTo(X(-.07), Y(.44 * PI)); c.lineTo(X(0), Y(.478 * PI)); c.lineTo(X(.07), Y(.44 * PI)); c.stroke();
    c.lineWidth = 4; c.globalAlpha = .75;
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(X(.5 + i * .05), Y(.64 * PI) + i * 8); c.lineTo(X(.62 + i * .05), Y(.62 * PI) + i * 8); c.stroke(); }
    c.globalAlpha = 1;
  });
}

function capeTexture(C) {
  return canvasTexture(128, 256, (c, W, H) => {
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#103f4b'); g.addColorStop(1, '#0b2c36');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    // cloth folds
    for (let i = 0; i < 6; i++) { c.fillStyle = `rgba(0,0,0,${.08 + (i % 2) * .05})`; c.fillRect(i * W / 6 + 6, 0, 8, H); }
    c.fillStyle = C.gold;
    c.fillRect(0, 0, 6, H); c.fillRect(W - 6, 0, 6, H);           // side borders
    c.fillRect(0, H - 22, W, 14);                                 // hem band
    c.fillRect(0, H - 36, W, 4);
    c.fillStyle = '#1aa58f';
    for (let x = 6; x < W; x += 20) { c.beginPath(); c.moveTo(x, H - 30); c.lineTo(x + 5, H - 26); c.lineTo(x, H - 22); c.lineTo(x - 5, H - 26); c.fill(); }
  });
}

/* ================================================================== geometry builders */
function headShape(v, k = 1) {
  // chibi head: slightly wide, soft cheeks, tapered chin
  const y = v.y / (HEAD_R * k);
  v.x *= 1.04; v.y *= .97;
  if (y < 0) { const t = -y; v.x *= 1 - .2 * t * t; v.z *= 1 - .08 * t * t; if (v.z > 0) v.y -= .015 * t * t; }
  return v;
}

function buildHead(head, M, C) {
  const hc = HEAD_C;
  // skull + face
  part(head, deform(new THREE.SphereGeometry(HEAD_R, 36, 26), v => headShape(v)), M.skin, hc.toArray());
  const faceGeo = deform(new THREE.SphereGeometry(HEAD_R * 1.006, 40, 30, PI / 2 - FACE.phi, FACE.phi * 2, FACE.t0, FACE.t1 - FACE.t0), v => headShape(v, 1.006));
  part(head, faceGeo, M.face, hc.toArray()).userData.keep = true;
  // ears (small, mostly hidden by hair)
  for (const s of [-1, 1]) part(head, lathe([[.0, -.05], [.035, -.03], [.04, .02], [.0, .05]], 10), M.skin, [s * HEAD_R * 1.0, hc.y - .02, -.01], [0, 0, s * .2], [.6, 1, 1]);

  // ---- hair: cap + swept locks lying on the scalp
  const H = M.hair, out = P => P.clone().sub(hc).normalize();
  part(head, new THREE.SphereGeometry(HEAD_R * 1.05, 32, 14, 0, PI * 2, 0, .42 * PI), H, hc.toArray());
  part(head, new THREE.SphereGeometry(HEAD_R * 1.045, 28, 14, PI / 2 + 1.25, PI * 2 - 2.5, .3 * PI, .45 * PI), H, hc.toArray());
  const lock = (t0, p0, t1, p1, { len = 1, flare = .05, w = .07, th = .028, curl = 0 } = {}) => {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, e = t * t;
      const r = HEAD_R * 1.04 + flare * e + .012 * Math.sin(t * PI);
      pts.push(sph(t0 + (t1 - t0) * t * len, p0 + (p1 - p0) * t + curl * e, r, hc));
    }
    return part(head, strand(pts, { width: w, thickness: th, profile: t => (1 - Math.pow(t, 1.6)) * (.75 + .25 * Math.sin((t + .2) * PI)), segs: 12, radial: 6, up: out }), H);
  };
  // bangs sweeping out from a soft centre part, forehead left clear for the gem
  lock(.06 * PI, -.05, .42 * PI, -.32, { w: .075, flare: .035, curl: -.1 });
  lock(.08 * PI, -.3, .45 * PI, -.62, { w: .08, flare: .04 });
  lock(.1 * PI, -.55, .52 * PI, -.88, { w: .075, flare: .05 });
  lock(.06 * PI, .08, .41 * PI, .3, { w: .075, flare: .035, curl: .1 });
  lock(.08 * PI, .32, .46 * PI, .6, { w: .08, flare: .04 });
  lock(.1 * PI, .55, .53 * PI, .86, { w: .075, flare: .05 });
  lock(.05 * PI, .15, .37 * PI, -.18, { w: .055, flare: .03, th: .022 }); // crossing strand
  // face-framing side locks down to the jaw
  for (const s of [-1, 1]) {
    lock(.25 * PI, s * .95, .74 * PI, s * 1.0, { w: .07, flare: .06 });
    lock(.28 * PI, s * 1.25, .7 * PI, s * 1.38, { w: .075, flare: .09 });
    lock(.3 * PI, s * 1.6, .66 * PI, s * 1.85, { w: .08, flare: .1 });
  }
  // crown tufts poking up under the hood
  lock(.2 * PI, 2.6, -.02 * PI, 2.9, { w: .06, flare: .05 });
  lock(.22 * PI, -2.5, .0 * PI, -2.9, { w: .06, flare: .04 });

  // ---- forehead gem with gold setting
  const gp = sph(.385 * PI, 0, HEAD_R * 1.0, hc), gn = out(gp);
  const setting = part(head, rhombus(.042, .062, .008, .004), M.gold, gp.clone().addScaledVector(gn, .004).toArray());
  setting.lookAt(setting.position.clone().add(gn));
  const gem = part(head, rhombus(.028, .045, .012, .006), M.teal, gp.clone().addScaledVector(gn, .014).toArray());
  gem.lookAt(gem.position.clone().add(gn));

  // ---- hood: open-front shell with a swept-back point, gold-trimmed opening and inner lining
  const hcen = V3(0, .3, -.025), HR = .365, open = 1.12; // half-angle of the face opening
  const tipDir = V3(.2, .75, -1).normalize();
  const hoodShape = v => { const d = v.clone().normalize(), w = Math.max(0, d.dot(tipDir)); v.addScaledVector(tipDir, .2 * Math.pow(w, 4)); v.x *= .96; return v; };
  const hoodGeo = deform(new THREE.SphereGeometry(HR, 40, 22, PI / 2 + open, PI * 2 - open * 2, 0, .64 * PI), hoodShape);
  part(head, hoodGeo, M.hood, hcen.toArray());
  part(head, deform(new THREE.SphereGeometry(HR * .965, 32, 18, PI / 2 + open, PI * 2 - open * 2, 0, .64 * PI), hoodShape), M.hoodInner, hcen.toArray());
  // curling tip
  const tipBase = hcen.clone().addScaledVector(tipDir, HR + .12);
  part(head, strand([tipBase.clone().addScaledVector(tipDir, -.12), tipBase, tipBase.clone().add(V3(.04, .08, -.08)), tipBase.clone().add(V3(.1, .1, -.12))],
    { width: .07, thickness: .05, profile: t => 1 - t * .95, segs: 10, radial: 8 }), M.hood);
  // gold trim along the opening (two meridians meeting near the crown)
  const rim = [];
  for (let i = 0; i <= 10; i++) rim.push(sph(.64 * PI - i * .056 * PI, -open, HR * 1.01, hcen));
  for (let i = 1; i <= 10; i++) rim.push(sph(.08 * PI + i * .056 * PI, open, HR * 1.01, hcen));
  part(head, strand(rim, { width: .026, thickness: .012, profile: () => 1, segs: 48, radial: 6, up: P => P.clone().sub(hcen).normalize() }), M.gold);
  // hem trim
  const hem = [];
  for (let i = 0; i <= 16; i++) hem.push(sph(.635 * PI, open + i / 16 * (2 * PI - 2 * open), HR * 1.01, hcen));
  part(head, strand(hem, { width: .022, thickness: .01, profile: () => 1, segs: 40, radial: 6, up: P => P.clone().sub(hcen).normalize() }), M.gold);
  // gold emblem on the hood (chevron)
  const ep = sph(.2 * PI, .55, HR * 1.02, hcen), en = ep.clone().sub(hcen).normalize();
  const em = new THREE.Shape(); em.moveTo(-.06, .03); em.lineTo(0, -.03); em.lineTo(.06, .03); em.lineTo(.04, .03); em.lineTo(0, -.005); em.lineTo(-.04, .03); em.closePath();
  const emblem = part(head, new THREE.ExtrudeGeometry(em, { depth: .008, bevelEnabled: false }), M.gold, ep.toArray());
  emblem.lookAt(ep.clone().add(en)); emblem.rotateZ(PI);
}

function buildTorso(chest, hips, spine, neck, M, C) {
  // chest (spine-relative): tunic shell + high collar + capelet
  part(chest, lathe([[.001, -.14], [.15, -.14], [.163, -.07], [.177, .03], [.18, .12], [.162, .19], [.125, .24], [.08, .275], [.001, .285]], 28), M.tunic, [0, 0, 0], [0, 0, 0], [1, 1, .8]);
  part(chest, lathe([[.07, .25], [.08, .27], [.078, .33], [.068, .34]], 20), M.tunicDark, [0, 0, 0], [0, 0, 0], [1, 1, .9]);
  part(chest, band(.077, .335, .008, .008, 20, 4), M.gold, [0, 0, 0], [0, 0, 0], [1, 1, .9]);
  // tunic front placket with gold piping
  part(chest, strand([V3(0, .25, .11), V3(0, .12, .148), V3(0, -.02, .145), V3(0, -.13, .123)], { width: .022, thickness: .006, profile: () => 1, segs: 10, radial: 4, up: V3(0, 0, 1) }), M.tealCloth);
  for (const s of [-1, 1]) part(chest, strand([V3(s * .024, .25, .112), V3(s * .025, .12, .15), V3(s * .025, -.02, .147), V3(s * .024, -.13, .125)], { width: .005, thickness: .005, profile: () => 1, segs: 10, radial: 4, up: V3(0, 0, 1) }), M.gold);
  // capelet over the shoulders
  const capelet = [[.075, .32], [.11, .295], [.17, .245], [.225, .17], [.255, .095], [.265, .055]];
  part(chest, lathe(capelet, 32), M.hood, [0, 0, -.005], [0, 0, 0], [1, 1, .86]);
  part(chest, band(.265, .05, .012, .012, 32, 6), M.gold, [0, 0, -.005], [0, 0, 0], [1, 1, .86]);
  // clasp: gold rope + teal gem
  part(chest, new THREE.TorusGeometry(.03, .007, 6, 16), M.gold, [0, .25, .1], [-.3, 0, 0]);
  part(chest, crystal(.022, .03, .03), M.teal, [0, .25, .112], [PI / 2, 0, 0]);
  for (const s of [-1, 1]) part(chest, strand([V3(s * .02, .24, .11), V3(s * .03, .2, .13), V3(s * .028, .15, .14)], { width: .006, thickness: .006, profile: () => 1, segs: 8, radial: 4 }), M.gold);

  // hips: belt, skirt with banded hem, pouch, slung belt
  part(hips, lathe([[.162, .085], [.172, .06], [.19, -.02], [.215, -.11], [.235, -.17], [.238, -.175]], 32), M.tunic);
  part(hips, lathe([[.236, -.15], [.242, -.175], [.244, -.2]], 32), M.tealCloth);
  part(hips, band(.244, -.2, .01, .009, 32, 6), M.gold);
  part(hips, lathe([[.168, .02], [.178, .03], [.178, .085], [.168, .095]], 32), M.leather);
  part(hips, new RoundedBoxGeometry(.06, .05, .02, 2, .006), M.gold, [0, .058, .178]);
  part(hips, new RoundedBoxGeometry(.03, .026, .024, 2, .004), M.leatherDark, [0, .058, .18]);
  const slung = part(hips, new THREE.TorusGeometry(.2, .014, 6, 40), M.leatherDark, [0, -.02, 0], [PI / 2 + .02, 0, .22], [1, .92, 1]);
  slung.scale.set(1.0, .9, 1);
  part(hips, crystal(.016, .02, .02), M.metal, [.07, -.04, .19], [PI / 2, 0, 0]);
  // pouch on the right hip
  const pouch = new THREE.Group(); pouch.position.set(-.19, -.02, .08); pouch.rotation.y = -.9; hips.add(pouch);
  part(pouch, new RoundedBoxGeometry(.1, .1, .065, 3, .02), M.leather);
  part(pouch, new RoundedBoxGeometry(.105, .05, .07, 3, .015), M.leatherDark, [0, .03, .002]);
  part(pouch, new THREE.SphereGeometry(.01, 8, 6), M.gold, [0, .015, .04]);
}

function buildArm(shoulder, elbow, hand, M, open) {
  part(shoulder, new THREE.SphereGeometry(.062, 14, 10), M.tunic, [0, -.01, 0]);
  part(shoulder, lathe([[.06, 0], [.063, -.04], [.058, -.12], [.054, -.165]], 14), M.tunic);
  part(elbow, lathe([[.054, .01], [.057, -.05], [.064, -.1], [.072, -.13]], 14), M.tunic);
  part(elbow, lathe([[.072, -.11], [.075, -.125], [.074, -.142]], 14), M.tealCloth);
  part(elbow, band(.075, -.143, .006, .006, 14, 4), M.gold);
  // glove
  part(hand, lathe([[.045, .03], [.056, .0], [.05, -.035], [.045, -.045]], 12), M.leather);
  if (!open) {
    part(hand, new RoundedBoxGeometry(.07, .075, .06, 3, .022), M.leather, [0, -.075, .005]);
    part(hand, new RoundedBoxGeometry(.074, .04, .066, 3, .018), M.leatherDark, [0, -.1, .018]);
    part(hand, new RoundedBoxGeometry(.024, .05, .026, 2, .011), M.leather, [.036, -.07, .03], [0, 0, -.5]);
  } else {
    part(hand, new RoundedBoxGeometry(.07, .07, .028, 3, .012), M.leather, [0, -.075, 0]);
    for (let i = 0; i < 4; i++) part(hand, new RoundedBoxGeometry(.015, .055, .02, 2, .007), M.leatherDark, [-.026 + i * .017, -.13, .003], [.1, 0, (i - 1.5) * .12]);
    part(hand, new RoundedBoxGeometry(.016, .045, .02, 2, .007), M.leather, [.04, -.07, .01], [0, 0, -.8]);
  }
}

function buildLeg(thigh, knee, foot, M) {
  // puffy pants
  part(thigh, lathe([[.07, .03], [.087, -.03], [.094, -.1], [.085, -.17], [.064, -.215]], 16), M.pants);
  part(knee, lathe([[.062, .02], [.064, -.03]], 14), M.pants);
  // boot shaft with folded cuff and a stud
  part(knee, lathe([[.066, -.02], [.066, -.06], [.061, -.12], [.058, -.19], [.062, -.215]], 16), M.leather);
  part(knee, lathe([[.064, .0], [.081, -.005], [.085, -.035], [.078, -.06], [.064, -.06]], 16), M.leatherDark);
  part(knee, band(.06, -.12, .004, .008, 16, 4), M.leatherDark);
  part(knee, crystal(.016, .022, .022), M.metal, [0, -.035, .086], [PI / 2, 0, 0]);
  // foot: extruded side profile (rounded toe) + sole
  const s = new THREE.Shape();
  s.moveTo(-.055, -.055); s.lineTo(.09, -.055);
  s.quadraticCurveTo(.145, -.055, .14, -.02); s.quadraticCurveTo(.13, .015, .07, .02);
  s.lineTo(.035, .045); s.lineTo(-.05, .045); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: .07, bevelEnabled: true, bevelThickness: .016, bevelSize: .012, bevelSegments: 3, curveSegments: 8 });
  g.translate(0, 0, -.035); g.rotateY(-PI / 2);
  part(foot, g, M.leather);
  const sole = g.clone(); deform(sole, v => { v.y = Math.min(v.y, -.045); return v; });
  part(foot, sole, M.leatherDark, [0, -.006, 0], [0, 0, 0], [1.04, 1, 1.03]);
}

/* ================================================================== template (built once) */
const templates = new Map();
function buildTemplate(config) {
  const key = JSON.stringify(config.colors);
  if (templates.has(key)) return templates.get(key);
  const C = config.colors, M = makeMaterials(C);
  const root = new THREE.Group(); root.name = 'windHero';
  const J = {};
  const joint = (name, parent, x, y, z) => { const g = new THREE.Group(); g.name = name; g.position.set(x, y, z); parent.add(g); J[name] = g; return g; };
  joint('hips', root, 0, .5, 0);
  joint('spine', J.hips, 0, .06, 0);
  joint('chest', J.spine, 0, .12, 0);
  joint('neck', J.chest, 0, .27, 0);
  joint('head', J.neck, 0, .03, 0);
  for (const [s, k] of [[1, 'L'], [-1, 'R']]) {
    joint('shoulder' + k, J.chest, s * .19, .17, -.01);
    joint('elbow' + k, J['shoulder' + k], 0, -.165, 0);
    joint('hand' + k, J['elbow' + k], 0, -.145, 0);
    joint('thigh' + k, J.hips, s * .095, -.02, 0);
    joint('knee' + k, J['thigh' + k], 0, -.215, 0);
    joint('foot' + k, J['knee' + k], 0, -.215, 0);
  }
  const socket = joint('weaponSocket', J.handR, 0, -.08, 0);
  socket.rotation.set(PI / 2 - .55, 0, .5); // shaft rises beside the body, blade over the right shoulder
  const capeAnchor = joint('capeAnchor', J.chest, 0, .2, -.15);
  // neck
  part(J.neck, lathe([[.055, -.02], [.05, .03], [.052, .07]], 12), M.skin);

  buildHead(J.head, M, C);
  buildTorso(J.chest, J.hips, J.spine, J.neck, M, C);
  buildArm(J.shoulderL, J.elbowL, J.handL, M, true);
  buildArm(J.shoulderR, J.elbowR, J.handR, M, false);
  buildLeg(J.thighL, J.kneeL, J.footL, M);
  buildLeg(J.thighR, J.kneeR, J.footR, M);

  const stats = mergeStatic(root);
  root.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  const t = { root, M, stats };
  templates.set(key, t);
  return t;
}

/* ================================================================== cape (per instance, CPU-deformed) */
class Cape {
  constructor(anchor, material) {
    this.cols = 8; this.rows = 11; this.len = .74; this.top = .34; this.bottom = .64;
    const geo = new THREE.PlaneGeometry(1, 1, this.cols, this.rows);
    this.mesh = new THREE.Mesh(geo, material); this.mesh.name = 'cape';
    this.mesh.frustumCulled = false; anchor.add(this.mesh);
    this.swing = .05; this.swingV = 0; this.side = 0; this.sideV = 0; this.lastYaw = null; this.t = Math.random() * 10;
    this.update(0, { speed: 0, speedRatio: 0, vy: 0, time: 0 }, null);
  }
  // body clearance (anchor space): keeps the cape outside the torso / skirt
  clearance(y) { return y > -.12 ? .02 : y > -.42 ? .02 + (-.12 - y) / .3 * .12 : .14; }
  update(dt, ctx, controller) {
    this.t += dt;
    const run = Math.min(1, (ctx?.speed || 0) / 7);
    let target = .06 + run * .95 + Math.max(0, -(ctx?.vy || 0)) * .05 + Math.max(0, ctx?.vy || 0) * -.02;
    target = Math.min(1.25, target);
    // spring-damper so the cape lags and overshoots a little
    this.swingV += ((target - this.swing) * 38 - this.swingV * 7.5) * dt;
    this.swing += this.swingV * dt;
    if (controller) {
      if (this.lastYaw == null) this.lastYaw = controller.yaw;
      let dy = controller.yaw - this.lastYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); this.lastYaw = controller.yaw;
      const turn = dt > 0 ? THREE.MathUtils.clamp(dy / dt, -6, 6) : 0;
      this.sideV += ((-turn * .05 - this.side) * 30 - this.sideV * 6) * dt; this.side += this.sideV * dt;
    }
    const p = this.mesh.geometry.attributes.position, C = this.cols + 1, seg = this.len / this.rows;
    const flutter = .02 + run * .05, idle = Math.sin(this.t * 1.6) * .03;
    let y = 0, z = 0;
    for (let r = 0; r <= this.rows; r++) {
      const v = r / this.rows;
      if (r > 0) {
        const ang = (this.swing + idle) * Math.pow(v, 1.15);
        y -= seg * Math.cos(ang); z -= seg * Math.sin(ang);
      }
      const w = this.top + (this.bottom - this.top) * Math.pow(v, .8);
      for (let c = 0; c < C; c++) {
        const u = c / this.cols, x = (u - .5) * w;
        const wave = Math.sin(this.t * (4 + run * 5) - v * 5 + u * 3) * flutter * v;
        const curve = -Math.cos((u - .5) * PI) * .04 * (1 - v * .5); // wraps slightly around the back
        let zz = z + wave + curve;
        zz = Math.min(zz, -this.clearance(y) * (1 - Math.abs(u - .5) * .6));
        p.setXYZ(r * C + c, x + this.side * v * v * .5, y, zz);
      }
    }
    p.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.removeFromParent(); }
}

/* ================================================================== poses */
const s01 = (a, b, t) => THREE.MathUtils.smoothstep(t, a, b);
function armsRest(P, br = 0) {
  P.set('shoulderL', .06, 0, .2 + br * .02); P.set('elbowL', -.25, 0, 0); P.set('handL', 0, 0, .1);
  P.set('shoulderR', -.25, 0, -.3); P.set('elbowR', -.75, 0, 0); P.set('handR', 0, 0, 0);
}
function legsRest(P, k = 0) {
  P.set('thighL', -k * .3, 0, .04); P.set('kneeL', k * .6); P.set('footL', -k * .3);
  P.set('thighR', -k * .3, 0, -.04); P.set('kneeR', k * .6); P.set('footR', -k * .3);
}
function locomotion(P, ctx, A, lean, bob, armA) {
  const ph = ctx.phase, s = Math.sin(ph), c = Math.cos(ph);
  P.hips(0, -.015 - bob * .5 + Math.abs(c) * bob, 0);
  P.set('hips', 0, s * .12, 0);
  P.set('spine', lean, -s * .1, 0); P.set('chest', lean * .3, -s * .08, 0);
  P.set('head', -lean * .9, s * .06, 0);
  for (const [k, sg] of [['L', 1], ['R', -1]]) {
    const sw = Math.sin(ph) * sg, lift = Math.max(0, Math.sin(ph * 1 + (sg > 0 ? PI / 2 : -PI / 2)));
    P.set('thigh' + k, -sw * A - lift * A * .25, 0, sg * .03);
    P.set('knee' + k, .12 + lift * A * 1.3);
    P.set('foot' + k, Math.min(.3, sw * A * .6) - lift * .2);
  }
  P.set('shoulderL', s * armA, 0, .22); P.set('elbowL', -.35 - armA * .3, 0, 0);
  P.set('shoulderR', -.3 - s * armA * .35, 0, -.32); P.set('elbowR', -.75 - armA * .2, 0, 0); P.set('handR', 0, 0, 0);
}

const CLIPS = {
  [STATES.IDLE]: { fn(P, t) {
    const br = Math.sin(t * 2.1);
    P.hips(0, -.006 + br * .005, 0);
    P.set('spine', .03 + br * .012); P.set('chest', -br * .015);
    P.set('head', -.04 + Math.sin(t * .7) * .02, Math.sin(t * .45) * .12, 0);
    armsRest(P, br); legsRest(P, .03);
  } },
  [STATES.WALK]: { fn(P, t, ctx) { locomotion(P, ctx, .55, .07, .03, .55); } },
  [STATES.RUN]: { fn(P, t, ctx) { locomotion(P, ctx, .95, .26, .055, 1.0); P.add('elbowL', -.4); } },
  [STATES.JUMP]: { fn(P, t) {
    const k = s01(0, .18, t);
    P.hips(0, .02, 0); P.set('spine', .1 * k);
    P.set('thighL', -.85 * k, 0, .05); P.set('kneeL', 1.25 * k); P.set('footL', -.2);
    P.set('thighR', -.25 * k, 0, -.05); P.set('kneeR', .75 * k); P.set('footR', .2);
    P.set('shoulderL', -.5 * k, 0, .55 * k + .2); P.set('elbowL', -.5);
    P.set('shoulderR', -.7, 0, -.4); P.set('elbowR', -.7, 0, 0);
    P.set('head', -.1 * k);
  } },
  [STATES.FALL]: { fn(P, t) {
    const f = Math.sin(t * 9) * .05;
    P.set('spine', -.04);
    P.set('thighL', -.35, 0, .08); P.set('kneeL', .45 + f); P.set('footL', .1);
    P.set('thighR', .1, 0, -.08); P.set('kneeR', .35 - f); P.set('footR', .2);
    P.set('shoulderL', -.2, 0, .95 + f); P.set('elbowL', -.3);
    P.set('shoulderR', -.4, 0, -.6); P.set('elbowR', -.7, 0, 0);
  } },
  [STATES.ATTACK]: { duration: .5, fn(P, t) {
    const wind = s01(0, .14, t), strike = s01(.14, .3, t), rec = s01(.32, .5, t);
    const tw = .55 * wind - 1.15 * strike + .6 * rec;
    P.set('hips', 0, tw * .4, 0); P.set('spine', .06 + .2 * strike - .2 * rec, tw * .5, 0); P.set('chest', 0, tw * .4, 0);
    P.set('shoulderR', -.25 - 2.2 * wind + 2.7 * strike - .25 * rec, 0, -.3 - .6 * wind + .4 * strike);
    P.set('elbowR', -.75 + .5 * wind - .2 * strike, 0, 0); P.set('handR', .3 * strike, 0, 0);
    P.set('shoulderL', -.3 * strike, 0, .3 + .5 * strike); P.set('elbowL', -.5);
    const lunge = strike * (1 - rec);
    P.set('thighL', -.55 * lunge, 0, .08); P.set('kneeL', .1 + .55 * lunge); P.set('footL', .2 * lunge);
    P.set('thighR', .4 * lunge, 0, -.08); P.set('kneeR', .1 + .3 * lunge); P.set('footR', -.2 * lunge);
    P.hips(0, -.04 * lunge, .03 * lunge); P.set('head', -.05);
  } },
  [STATES.SKILL]: { duration: .8, fn(P, t) {
    const k = s01(0, .7, t), up = Math.sin(Math.min(1, t / .8) * PI);
    P.set('hips', 0, k * PI * 2, 0); P.hips(0, up * .06, 0);
    P.set('shoulderR', -.2, 0, -1.45); P.set('elbowR', -.2, 0, 0); P.set('handR', 0, 0, 0);
    P.set('shoulderL', 0, 0, 1.2); P.set('elbowL', -.2);
    legsRest(P, .25);
  } },
  [STATES.HIT]: { duration: .35, fn(P, t) {
    const k = 1 - s01(.08, .35, t);
    P.set('spine', -.3 * k); P.set('head', -.25 * k); P.hips(0, -.02 * k, -.04 * k);
    armsRest(P); P.add('shoulderL', 0, 0, .5 * k); P.add('shoulderR', 0, 0, -.3 * k); legsRest(P, .1);
  } },
  [STATES.DEATH]: { duration: 1.1, fn(P, t) {
    const k = s01(0, .7, t);
    P.set('hips', -1.45 * k, 0, .1 * k); P.hips(0, -.36 * k, -.12 * k);
    P.set('spine', -.1 * k); P.set('head', -.3 * k, .3 * k, 0);
    P.set('shoulderL', -.4 * k, 0, 1.1 * k); P.set('shoulderR', -.6 * k, 0, -1.0 * k); P.set('elbowR', -.4);
    P.set('thighL', -.4 * k, 0, .1); P.set('kneeL', .7 * k); P.set('thighR', -.1 * k, 0, -.1); P.set('kneeR', .3 * k);
  } },
};

// landing squash + hit flinch layered on top of whichever state is playing
function additive(P, ctx) {
  const l = ctx.land;
  if (l > 0) {
    P.p[1] -= .09 * l;
    for (const k of ['L', 'R']) { P.add('thigh' + k, -.35 * l); P.add('knee' + k, .7 * l); P.add('foot' + k, -.35 * l); }
    P.add('spine', .18 * l);
  }
  if (ctx.hit > 0) { P.add('spine', -.22 * ctx.hit); P.add('head', -.15 * ctx.hit); }
}

/* ================================================================== the hero */
export class WindHero extends BaseCharacter {
  buildProcedural() {
    const T = buildTemplate(this.config);
    const object = T.root.clone(true);
    const joints = {}; for (const n of JOINTS) joints[n] = object.getObjectByName(n);
    const cape = new Cape(object.getObjectByName('capeAnchor'), T.M.cape);
    this.cape = cape;
    return {
      object,
      rig: { joints, hips: joints.hips },
      clips: CLIPS,
      additive,
      sockets: { handR: object.getObjectByName('weaponSocket') },
      update: (dt, ctx, controller) => cape.update(dt, ctx, controller),
      dispose: () => cape.dispose(),
    };
  }
  createWeapon() { return createWeapon(this.config.weapon.type, { particles: this.config.weapon.particles }); }
  play(state) {
    const ok = super.play(state);
    if (ok && (state === STATES.ATTACK || state === STATES.SKILL)) this.weapon?.flare?.(state === STATES.SKILL ? 1.5 : .8);
    return ok;
  }
}

export const HERO_BUILDERS = { windHero: WindHero };
