// ChibiHero — parametric chibi (~2.6 heads) fantasy hero, sculpted procedurally from lathe shells, swept
// hair locks, extruded silhouettes and a painted face decal. One builder covers the whole roster: each
// character's `look` (characterConfig.js) picks hood / hair / collar / skirt / sleeves / boots / cape
// variants and colours, and its weapon `grip` picks the arm poses.
// Rig:
//   hips ─ spine ─ chest ─ neck ─ head
//                       ├ shoulderL ─ elbowL ─ handL
//                       ├ shoulderR ─ elbowR ─ handR
//                       └ capeAnchor (cloth-like cape, CPU-deformed per frame)
//        ├ thighL ─ kneeL ─ footL
//        └ thighR ─ kneeR ─ footR
// A template is built once per character and cloned per instance (shared geometry & materials).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BaseCharacter } from '../core/BaseCharacter.js';
import { STATES } from '../config/characterConfig.js';
import { lathe, band, strand, crystal, rhombus, canvasTexture, deform, part, mergeStatic, sph, V3 } from '../core/ProceduralParts.js';
import { createWeapon } from '../weapons/index.js';

const PI = Math.PI;
const HEAD_R = .29;
const HEAD_C = V3(0, .27, 0); // head centre in head-joint space
const JOINTS = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulderL', 'elbowL', 'handL', 'shoulderR', 'elbowR', 'handR', 'thighL', 'kneeL', 'footL', 'thighR', 'kneeR', 'footR'];

/* ================================================================== materials & textures */
function makeMaterials(C, L) {
  const std = (name, color, rough = .7, metal = 0, extra = {}) => {
    const m = new THREE.MeshStandardMaterial({ name, color, roughness: rough, metalness: metal, ...extra });
    m.userData.shared = true; return m;
  };
  return {
    skin: std('skin', C.skin, .62),
    hair: std('hair', C.hair, .45, .05),
    streak: std('streak', C.streak || C.hair, .45, .05),
    hood: std('hood', C.hood, .78, 0, { side: THREE.DoubleSide }),
    hoodInner: std('hoodInner', C.hoodInner, .9, 0, { side: THREE.BackSide }),
    gold: std('trim', C.trim, .32, .85),
    tunic: std('tunic', C.tunic, .7),
    tunicDark: std('tunicDark', C.tunicDark, .75, 0, { side: THREE.DoubleSide }),
    teal: std('accent', C.accent, .3, .1, { emissive: C.accent, emissiveIntensity: 1.4 }),
    tealCloth: std('accentCloth', C.accentCloth, .6),
    leather: std('leather', C.leather, .62, .05),
    leatherDark: std('leatherDark', C.leatherDark, .7, .05),
    pants: std('pants', L.pants === 'bare' ? C.skin : C.pants, .85),
    glove: std('glove', C.glove, .62, .05),
    boots: std('boots', C.boots, L.boots === 'armored' ? .38 : .62, L.boots === 'armored' ? .6 : .05),
    bootTrim: std('bootTrim', C.bootTrim, .35, .75),
    metal: std('metal', C.metal, .3, .9),
    fur: std('fur', C.fur || '#f2f4f7', 1, 0),
    scarf: std('scarf', C.scarf || C.accentCloth, .8, 0, { side: THREE.DoubleSide }),
    strap: std('strap', C.strap || C.trim, .6),
    leaf: std('leaf', C.leaf || C.accentCloth, .6, 0, { side: THREE.DoubleSide }),
    horn: std('horn', C.streak || '#c22', .4, .1),
    face: std('face', '#ffffff', .62, 0, { map: faceTexture(C, L), transparent: true, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }),
    cape: std('cape', '#ffffff', .82, 0, { map: capeTexture(C, L), side: THREE.DoubleSide }),
    tabard: std('tabard', '#ffffff', .7, 0, { map: tabardTexture(C, L), side: THREE.DoubleSide }),
  };
}

// Face decal: painted on a sphere patch. Coordinates are drawn in (phi, theta) so features land exactly.
const FACE = { phi: .95, t0: .34 * PI, t1: .80 * PI, W: 512, H: 384 };
function faceTexture(C, L) {
  return canvasTexture(FACE.W, FACE.H, (c, W, H) => {
    const X = phi => (phi + FACE.phi) / (2 * FACE.phi) * W, Y = th => (th - FACE.t0) / (FACE.t1 - FACE.t0) * H;
    const sx = W / (2 * FACE.phi), sy = H / (FACE.t1 - FACE.t0); // px per radian
    const [eyeDark, eyeMid, eyeLight] = C.eye, gentle = L.mark === 'leaf';
    c.clearRect(0, 0, W, H);
    c.lineCap = c.lineJoin = 'round';
    for (const s of [-1, 1]) {
      const g = c.createRadialGradient(X(s * .45), Y(.665 * PI), 0, X(s * .45), Y(.665 * PI), 40);
      g.addColorStop(0, `rgba(255,140,140,${gentle ? .42 : .3})`); g.addColorStop(1, 'rgba(255,140,140,0)');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    }
    // masks are painted under the eyes
    if (L.mask === 'noctis') {
      c.fillStyle = '#121016';
      c.beginPath(); c.moveTo(X(.36), Y(.36 * PI)); c.lineTo(X(.72), Y(.58 * PI)); c.lineTo(X(.36), Y(.79 * PI)); c.lineTo(X(.06), Y(.58 * PI)); c.closePath(); c.fill();
      c.strokeStyle = '#e8e6f0'; c.lineWidth = 5; c.stroke();
    }
    if (L.mask === 'pyra') {
      const g = c.createLinearGradient(X(.1), 0, X(.9), 0); g.addColorStop(0, '#2b272c'); g.addColorStop(1, '#4a4650');
      c.fillStyle = g;
      c.beginPath(); c.moveTo(X(.06), Y(.36 * PI)); c.lineTo(X(.92), Y(.36 * PI)); c.lineTo(X(.9), Y(.66 * PI)); c.quadraticCurveTo(X(.5), Y(.71 * PI), X(.14), Y(.62 * PI)); c.closePath(); c.fill();
      c.strokeStyle = '#a9a4ad'; c.lineWidth = 4; c.stroke();
      c.fillStyle = '#ffb347'; c.shadowColor = '#ff6a1a'; c.shadowBlur = 14;
      c.beginPath(); c.moveTo(X(.32), Y(.62 * PI)); c.quadraticCurveTo(X(.2), Y(.5 * PI), X(.42), Y(.4 * PI));
      c.quadraticCurveTo(X(.4), Y(.5 * PI), X(.55), Y(.46 * PI)); c.quadraticCurveTo(X(.6), Y(.56 * PI), X(.32), Y(.62 * PI)); c.fill();
      c.shadowBlur = 0;
    }
    for (const s of [-1, 1]) {
      if (L.mask === 'pyra' && s === 1) continue;
      const cx = X(s * .35), cy = Y(.575 * PI), rx = .2 * sx, ry = .215 * sy, inner = -s;
      const lidDrop = gentle ? .05 : .24; // how much the upper lid slopes toward the nose
      c.save();
      c.beginPath();
      c.moveTo(cx - inner * rx * 1.02, cy - ry * (.42 - (gentle ? .15 : 0)));
      c.quadraticCurveTo(cx, cy - ry * .72, cx + inner * rx * .95, cy - ry * (.42 - lidDrop));
      c.quadraticCurveTo(cx + inner * rx * .9, cy + ry * .75, cx, cy + ry * .8);
      c.quadraticCurveTo(cx - inner * rx * 1.05, cy + ry * .7, cx - inner * rx * 1.02, cy - ry * .42);
      c.closePath(); c.fillStyle = '#fbfdfd'; c.fill(); c.clip();
      const ig = c.createLinearGradient(0, cy - ry * .7, 0, cy + ry * .8);
      ig.addColorStop(0, eyeDark); ig.addColorStop(.45, eyeMid); ig.addColorStop(1, eyeLight);
      c.fillStyle = ig; c.beginPath(); c.ellipse(cx + inner * rx * .08, cy + ry * .08, rx * .62, ry * .78, 0, 0, PI * 2); c.fill();
      c.strokeStyle = eyeDark; c.lineWidth = 3; c.stroke();
      c.fillStyle = 'rgba(0,0,0,.75)'; c.beginPath(); c.ellipse(cx + inner * rx * .08, cy + ry * .1, rx * .26, ry * .36, 0, 0, PI * 2); c.fill();
      const sh = c.createLinearGradient(0, cy - ry * .7, 0, cy - ry * .1); sh.addColorStop(0, 'rgba(10,20,30,.5)'); sh.addColorStop(1, 'rgba(10,20,30,0)');
      c.fillStyle = sh; c.fillRect(cx - rx * 1.2, cy - ry, rx * 2.4, ry);
      c.fillStyle = '#ffffff';
      c.beginPath(); c.ellipse(cx - inner * rx * .18, cy - ry * .12, rx * .17, ry * .14, 0, 0, PI * 2); c.fill();
      c.beginPath(); c.arc(cx + inner * rx * .28, cy + ry * .42, rx * .08, 0, PI * 2); c.fill();
      c.restore();
      c.strokeStyle = '#26202a'; c.lineWidth = 9;
      c.beginPath(); c.moveTo(cx - inner * rx * 1.12, cy - ry * .36);
      c.quadraticCurveTo(cx, cy - ry * .74, cx + inner * rx * .98, cy - ry * (.42 - lidDrop)); c.stroke();
      c.lineWidth = 5; c.beginPath(); c.moveTo(cx - inner * rx * 1.05, cy - ry * .38); c.lineTo(cx - inner * rx * 1.28, cy - ry * .2); c.stroke();
      c.strokeStyle = 'rgba(70,50,60,.55)'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(cx - inner * rx * .8, cy + ry * .66); c.quadraticCurveTo(cx, cy + ry * .86, cx + inner * rx * .6, cy + ry * .68); c.stroke();
      c.strokeStyle = C.brow; c.lineWidth = 8;
      const bIn = gentle ? .45 : .485, bOut = gentle ? .44 : .455;
      c.beginPath(); c.moveTo(cx - inner * rx * 1.0, Y(bOut * PI)); c.quadraticCurveTo(cx, Y(.435 * PI), cx + inner * rx * 1.0, Y(bIn * PI)); c.stroke();
    }
    c.fillStyle = 'rgba(200,120,110,.55)'; c.beginPath(); c.ellipse(X(0), Y(.655 * PI), 4, 3, 0, 0, PI * 2); c.fill();
    c.strokeStyle = '#7a3f3f'; c.lineWidth = 4; c.beginPath();
    if (gentle) { c.moveTo(X(-.08), Y(.705 * PI)); c.quadraticCurveTo(X(0), Y(.725 * PI), X(.08), Y(.705 * PI)); }
    else { c.moveTo(X(-.09), Y(.712 * PI)); c.quadraticCurveTo(X(0), Y(.705 * PI), X(.09), Y(.716 * PI)); }
    c.stroke();
    // character marks
    const A = C.accent;
    c.strokeStyle = A; c.fillStyle = A; c.lineWidth = 4;
    if (L.mark === 'wind') {
      c.lineWidth = 6; c.beginPath(); c.moveTo(X(-.07), Y(.44 * PI)); c.lineTo(X(0), Y(.478 * PI)); c.lineTo(X(.07), Y(.44 * PI)); c.stroke();
      c.lineWidth = 4; c.globalAlpha = .75;
      for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(X(.5 + i * .05), Y(.64 * PI) + i * 8); c.lineTo(X(.62 + i * .05), Y(.62 * PI) + i * 8); c.stroke(); }
    } else if (L.mark === 'frost') {
      c.globalAlpha = .8;
      for (const [a, b] of [[[.5, .62], [.64, .69]], [[.64, .62], [.5, .69]], [[.57, .6], [.57, .71]]]) { c.beginPath(); c.moveTo(X(a[0]), Y(a[1] * PI)); c.lineTo(X(b[0]), Y(b[1] * PI)); c.stroke(); }
    } else if (L.mark === 'bolt') {
      c.lineWidth = 7; c.globalAlpha = .9;
      c.beginPath(); c.moveTo(X(-.56), Y(.5 * PI)); c.lineTo(X(-.44), Y(.6 * PI)); c.lineTo(X(-.56), Y(.62 * PI)); c.lineTo(X(-.42), Y(.72 * PI)); c.stroke();
    } else if (L.mark === 'flame') {
      c.strokeStyle = '#c8231c'; c.lineWidth = 5; c.globalAlpha = .9;
      c.beginPath(); c.moveTo(X(-.58), Y(.7 * PI)); c.quadraticCurveTo(X(-.62), Y(.62 * PI), X(-.5), Y(.6 * PI)); c.quadraticCurveTo(X(-.46), Y(.66 * PI), X(-.54), Y(.66 * PI)); c.stroke();
      c.beginPath(); c.moveTo(X(-.48), Y(.7 * PI)); c.lineTo(X(-.42), Y(.64 * PI)); c.stroke();
    } else if (L.mark === 'leaf') {
      c.globalAlpha = .85;
      for (const [x, y, r] of [[.5, .64, -.6], [.6, .68, -.3]]) { c.save(); c.translate(X(x), Y(y * PI)); c.rotate(r); c.beginPath(); c.ellipse(0, 0, 14, 6, 0, 0, PI * 2); c.fill(); c.restore(); }
      c.lineWidth = 3; c.beginPath(); c.moveTo(X(.45), Y(.6 * PI)); c.lineTo(X(.66), Y(.71 * PI)); c.stroke();
    }
    c.globalAlpha = 1;
  });
}

function capeTexture(C, L) {
  const pat = L.cape?.pattern || 'band';
  return canvasTexture(128, 256, (c, W, H) => {
    const [top, bottom] = C.cape;
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, top); g.addColorStop(1, bottom);
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 6; i++) { c.fillStyle = `rgba(0,0,0,${.08 + (i % 2) * .05})`; c.fillRect(i * W / 6 + 6, 0, 8, H); }
    c.fillStyle = C.capeBorder;
    if (pat === 'band') {
      c.fillRect(0, 0, 6, H); c.fillRect(W - 6, 0, 6, H); c.fillRect(0, H - 22, W, 14); c.fillRect(0, H - 36, W, 4);
      c.fillStyle = C.accentCloth;
      for (let x = 6; x < W; x += 20) { c.beginPath(); c.moveTo(x, H - 30); c.lineTo(x + 5, H - 26); c.lineTo(x, H - 22); c.lineTo(x - 5, H - 26); c.fill(); }
    } else if (pat === 'runes') {
      c.fillRect(0, 0, 5, H); c.fillRect(W - 5, 0, 5, H);
      c.strokeStyle = C.capeBorder; c.lineWidth = 4; c.globalAlpha = .85;
      for (let x = 8; x < W - 8; x += 28) { c.beginPath(); c.moveTo(x, H - 60); c.lineTo(x + 10, H - 72); c.lineTo(x + 20, H - 60); c.lineTo(x + 10, H - 48); c.closePath(); c.stroke(); }
      c.globalAlpha = 1; c.fillRect(0, H - 30, W, 6);
    } else if (pat === 'flame') {
      c.fillStyle = 'rgba(20,10,12,.85)';
      for (let x = -10; x < W; x += 34) { c.beginPath(); c.moveTo(x, H); c.quadraticCurveTo(x + 6, H - 70, x + 20, H - 110); c.quadraticCurveTo(x + 18, H - 60, x + 34, H); c.fill(); }
    } else if (pat === 'leaf') {
      c.fillStyle = C.capeBorder; c.fillRect(0, 0, 4, H); c.fillRect(W - 4, 0, 4, H);
      c.strokeStyle = 'rgba(200,255,170,.35)'; c.lineWidth = 3;
      for (let y = 30; y < H; y += 40) { c.beginPath(); c.moveTo(W / 2, y); c.lineTo(W / 2 - 30, y + 26); c.moveTo(W / 2, y); c.lineTo(W / 2 + 30, y + 26); c.stroke(); }
      c.beginPath(); c.moveTo(W / 2, 0); c.lineTo(W / 2, H); c.stroke();
    }
    if (L.cape?.fur) { // fluffy white hem
      c.fillStyle = C.fur;
      c.fillRect(0, H - 26, W, 26);
      for (let x = 0; x < W; x += 12) { c.beginPath(); c.arc(x + 6, H - 26, 8, 0, PI * 2); c.fill(); }
    }
  });
}

function drawIcon(c, kind, cx, cy, s, color) {
  c.save(); c.translate(cx, cy); c.fillStyle = c.strokeStyle = color; c.lineCap = 'round'; c.lineJoin = 'round';
  if (kind === 'snow') {
    c.lineWidth = s * .12; c.shadowColor = color; c.shadowBlur = s * .3;
    for (let i = 0; i < 6; i++) { c.rotate(PI / 3); c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -s); c.moveTo(0, -s * .55); c.lineTo(-s * .22, -s * .75); c.moveTo(0, -s * .55); c.lineTo(s * .22, -s * .75); c.stroke(); }
  } else if (kind === 'bolt') {
    c.beginPath(); c.moveTo(s * .15, -s); c.lineTo(-s * .45, s * .1); c.lineTo(-s * .02, s * .1); c.lineTo(-s * .2, s); c.lineTo(s * .45, -s * .15); c.lineTo(s * .02, -s * .15); c.closePath(); c.fill();
  } else if (kind === 'flame') {
    c.beginPath(); c.moveTo(0, s); c.quadraticCurveTo(-s * .8, s * .2, -s * .15, -s); c.quadraticCurveTo(-s * .05, -s * .2, s * .3, -s * .5); c.quadraticCurveTo(s * .8, s * .3, 0, s); c.fill();
  }
  c.restore();
}

function tabardTexture(C, L) {
  return canvasTexture(128, 256, (c, W, H) => {
    c.fillStyle = C.trim; c.fillRect(0, 0, W, H);
    c.fillStyle = C.tabard || C.tunic; c.fillRect(10, 0, W - 20, H - 10);
    if (L.tabardIcon) drawIcon(c, L.tabardIcon, W / 2, H * .55, 34, L.tabardIcon === 'flame' ? '#ff6a2a' : L.tabardIcon === 'bolt' ? '#d7b0ff' : '#eaf6ff');
  });
}

/* ================================================================== geometry builders */
function headShape(v, k = 1) {
  const y = v.y / (HEAD_R * k);
  v.x *= 1.04; v.y *= .97;
  if (y < 0) { const t = -y; v.x *= 1 - .2 * t * t; v.z *= 1 - .08 * t * t; if (v.z > 0) v.y -= .015 * t * t; }
  return v;
}

function buildHair(head, M, L) {
  const hc = HEAD_C, out = P => P.clone().sub(hc).normalize();
  const H = M.hair, S = M.streak;
  part(head, new THREE.SphereGeometry(HEAD_R * 1.05, 32, 14, 0, PI * 2, 0, .42 * PI), H, hc.toArray());
  part(head, new THREE.SphereGeometry(HEAD_R * 1.045, 28, 14, PI / 2 + 1.25, PI * 2 - 2.5, .3 * PI, .45 * PI), H, hc.toArray());
  const lock = (t0, p0, t1, p1, { flare = .05, w = .07, th = .028, curl = 0, mat = H, drop = 0 } = {}) => {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, e = t * t;
      pts.push(sph(t0 + (t1 - t0) * t, p0 + (p1 - p0) * t + curl * e, HEAD_R * 1.04 + flare * e + .012 * Math.sin(t * PI), hc));
    }
    if (drop) { const last = pts[pts.length - 1], dir = out(last).setY(0).normalize(); for (let i = 1; i <= 3; i++) pts.push(last.clone().add(V3(0, -drop * i / 3, 0)).addScaledVector(dir, .03 * i)); }
    return part(head, strand(pts, { width: w, thickness: th, profile: t => (1 - Math.pow(t, 1.6)) * (.75 + .25 * Math.sin((t + .2) * PI)), segs: drop ? 16 : 12, radial: 6, up: out }), mat);
  };
  const spike = (theta, phi, len, w, mat = H, bend = .4) => {
    const base = sph(theta, phi, HEAD_R * .98, hc), d = out(base);
    const up = V3(0, 1, 0), pts = [base];
    for (let i = 1; i <= 4; i++) { const t = i / 4; pts.push(base.clone().addScaledVector(d, len * t).addScaledVector(up, len * bend * t * t)); }
    return part(head, strand(pts, { width: w, thickness: w * .5, profile: t => 1 - t, segs: 8, radial: 6, up: () => up }), mat);
  };
  const st = L.streak ? S : H;
  if (L.hair === 'spiky') {
    lock(.06 * PI, -.05, .45 * PI, -.4, { w: .08, flare: .05, mat: st });   // red forelock
    lock(.08 * PI, .3, .42 * PI, .55, { w: .08, flare: .05 });
    lock(.1 * PI, -.55, .5 * PI, -.9, { w: .075, flare: .06 });
    for (const s of [-1, 1]) lock(.28 * PI, s * 1.1, .68 * PI, s * 1.3, { w: .07, flare: .08 });
    const spikes = [[.12, 0, .24, .09], [.1, .9, .22, .08], [.1, -.9, .22, .08], [.18, 1.7, .2, .08], [.18, -1.7, .2, .08], [.15, 2.6, .2, .08], [.15, -2.6, .2, .08], [.25, PI, .18, .08], [.05, PI, .2, .08], [.3, 2.1, .16, .07], [.3, -2.1, .16, .07]];
    spikes.forEach(([t, p, len, w], i) => spike(t * PI, p, len, w, i === 1 && L.streak ? S : H, .5));
    return;
  }
  lock(.06 * PI, -.05, .42 * PI, -.32, { w: .075, flare: .035, curl: -.1, mat: st });
  lock(.08 * PI, -.3, .45 * PI, -.62, { w: .08, flare: .04 });
  lock(.1 * PI, -.55, .52 * PI, -.88, { w: .075, flare: .05 });
  lock(.06 * PI, .08, .41 * PI, .3, { w: .075, flare: .035, curl: .1 });
  lock(.08 * PI, .32, .46 * PI, .6, { w: .08, flare: .04, mat: L.hair === 'long' ? H : st });
  lock(.1 * PI, .55, .53 * PI, .86, { w: .075, flare: .05 });
  lock(.05 * PI, .15, .37 * PI, -.18, { w: .055, flare: .03, th: .022 });
  const long = L.hair === 'long';
  for (const s of [-1, 1]) {
    lock(.25 * PI, s * .95, .74 * PI, s * 1.0, { w: .07, flare: .06, drop: long ? .32 : 0, mat: long ? st : H });
    lock(.28 * PI, s * 1.25, .7 * PI, s * 1.38, { w: .075, flare: .09, drop: long ? .36 : 0 });
    lock(.3 * PI, s * 1.6, .66 * PI, s * 1.85, { w: .08, flare: .1, drop: long ? .34 : 0, mat: long ? st : H });
    if (long) lock(.35 * PI, s * 2.3, .7 * PI, s * 2.5, { w: .09, flare: .08, drop: .38 });
  }
  if (long) lock(.35 * PI, PI, .72 * PI, PI, { w: .1, flare: .06, drop: .4, mat: st });
  lock(.2 * PI, 2.6, -.02 * PI, 2.9, { w: .06, flare: .05 });
  lock(.22 * PI, -2.5, .0 * PI, -2.9, { w: .06, flare: .04 });
}

function buildHood(head, M, L, C) {
  if (L.hood === 'none') return;
  const tall = L.hood === 'tall';
  const hcen = V3(0, .3, -.025), HR = .365, open = 1.12;
  const tipDir = (tall ? V3(.15, 1, -.55) : V3(.2, .75, -1)).normalize();
  const amount = tall ? .3 : .2;
  const hoodShape = v => { const d = v.clone().normalize(), w = Math.max(0, d.dot(tipDir)); v.addScaledVector(tipDir, amount * Math.pow(w, 4)); v.x *= .96; return v; };
  part(head, deform(new THREE.SphereGeometry(HR, 40, 22, PI / 2 + open, PI * 2 - open * 2, 0, .64 * PI), hoodShape), M.hood, hcen.toArray());
  part(head, deform(new THREE.SphereGeometry(HR * .965, 32, 18, PI / 2 + open, PI * 2 - open * 2, 0, .64 * PI), hoodShape), M.hoodInner, hcen.toArray());
  // tip: pointed hoods curl back, tall (witch) hoods flop over
  const tipBase = hcen.clone().addScaledVector(tipDir, HR + amount * .6);
  const tipPts = tall
    ? [tipBase.clone().addScaledVector(tipDir, -.14), tipBase, tipBase.clone().add(V3(.02, .1, -.08)), tipBase.clone().add(V3(.05, .08, -.2)), tipBase.clone().add(V3(.08, -.02, -.28))]
    : [tipBase.clone().addScaledVector(tipDir, -.12), tipBase, tipBase.clone().add(V3(.04, .08, -.08)), tipBase.clone().add(V3(.1, .1, -.12))];
  part(head, strand(tipPts, { width: tall ? .09 : .07, thickness: tall ? .07 : .05, profile: t => 1 - t * .95, segs: 12, radial: 8 }), M.hood);
  // gold trim along the opening + hem
  const rim = [];
  for (let i = 0; i <= 10; i++) rim.push(sph(.64 * PI - i * .056 * PI, -open, HR * 1.01, hcen));
  for (let i = 1; i <= 10; i++) rim.push(sph(.08 * PI + i * .056 * PI, open, HR * 1.01, hcen));
  const radialUp = P => P.clone().sub(hcen).normalize();
  if (L.hoodFur) {
    const fur = rim.map(p => p.clone().sub(hcen).multiplyScalar(1.03).add(hcen)).filter((_, i) => i < 5 || i > 15);
    for (const side of [fur.slice(0, 5), fur.slice(5)]) part(head, strand(side, { width: .055, thickness: .05, profile: t => .7 + .3 * Math.abs(Math.sin(t * 18)), segs: 24, radial: 8, up: radialUp }), M.fur);
  }
  part(head, strand(rim, { width: .026, thickness: .012, profile: () => 1, segs: 48, radial: 6, up: radialUp }), M.gold);
  const hem = [];
  for (let i = 0; i <= 16; i++) hem.push(sph(.635 * PI, open + i / 16 * (2 * PI - 2 * open), HR * 1.01, hcen));
  part(head, strand(hem, { width: .022, thickness: .01, profile: () => 1, segs: 40, radial: 6, up: radialUp }), L.hoodFur ? M.fur : M.gold);
  // brim plate (Glacia / Volt / Noctis wear a metal circlet across the hood front)
  if (['snow', 'bolt', 'crown'].includes(L.emblem)) {
    const brim = [];
    for (let i = 0; i <= 12; i++) brim.push(sph(.3 * PI - Math.sin(i / 12 * PI) * .08 * PI, -open + i / 12 * open * 2, HR * 1.025, hcen));
    part(head, strand(brim, { width: .03, thickness: .012, profile: () => 1, segs: 30, radial: 6, up: radialUp }), M.gold);
  }
  // emblem
  const ep = sph(L.emblem === 'chevron' ? .2 * PI : .17 * PI, L.emblem === 'chevron' ? .55 : 0, HR * 1.03, hcen), en = ep.clone().sub(hcen).normalize();
  const sh = new THREE.Shape();
  let mat = M.gold, depth = .008;
  if (L.emblem === 'chevron') { sh.moveTo(-.06, .03); sh.lineTo(0, -.03); sh.lineTo(.06, .03); sh.lineTo(.04, .03); sh.lineTo(0, -.005); sh.lineTo(-.04, .03); sh.closePath(); }
  else if (L.emblem === 'snow' || L.emblem === 'crown') { // diamond frame with side prongs
    const k = L.emblem === 'crown' ? 1.3 : 1;
    sh.moveTo(0, .07 * k); sh.lineTo(.05 * k, 0); sh.lineTo(0, -.07 * k); sh.lineTo(-.05 * k, 0); sh.closePath();
    const hole = new THREE.Path(); hole.moveTo(0, .04 * k); hole.lineTo(-.028 * k, 0); hole.lineTo(0, -.04 * k); hole.lineTo(.028 * k, 0); hole.closePath(); sh.holes.push(hole);
    mat = L.emblem === 'crown' ? M.metal : M.fur;
  } else if (L.emblem === 'bolt') { sh.moveTo(.015, .07); sh.lineTo(-.035, .005); sh.lineTo(-.002, .005); sh.lineTo(-.02, -.07); sh.lineTo(.035, -.01); sh.lineTo(.004, -.01); sh.closePath(); }
  else if (L.emblem === 'leaf') { sh.moveTo(0, -.06); sh.quadraticCurveTo(.05, 0, 0, .06); sh.quadraticCurveTo(-.05, 0, 0, -.06); mat = M.teal; }
  const emblem = part(head, new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false }), mat, ep.toArray());
  emblem.lookAt(ep.clone().add(en)); if (L.emblem === 'chevron') emblem.rotateZ(PI);
  if (L.emblem === 'snow' || L.emblem === 'crown') {
    const g = part(head, rhombus(.022, .032, .01, .004), M.teal, ep.clone().addScaledVector(en, .008).toArray()); g.lookAt(g.position.clone().add(en));
    for (const s of [-1, 1]) { // side prongs
      const pp = sph(.2 * PI, s * .32, HR * 1.03, hcen), pn = pp.clone().sub(hcen).normalize();
      const pr = part(head, rhombus(.05, .014, .006, .003), L.emblem === 'crown' ? M.metal : M.fur, pp.toArray()); pr.lookAt(pp.clone().add(pn)); pr.rotateZ(s * .3);
    }
  }
  if (L.flower) {
    const fp = sph(.28 * PI, -.85, HR * 1.04, hcen), fn = fp.clone().sub(hcen).normalize();
    const flower = new THREE.Group(); flower.position.copy(fp); flower.lookAt(fp.clone().add(fn)); head.add(flower);
    const petal = new THREE.SphereGeometry(.03, 10, 6); petal.scale(1, .55, .3);
    for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; part(flower, petal, M.fur, [Math.cos(a) * .028, Math.sin(a) * .028, 0], [0, 0, a]); }
    part(flower, new THREE.SphereGeometry(.014, 8, 6), M.gold, [0, 0, .008]);
    const vine = []; for (let i = 0; i <= 6; i++) vine.push(sph(.3 * PI - i * .03 * PI, -.85 + i * .22, HR * 1.025, hcen));
    part(head, strand(vine, { width: .008, thickness: .006, profile: () => 1, segs: 24, radial: 4, up: radialUp }), M.leaf);
    for (let i = 0; i < 3; i++) { const lp = sph(.26 * PI - i * .04 * PI, -.5 + i * .35, HR * 1.04, hcen); const lf = part(head, new THREE.SphereGeometry(.025, 8, 6), M.leaf, lp.toArray(), [0, 0, 0], [1, .45, .2]); lf.lookAt(lp.clone().add(lp.clone().sub(hcen))); lf.rotateZ(.6 + i); }
  }
}

function buildHead(head, M, L, C) {
  const hc = HEAD_C;
  part(head, deform(new THREE.SphereGeometry(HEAD_R, 36, 26), v => headShape(v)), M.skin, hc.toArray());
  const faceGeo = deform(new THREE.SphereGeometry(HEAD_R * 1.006, 40, 30, PI / 2 - FACE.phi, FACE.phi * 2, FACE.t0, FACE.t1 - FACE.t0), v => headShape(v, 1.006));
  part(head, faceGeo, M.face, hc.toArray()).userData.keep = true;
  for (const s of [-1, 1]) part(head, lathe([[.0, -.05], [.035, -.03], [.04, .02], [.0, .05]], 10), M.skin, [s * HEAD_R, hc.y - .02, -.01], [0, 0, s * .2], [.6, 1, 1]);
  buildHair(head, M, L);
  if (['wind', 'frost', 'leaf'].includes(L.mark)) { // forehead gem
    const out = P => P.clone().sub(hc).normalize();
    const gp = sph(.385 * PI, 0, HEAD_R, hc), gn = out(gp);
    const setting = part(head, rhombus(.042, .062, .008, .004), M.gold, gp.clone().addScaledVector(gn, .004).toArray());
    setting.lookAt(setting.position.clone().add(gn));
    const gem = part(head, rhombus(.028, .045, .012, .006), M.teal, gp.clone().addScaledVector(gn, .014).toArray());
    gem.lookAt(gem.position.clone().add(gn));
  }
  if (L.horns) for (const s of [-1, 1]) {
    const b = sph(.17 * PI, s * .55, HEAD_R * 1.02, hc);
    part(head, strand([b, b.clone().add(V3(s * .03, .07, .01)), b.clone().add(V3(s * .07, .12, -.02)), b.clone().add(V3(s * .1, .14, -.07))], { width: .028, thickness: .022, profile: t => 1 - t * .95, segs: 10, radial: 8 }), M.horn);
  }
  buildHood(head, M, L, C);
}

function tabardPanel(w, h) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, -h * .8); s.lineTo(0, -h); s.lineTo(-w / 2, -h * .8); s.closePath();
  const g = new THREE.ShapeGeometry(s, 2);
  const uv = g.attributes.uv, p = g.attributes.position;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + w / 2) / w, 1 + p.getY(i) / h);
  return g;
}
function leafShape(w, h) {
  const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(w, -h * .45, 0, -h); s.quadraticCurveTo(-w, -h * .45, 0, 0);
  return new THREE.ExtrudeGeometry(s, { depth: .006, bevelEnabled: false, curveSegments: 8 });
}

function buildTorso(J, M, L, C) {
  const { chest, hips, neck } = J;
  part(chest, lathe([[.001, -.14], [.15, -.14], [.163, -.07], [.177, .03], [.18, .12], [.162, .19], [.125, .24], [.08, .275], [.001, .285]], 28), M.tunic, [0, 0, 0], [0, 0, 0], [1, 1, .8]);
  part(chest, lathe([[.07, .25], [.08, .27], [.078, .33], [.068, .34]], 20), L.scarf ? M.tunic : M.tunicDark, [0, 0, 0], [0, 0, 0], [1, 1, .9]);
  if (L.skirt === 'tunic') {
    part(chest, band(.077, .335, .008, .008, 20, 4), M.gold, [0, 0, 0], [0, 0, 0], [1, 1, .9]);
    part(chest, strand([V3(0, .25, .11), V3(0, .12, .148), V3(0, -.02, .145), V3(0, -.13, .123)], { width: .022, thickness: .006, profile: () => 1, segs: 10, radial: 4, up: V3(0, 0, 1) }), M.tealCloth);
    for (const s of [-1, 1]) part(chest, strand([V3(s * .024, .25, .112), V3(s * .025, .12, .15), V3(s * .025, -.02, .147), V3(s * .024, -.13, .125)], { width: .005, thickness: .005, profile: () => 1, segs: 10, radial: 4, up: V3(0, 0, 1) }), M.gold);
  }
  if (L.sleeves === 'none') { // gi with crossed straps (Pyra)
    for (const s of [-1, 1]) part(chest, strand([V3(s * .13, .23, .06), V3(s * .05, .12, .15), V3(-s * .06, -.02, .15), V3(-s * .14, -.12, .1)], { width: .016, thickness: .006, profile: () => 1, segs: 12, radial: 4, up: V3(0, 0, 1) }), M.strap);
  }
  if (L.collar === 'pauldrons' || L.collar === 'none') { // vest front (Glacia breastplate / Volt vest)
    if (L.collar === 'pauldrons') {
      part(chest, lathe([[.172, -.04], [.186, .06], [.18, .16], [.14, .22]], 20, -.9, 1.8), M.metal, [0, 0, .006], [0, 0, 0], [1, 1, .86]);
      part(chest, crystal(.026, .036, .036), M.teal, [0, .1, .162], [PI / 2, 0, 0]);
    } else part(chest, crystal(.018, .024, .024), M.teal, [0, .08, .15], [PI / 2, 0, 0]);
  }
  if (L.collar === 'capelet') {
    part(chest, lathe([[.075, .32], [.11, .295], [.17, .245], [.225, .17], [.255, .095], [.265, .055]], 32), M.hood, [0, 0, -.005], [0, 0, 0], [1, 1, .86]);
    part(chest, band(.265, .05, .012, .012, 32, 6), M.gold, [0, 0, -.005], [0, 0, 0], [1, 1, .86]);
    part(chest, new THREE.TorusGeometry(.03, .007, 6, 16), M.gold, [0, .25, .1], [-.3, 0, 0]);
    part(chest, crystal(.022, .03, .03), M.teal, [0, .25, .112], [PI / 2, 0, 0]);
    for (const s of [-1, 1]) part(chest, strand([V3(s * .02, .24, .11), V3(s * .03, .2, .13), V3(s * .028, .15, .14)], { width: .006, thickness: .006, profile: () => 1, segs: 8, radial: 4 }), M.gold);
  }
  if (L.collar === 'leafCollar') {
    const leaf = leafShape(.06, .14);
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * PI * 2, r = .13;
      const g = new THREE.Group(); g.position.set(Math.sin(a) * r, .29, Math.cos(a) * r * .9); g.rotation.set(0, a, 0); chest.add(g);
      part(g, leaf, i % 2 ? M.leaf : M.tealCloth, [0, 0, 0], [.75, 0, 0]);
    }
    part(chest, band(.09, .3, .012, .01, 20, 4), M.gold);
    part(chest, crystal(.026, .036, .036), M.teal, [0, .26, .12], [PI / 2, 0, 0]);
  }
  if (L.scarf) {
    part(chest, band(.1, .31, .04, .035, 24, 8), M.scarf, [0, 0, 0], [.12, 0, 0], [1, 1, .95]);
    part(chest, strand([V3(.05, .3, .1), V3(.07, .22, .16), V3(.09, .1, .18), V3(.11, .02, .17)], { width: .045, thickness: .012, profile: t => 1 - t * .3, segs: 10, radial: 6, up: V3(0, 0, 1) }), M.scarf);
  }

  // ---- hips
  const skirt = L.skirt;
  if (skirt === 'robe') { // long open-front coat over dark trousers
    part(hips, lathe([[.17, .09], [.19, .0], [.23, -.15], [.27, -.33], [.28, -.38]], 32, PI / 2 + .55, PI * 2 - 1.1), M.tunic);
    part(hips, lathe([[.175, .085], [.2, -.02], [.25, -.17], [.27, -.24]], 32, PI / 2 + .75, PI * 2 - 1.5), M.tunicDark);
    part(hips, band(.28, -.38, .008, .008, 32, 4), M.gold);
  } else if (skirt === 'leafRobe') {
    part(hips, lathe([[.165, .085], [.18, .0], [.215, -.12], [.23, -.18]], 32), M.tunicDark);
    const leaf = leafShape(.075, .2);
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * PI * 2 + .2, r = .2;
      const g = new THREE.Group(); g.position.set(Math.sin(a) * r, .0, Math.cos(a) * r); g.rotation.set(0, a, 0); hips.add(g);
      part(g, leaf, i % 2 ? M.leaf : M.tunic, [0, 0, 0], [.32, 0, 0]);
    }
  } else {
    const len = skirt === 'tabard' ? -.13 : -.17;
    part(hips, lathe([[.162, .085], [.172, .06], [.19, -.02], [.215, -.11], [.235, len], [.238, len - .005]], 32), skirt === 'tabard' ? M.tunicDark : M.tunic);
    if (skirt === 'tunic') { part(hips, lathe([[.236, -.15], [.242, -.175], [.244, -.2]], 32), M.tealCloth); part(hips, band(.244, -.2, .01, .009, 32, 6), M.gold); }
    if (skirt === 'tabard') for (const z of [1, -1]) part(hips, tabardPanel(.17, .32), M.tabard, [0, .05, z * .222], [z > 0 ? -.12 : .12, z > 0 ? 0 : PI, 0]);
  }
  part(hips, lathe([[.168, .02], [.178, .03], [.178, .085], [.168, .095]], 32), M.leather);
  part(hips, new RoundedBoxGeometry(.06, .05, .02, 2, .006), M.gold, [0, .058, .178]);
  part(hips, crystal(.016, .022, .022), M.teal, [0, .058, .19], [PI / 2, 0, 0]);
  if (skirt !== 'robe') {
    part(hips, new THREE.TorusGeometry(.2, .014, 6, 40), M.leatherDark, [0, -.02, 0], [PI / 2 + .02, 0, .22], [1, .9, 1]);
    part(hips, crystal(.016, .02, .02), M.metal, [.07, -.04, .19], [PI / 2, 0, 0]);
  }
  if (L.pouch) {
    const pouch = new THREE.Group(); pouch.position.set(-.19, -.02, .08); pouch.rotation.y = -.9; hips.add(pouch);
    part(pouch, new RoundedBoxGeometry(.1, .1, .065, 3, .02), M.leather);
    part(pouch, new RoundedBoxGeometry(.105, .05, .07, 3, .015), M.leatherDark, [0, .03, .002]);
    part(pouch, new THREE.SphereGeometry(.01, 8, 6), M.gold, [0, .015, .04]);
    if (L.mark === 'leaf') { // potion bottle
      const b = new THREE.Group(); b.position.set(.17, -.06, .1); hips.add(b);
      part(b, new THREE.SphereGeometry(.035, 12, 10), M.teal);
      part(b, lathe([[.012, .02], [.012, .06], [.016, .065]], 8), M.fur);
    }
  }
}

function buildArm(k, J, M, L) {
  const shoulder = J['shoulder' + k], elbow = J['elbow' + k], hand = J['hand' + k];
  const sleeve = L.sleeves;
  if (sleeve === 'none') {
    part(shoulder, new THREE.SphereGeometry(.056, 14, 10), M.skin, [0, -.01, 0]);
    part(shoulder, lathe([[.054, 0], [.056, -.05], [.05, -.165]], 14), M.skin);
    part(elbow, lathe([[.048, .01], [.05, -.06], [.054, -.13]], 14), M.skin);
    part(elbow, lathe([[.055, -.04], [.06, -.08], [.06, -.14]], 14), M.leatherDark);
  } else {
    part(shoulder, new THREE.SphereGeometry(.062, 14, 10), M.tunic, [0, -.01, 0]);
    part(shoulder, lathe([[.06, 0], [.063, -.04], [.058, -.12], [.054, -.165]], 14), M.tunic);
    if (sleeve === 'short') {
      part(elbow, lathe([[.05, .01], [.05, -.06], [.053, -.13]], 14), M.skin);
      part(elbow, lathe([[.056, -.03], [.062, -.08], [.064, -.14]], 14), M.leatherDark);
      part(elbow, band(.064, -.08, .006, .006, 14, 4), M.gold);
    } else if (sleeve === 'wide') {
      part(elbow, lathe([[.054, .01], [.062, -.05], [.085, -.1], [.105, -.15]], 16), M.tunicDark);
      part(elbow, band(.105, -.15, .007, .007, 16, 4), M.gold);
    } else {
      part(elbow, lathe([[.054, .01], [.057, -.05], [.064, -.1], [.072, -.13]], 14), M.tunic);
      part(elbow, lathe([[.072, -.11], [.075, -.125], [.074, -.142]], 14), M.tealCloth);
      part(elbow, band(.075, -.143, .006, .006, 14, 4), M.gold);
    }
  }
  if (L.collar === 'pauldrons') {
    part(shoulder, lathe([[.0, .07], [.06, .06], [.09, .02], [.1, -.04]], 16), M.metal, [0, 0, 0], [0, 0, (k === 'L' ? 1 : -1) * .35]);
    part(shoulder, band(.1, -.04, .008, .008, 16, 4), M.gold, [0, 0, 0], [0, 0, (k === 'L' ? 1 : -1) * .35]);
    part(shoulder, crystal(.022, .03, .03), M.teal, [(k === 'L' ? 1 : -1) * .06, .05, .03], [0, 0, (k === 'L' ? -1 : 1) * 1.2]);
  }
  const G = M.glove, open = k === 'L';
  part(hand, lathe([[.045, .03], [.056, .0], [.05, -.035], [.045, -.045]], 12), G);
  if (!open) {
    part(hand, new RoundedBoxGeometry(.07, .075, .06, 3, .022), G, [0, -.075, .005]);
    part(hand, new RoundedBoxGeometry(.074, .04, .066, 3, .018), G === M.skin ? M.skin : M.leatherDark, [0, -.1, .018]);
    part(hand, new RoundedBoxGeometry(.024, .05, .026, 2, .011), G, [.036, -.07, .03], [0, 0, -.5]);
  } else {
    part(hand, new RoundedBoxGeometry(.07, .07, .028, 3, .012), G, [0, -.075, 0]);
    for (let i = 0; i < 4; i++) part(hand, new RoundedBoxGeometry(.015, .055, .02, 2, .007), G === M.skin ? M.skin : M.leatherDark, [-.026 + i * .017, -.13, .003], [.1, 0, (i - 1.5) * .12]);
    part(hand, new RoundedBoxGeometry(.016, .045, .02, 2, .007), G, [.04, -.07, .01], [0, 0, -.8]);
  }
}

function buildLeg(k, J, M, L) {
  const thigh = J['thigh' + k], knee = J['knee' + k], foot = J['foot' + k];
  if (L.pants === 'bare') {
    part(thigh, lathe([[.065, .02], [.07, -.06], [.06, -.215]], 16), M.skin);
    part(knee, lathe([[.058, .02], [.055, -.08]], 14), M.skin);
  } else {
    part(thigh, lathe([[.07, .03], [.087, -.03], [.094, -.1], [.085, -.17], [.064, -.215]], 16), M.pants);
    part(knee, lathe([[.062, .02], [.064, -.03]], 14), M.pants);
  }
  const B = M.boots;
  part(knee, lathe([[.066, -.02], [.066, -.06], [.061, -.12], [.058, -.19], [.062, -.215]], 16), B);
  if (L.boots === 'armored') {
    part(knee, lathe([[.07, .02], [.08, -.01], [.078, -.05], [.068, -.06]], 16), M.bootTrim);
    const guard = part(knee, rhombus(.045, .06, .02, .008), M.bootTrim, [0, -.005, .075]); guard.rotation.x = -.15;
    part(knee, crystal(.014, .02, .02), M.teal, [0, -.005, .095], [PI / 2, 0, 0]);
    part(knee, band(.062, -.19, .006, .008, 16, 4), M.bootTrim);
  } else {
    part(knee, lathe([[.064, .0], [.081, -.005], [.085, -.035], [.078, -.06], [.064, -.06]], 16), M.leatherDark);
    part(knee, band(.06, -.12, .004, .008, 16, 4), M.leatherDark);
    part(knee, crystal(.016, .022, .022), M.metal, [0, -.035, .086], [PI / 2, 0, 0]);
  }
  const s = new THREE.Shape();
  s.moveTo(-.055, -.055); s.lineTo(.09, -.055);
  s.quadraticCurveTo(.145, -.055, .14, -.02); s.quadraticCurveTo(.13, .015, .07, .02);
  s.lineTo(.035, .045); s.lineTo(-.05, .045); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: .07, bevelEnabled: true, bevelThickness: .016, bevelSize: .012, bevelSegments: 3, curveSegments: 8 });
  g.translate(0, 0, -.035); g.rotateY(-PI / 2);
  part(foot, g, B);
  const sole = g.clone(); deform(sole, v => { v.y = Math.min(v.y, -.045); return v; });
  part(foot, sole, L.boots === 'armored' ? M.bootTrim : M.leatherDark, [0, -.006, 0], [0, 0, 0], [1.04, 1, 1.03]);
}

/* ================================================================== template (built once per character) */
const templates = new Map();
function buildTemplate(config) {
  const key = config.id + JSON.stringify(config.look);
  if (templates.has(key)) return templates.get(key);
  const L = config.look, C = L.colors, M = makeMaterials(C, L);
  const root = new THREE.Group(); root.name = config.id;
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
  joint('capeAnchor', J.chest, 0, .2, -.15);
  part(J.neck, lathe([[.055, -.02], [.05, .03], [.052, .07]], 12), M.skin);
  buildHead(J.head, M, L, C);
  buildTorso(J, M, L, C);
  buildArm('L', J, M, L); buildArm('R', J, M, L);
  buildLeg('L', J, M, L); buildLeg('R', J, M, L);
  const stats = mergeStatic(root);
  root.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; });
  const t = { root, M, stats };
  templates.set(key, t);
  return t;
}

/* ================================================================== cape (per instance, CPU-deformed) */
class Cape {
  constructor(anchor, material, { length = .74, top = .34, bottom = .64 } = {}) {
    this.cols = 8; this.rows = 11; this.len = length; this.top = top; this.bottom = bottom;
    const geo = new THREE.PlaneGeometry(1, 1, this.cols, this.rows);
    this.mesh = new THREE.Mesh(geo, material); this.mesh.name = 'cape';
    this.mesh.frustumCulled = false; anchor.add(this.mesh);
    this.swing = .05; this.swingV = 0; this.side = 0; this.sideV = 0; this.lastYaw = null; this.t = Math.random() * 10;
    this.update(0, { speed: 0, speedRatio: 0, vy: 0, time: 0 }, null);
  }
  clearance(y) { return y > -.12 ? .02 : y > -.42 ? .02 + (-.12 - y) / .3 * .12 : .14; }
  update(dt, ctx, controller) {
    this.t += dt;
    const run = Math.min(1, (ctx?.speed || 0) / 7);
    let target = .06 + run * .95 + Math.max(0, -(ctx?.vy || 0)) * .05 + Math.max(0, ctx?.vy || 0) * -.02;
    target = Math.min(1.25, target);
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
      if (r > 0) { const ang = (this.swing + idle) * Math.pow(v, 1.15); y -= seg * Math.cos(ang); z -= seg * Math.sin(ang); }
      const w = this.top + (this.bottom - this.top) * Math.pow(v, .8);
      for (let c = 0; c < C; c++) {
        const u = c / this.cols, x = (u - .5) * w;
        const wave = Math.sin(this.t * (4 + run * 5) - v * 5 + u * 3) * flutter * v;
        const curve = -Math.cos((u - .5) * PI) * .04 * (1 - v * .5);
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
function legsRest(P, k = 0) {
  P.set('thighL', -k * .3, 0, .04); P.set('kneeL', k * .6); P.set('footL', -k * .3);
  P.set('thighR', -k * .3, 0, -.04); P.set('kneeR', k * .6); P.set('footR', -k * .3);
}
function legsLunge(P, k) {
  P.set('thighL', -.55 * k, 0, .08); P.set('kneeL', .1 + .55 * k); P.set('footL', .2 * k);
  P.set('thighR', .4 * k, 0, -.08); P.set('kneeR', .1 + .3 * k); P.set('footR', -.2 * k);
  P.hips(0, -.04 * k, .03 * k);
}
function legsWalk(P, ctx, A, lean, bob) {
  const ph = ctx.phase, s = Math.sin(ph), c = Math.cos(ph);
  P.hips(0, -.015 - bob * .5 + Math.abs(c) * bob, 0);
  P.set('hips', 0, s * .12, 0);
  P.set('spine', lean, -s * .1, 0); P.set('chest', lean * .3, -s * .08, 0);
  P.set('head', -lean * .9, s * .06, 0);
  for (const [k, sg] of [['L', 1], ['R', -1]]) {
    const sw = s * sg, lift = Math.max(0, Math.sin(ph + (sg > 0 ? PI / 2 : -PI / 2)));
    P.set('thigh' + k, -sw * A - lift * A * .25, 0, sg * .03);
    P.set('knee' + k, .12 + lift * A * 1.3);
    P.set('foot' + k, Math.min(.3, sw * A * .6) - lift * .2);
  }
  return s;
}

// Arm behaviour per weapon grip. Each returns joint values for the arms (and may twist the torso).
const GRIPS = {
  staff: { // weapon in the right hand (glaive, vine staff)
    rest(P, br) { P.set('shoulderL', .06, 0, .2 + br * .02); P.set('elbowL', -.25); P.set('handL', 0, 0, .1); P.set('shoulderR', -.25, 0, -.3); P.set('elbowR', -.75); },
    move(P, s, a) { P.set('shoulderL', s * a, 0, .22); P.set('elbowL', -.35 - a * .3); P.set('shoulderR', -.3 - s * a * .35, 0, -.32); P.set('elbowR', -.75 - a * .2); },
    air(P, k) { P.set('shoulderL', -.5 * k, 0, .55 * k + .2); P.set('elbowL', -.5); P.set('shoulderR', -.7, 0, -.4); P.set('elbowR', -.7); },
    attack: { duration: .5, fn(P, t) {
      const wind = s01(0, .14, t), strike = s01(.14, .3, t), rec = s01(.32, .5, t), tw = .55 * wind - 1.15 * strike + .6 * rec;
      P.set('hips', 0, tw * .4, 0); P.set('spine', .06 + .2 * strike - .2 * rec, tw * .5, 0); P.set('chest', 0, tw * .4, 0);
      P.set('shoulderR', -.25 - 2.2 * wind + 2.7 * strike - .25 * rec, 0, -.3 - .6 * wind + .4 * strike);
      P.set('elbowR', -.75 + .5 * wind - .2 * strike); P.set('handR', .3 * strike);
      P.set('shoulderL', -.3 * strike, 0, .3 + .5 * strike); P.set('elbowL', -.5);
      legsLunge(P, strike * (1 - rec)); P.set('head', -.05);
    } },
    skill: { duration: .8, fn(P, t) {
      const k = s01(0, .7, t), up = Math.sin(Math.min(1, t / .8) * PI);
      P.set('hips', 0, k * PI * 2, 0); P.hips(0, up * .06, 0);
      P.set('shoulderR', -.2, 0, -1.45); P.set('elbowR', -.2); P.set('shoulderL', 0, 0, 1.2); P.set('elbowL', -.2); legsRest(P, .25);
    } },
  },
  shield: { // shield on the left forearm, right fist
    rest(P, br) { P.set('shoulderL', -.45, .2, .22); P.set('elbowL', -1.15 + br * .02); P.set('handL', 0, 0, 0); P.set('shoulderR', .05, 0, -.22); P.set('elbowR', -.4); },
    move(P, s, a) { P.set('shoulderL', -.5, .2, .24); P.set('elbowL', -1.15); P.set('shoulderR', -s * a, 0, -.24); P.set('elbowR', -.45 - a * .3); },
    air(P, k) { P.set('shoulderL', -.6, .2, .35); P.set('elbowL', -1.1); P.set('shoulderR', -.4 * k, 0, -.6 * k - .2); P.set('elbowR', -.5); },
    attack: { duration: .48, fn(P, t) { // shield bash
      const wind = s01(0, .14, t), hit = s01(.14, .26, t), rec = s01(.3, .48, t), f = hit * (1 - rec);
      P.set('spine', .05 + .2 * f, .35 * wind - .5 * f, 0); P.set('chest', 0, -.2 * f, 0);
      P.set('shoulderL', -.45 - .9 * f + .2 * wind, .2, .22 - .1 * f); P.set('elbowL', -1.15 + .7 * f);
      P.set('shoulderR', .2 * f, 0, -.3); P.set('elbowR', -.6);
      legsLunge(P, f);
    } },
    skill: { duration: .9, fn(P, t) { // plant shield, brace
      const k = s01(0, .25, t) * (1 - s01(.7, .9, t));
      P.set('spine', .15 * k); P.set('shoulderL', -.5 - .7 * k, .1, .2); P.set('elbowL', -1.15 + .5 * k);
      P.set('shoulderR', -.6 * k, 0, -.3); P.set('elbowR', -1.2 * k - .3); legsRest(P, .45 * k); P.hips(0, -.07 * k, 0);
    } },
  },
  bow: { // bow in the left hand
    rest(P, br) { P.set('shoulderL', -.15, 0, .3 + br * .02); P.set('elbowL', -.35); P.set('handL', 0, 0, 0); P.set('shoulderR', .05, 0, -.2); P.set('elbowR', -.4); },
    move(P, s, a) { P.set('shoulderL', -.15 + s * a * .3, 0, .3); P.set('elbowL', -.4); P.set('shoulderR', -s * a, 0, -.22); P.set('elbowR', -.4 - a * .3); },
    air(P, k) { P.set('shoulderL', -.4, 0, .6 * k + .3); P.set('elbowL', -.3); P.set('shoulderR', -.5 * k, 0, -.6 * k - .2); P.set('elbowR', -.6); },
    attack: { duration: .55, fn(P, t) { // draw and loose
      const draw = s01(0, .22, t), loose = s01(.3, .34, t), rec = s01(.36, .55, t), h = draw * (1 - rec);
      P.set('spine', .04, .7 * h, 0); P.set('chest', 0, .35 * h, 0); P.set('head', 0, -.85 * h, 0);
      P.set('shoulderL', -.15 - 1.4 * h, 0, .3 - .2 * h); P.set('elbowL', -.35 + .3 * h);
      P.set('shoulderR', -1.45 * h, 0, -.2 - .1 * h); P.set('elbowR', -.4 - 1.9 * h * (1 - loose * .4)); P.set('handR', 0, 0, 0);
      legsRest(P, .15 * h); P.set('thighL', -.25 * h, 0, .1); P.set('thighR', .2 * h, 0, -.1);
    } },
    skill: { duration: .8, fn(P, t) { // aim at the sky
      const h = s01(0, .25, t) * (1 - s01(.6, .8, t));
      P.set('spine', -.25 * h, .6 * h, 0); P.set('head', -.4 * h, -.6 * h, 0);
      P.set('shoulderL', -2.4 * h - .15, 0, .3); P.set('elbowL', -.2); P.set('shoulderR', -2.1 * h, 0, -.2); P.set('elbowR', -1.6 * h - .4);
      legsRest(P, .2 * h);
    } },
  },
  fists: { // gauntlets on both hands — boxer guard
    rest(P, br) { for (const [k, s] of [['L', 1], ['R', -1]]) { P.set('shoulder' + k, -.55 + br * .02, 0, s * .32); P.set('elbow' + k, -1.55); P.set('hand' + k, 0, 0, 0); } P.set('spine', .08); legsRest(P, .12); },
    move(P, s, a) { for (const [k, sg] of [['L', 1], ['R', -1]]) { P.set('shoulder' + k, -.55 + s * sg * a * .4, 0, sg * .32); P.set('elbow' + k, -1.45); } },
    air(P, k) { for (const [j, s] of [['L', 1], ['R', -1]]) { P.set('shoulder' + j, -.9 * k - .3, 0, s * .5); P.set('elbow' + j, -1.3); } },
    attack: { duration: .46, fn(P, t) { // right–left combo
      const p1 = s01(0, .1, t) * (1 - s01(.16, .26, t)), p2 = s01(.18, .28, t) * (1 - s01(.34, .46, t));
      P.set('spine', .12, -.45 * p1 + .45 * p2, 0); P.set('chest', 0, -.2 * p1 + .2 * p2, 0);
      P.set('shoulderR', -.55 - 1.0 * p1, 0, -.32 + .2 * p1); P.set('elbowR', -1.55 + 1.45 * p1);
      P.set('shoulderL', -.55 - 1.0 * p2, 0, .32 - .2 * p2); P.set('elbowL', -1.55 + 1.45 * p2);
      legsLunge(P, Math.max(p1, p2) * .7);
    } },
    skill: { duration: .85, fn(P, t) { // overhead hammer-fist slam
      const up = s01(0, .3, t), slam = s01(.38, .5, t), rec = s01(.62, .85, t), u = up * (1 - slam), d = slam * (1 - rec);
      P.hips(0, .1 * u - .14 * d, 0); P.set('spine', -.2 * u + .5 * d);
      for (const [k, s] of [['L', 1], ['R', -1]]) { P.set('shoulder' + k, -.55 - 2.3 * u - .6 * d, 0, s * .2); P.set('elbow' + k, -1.5 + 1.1 * u + .9 * d); }
      legsRest(P, .55 * d + .2 * u);
    } },
  },
  book: { // grimoire on the left palm, right hand casts
    rest(P, br) { P.set('shoulderL', -.45, .25, .18); P.set('elbowL', -1.25 + br * .02); P.set('handL', 0, 0, 0); P.set('shoulderR', -.1, 0, -.4); P.set('elbowR', -.5); P.set('handR', 0, 0, 0); },
    move(P, s, a) { P.set('shoulderL', -.45, .25, .2); P.set('elbowL', -1.25); P.set('shoulderR', -s * a * .8, 0, -.35); P.set('elbowR', -.5 - a * .2); },
    air(P, k) { P.set('shoulderL', -.6, .25, .3); P.set('elbowL', -1.2); P.set('shoulderR', -.4 * k, 0, -.8 * k - .3); P.set('elbowR', -.4); },
    attack: { duration: .5, fn(P, t) { // palm thrust
      const f = s01(.05, .2, t) * (1 - s01(.32, .5, t));
      P.set('spine', .05, -.35 * f, 0);
      P.set('shoulderL', -.45, .25, .18); P.set('elbowL', -1.25);
      P.set('shoulderR', -.1 - 1.45 * f, 0, -.4 + .25 * f); P.set('elbowR', -.5 + .4 * f); P.set('handR', -.4 * f, 0, 0);
      legsLunge(P, f * .5);
    } },
    skill: { duration: .9, fn(P, t) { // raise the book, both arms up
      const k = s01(0, .3, t) * (1 - s01(.7, .9, t));
      P.hips(0, .04 * k, 0); P.set('spine', -.15 * k); P.set('head', -.3 * k);
      P.set('shoulderL', -.45 - 1.3 * k, .25, .18 + .3 * k); P.set('elbowL', -1.25 + .7 * k);
      P.set('shoulderR', -.1 - 1.9 * k, 0, -.4 - .3 * k); P.set('elbowR', -.5 + .2 * k); legsRest(P, .1);
    } },
  },
};

function makeClips(grip) {
  const G = GRIPS[grip] || GRIPS.staff;
  return {
    [STATES.IDLE]: { fn(P, t) {
      const br = Math.sin(t * 2.1);
      P.hips(0, -.006 + br * .005, 0);
      P.set('spine', .03 + br * .012); P.set('chest', -br * .015);
      P.set('head', -.04 + Math.sin(t * .7) * .02, Math.sin(t * .45) * .12, 0);
      legsRest(P, .03); G.rest(P, br);
    } },
    [STATES.WALK]: { fn(P, t, ctx) { const s = legsWalk(P, ctx, .55, .07, .03); G.move(P, s, .55); } },
    [STATES.RUN]: { fn(P, t, ctx) { const s = legsWalk(P, ctx, .95, .26, .055); G.move(P, s, 1.0); } },
    [STATES.JUMP]: { fn(P, t) {
      const k = s01(0, .18, t);
      P.hips(0, .02, 0); P.set('spine', .1 * k);
      P.set('thighL', -.85 * k, 0, .05); P.set('kneeL', 1.25 * k); P.set('footL', -.2);
      P.set('thighR', -.25 * k, 0, -.05); P.set('kneeR', .75 * k); P.set('footR', .2);
      G.air(P, k); P.set('head', -.1 * k);
    } },
    [STATES.FALL]: { fn(P, t) {
      const f = Math.sin(t * 9) * .05;
      P.set('spine', -.04);
      P.set('thighL', -.35, 0, .08); P.set('kneeL', .45 + f); P.set('footL', .1);
      P.set('thighR', .1, 0, -.08); P.set('kneeR', .35 - f); P.set('footR', .2);
      G.air(P, 1);
    } },
    [STATES.ATTACK]: G.attack,
    [STATES.SKILL]: G.skill,
    [STATES.HIT]: { duration: .35, fn(P, t) {
      const k = 1 - s01(.08, .35, t);
      P.set('spine', -.3 * k); P.set('head', -.25 * k); P.hips(0, -.02 * k, -.04 * k);
      G.rest(P, 0); P.add('shoulderL', 0, 0, .4 * k); P.add('shoulderR', 0, 0, -.3 * k); legsRest(P, .1);
    } },
    [STATES.DEATH]: { duration: 1.1, fn(P, t) {
      const k = s01(0, .7, t);
      P.set('hips', -1.45 * k, 0, .1 * k); P.hips(0, -.36 * k, -.12 * k);
      P.set('spine', -.1 * k); P.set('head', -.3 * k, .3 * k, 0);
      P.set('shoulderL', -.4 * k, 0, 1.1 * k); P.set('shoulderR', -.6 * k, 0, -1.0 * k); P.set('elbowR', -.4);
      P.set('thighL', -.4 * k, 0, .1); P.set('kneeL', .7 * k); P.set('thighR', -.1 * k, 0, -.1); P.set('kneeR', .3 * k);
    } },
  };
}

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
export class ChibiHero extends BaseCharacter {
  buildProcedural() {
    const T = buildTemplate(this.config);
    const object = T.root.clone(true);
    const joints = {}; for (const n of JOINTS) joints[n] = object.getObjectByName(n);
    const cape = new Cape(object.getObjectByName('capeAnchor'), T.M.cape, this.config.look.cape);
    this.cape = cape;
    return {
      object,
      rig: { joints, hips: joints.hips },
      clips: makeClips(this.config.weapon.grip),
      additive,
      sockets: { handR: joints.handR, handL: joints.handL },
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

export const HERO_BUILDERS = { chibi: ChibiHero, windHero: ChibiHero };
