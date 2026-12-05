// Glitch Arena v3 — procedural textures, palette materials and geometry kit.
// Everything here is cached so thousands of parts share a handful of GPU resources.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const FONT = '"Noto Sans TC","Microsoft JhengHei","PingFang TC","Heiti TC","Hiragino Sans",sans-serif';

export function makeRng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
export function hashStr(str) {
  let h = 2166136261;
  for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ------------------------------------------------------------------ canvas helpers */
let tr = makeRng(1);
const R = (a, b) => a + (b - a) * tr();
const pick = a => a[Math.floor(tr() * a.length)];
const texCache = new Map();
function cached(key, fn) { let t = texCache.get(key); if (!t) { tr = makeRng(hashStr(key)); t = fn(); texCache.set(key, t); } return t; }
function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function finish(c, world = 0, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (world) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / world, 1 / world); }
  t.anisotropy = 8;
  return t;
}
const rgb = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;
function rrect(x, X, Y, W, H, r) { x.beginPath(); if (x.roundRect) x.roundRect(X, Y, W, H, r); else x.rect(X, Y, W, H); }
function noise(x, S, n, cols, amin, amax, smin = 1, smax = 2) {
  for (let i = 0; i < n; i++) { x.fillStyle = pick(cols); x.globalAlpha = R(amin, amax); const s = R(smin, smax); x.fillRect(R(0, S), R(0, S), s, s); }
  x.globalAlpha = 1;
}
// tile-safe radial blotches
function blotches(x, S, n, col, amax, rmin, rmax) {
  for (let i = 0; i < n; i++) {
    const X = R(0, S), Y = R(0, S), r = R(rmin, rmax), a = R(amax * .3, amax).toFixed(3);
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      const cx = X + ox, cy = Y + oy;
      if (cx + r < 0 || cy + r < 0 || cx - r > S || cy - r > S) continue;
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, col.replace('A', a)); g.addColorStop(1, col.replace('A', '0'));
      x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
  }
}
function cracks(x, S, n, col) {
  x.strokeStyle = col; x.lineWidth = 1.2;
  for (let i = 0; i < n; i++) {
    let X = R(0, S), Y = R(0, S); x.beginPath(); x.moveTo(X, Y);
    for (let k = 0; k < 7; k++) { X += R(-14, 14); Y += R(-14, 14); x.lineTo(X, Y); }
    x.stroke();
  }
}

/* ------------------------------------------------------------------ tiled surfaces */
function tiles(key, o) {
  return cached(key, () => {
    const S = o.S || 512, [c, x] = cv(S, S);
    x.fillStyle = o.grout; x.fillRect(0, 0, S, S);
    const tw = S / o.cols, th = S / o.rows, gw = o.gw ?? 4;
    for (let j = 0; j < o.rows; j++) {
      const off = (j % 2) * (o.offset || 0) * tw;
      for (let i = -1; i <= o.cols; i++) {
        const X = i * tw + off, Y = j * th, b = pick(o.palette), v = R(-(o.vary ?? 8), o.vary ?? 8);
        x.fillStyle = rgb(b[0] + v, b[1] + v, b[2] + v);
        rrect(x, X + gw / 2, Y + gw / 2, tw - gw, th - gw, o.round ?? 3); x.fill();
        // bevel highlight / shade
        x.fillStyle = 'rgba(255,255,255,.10)'; x.fillRect(X + gw / 2 + 2, Y + gw / 2 + 1, tw - gw - 4, 2);
        x.fillStyle = 'rgba(0,0,0,.20)'; x.fillRect(X + gw / 2 + 2, Y + th - gw / 2 - 3, tw - gw - 4, 2);
        x.fillStyle = 'rgba(0,0,0,.10)'; x.fillRect(X + tw - gw / 2 - 3, Y + gw / 2 + 2, 2, th - gw - 4);
      }
    }
    noise(x, S, (o.speck ?? 1) * 6000, ['#000', '#fff', '#3a2f38'], .03, .1, 1, 2);
    if (o.stains) blotches(x, S, o.stains, 'rgba(25,18,24,A)', .22, 18, 60);
    if (o.cracks) cracks(x, S, o.cracks, 'rgba(30,24,30,.45)');
    return finish(c, o.world);
  });
}

function asphalt() {
  return cached('asphalt', () => {
    const S = 512, [c, x] = cv(S, S);
    x.fillStyle = '#3d414c'; x.fillRect(0, 0, S, S);
    blotches(x, S, 40, 'rgba(18,20,28,A)', .3, 20, 70);
    blotches(x, S, 22, 'rgba(110,112,128,A)', .12, 20, 60);
    noise(x, S, 16000, ['#23262e', '#5c6170', '#80869a', '#1b1d24'], .25, .7, 1, 2.4);
    cracks(x, S, 7, 'rgba(12,13,18,.65)');
    return finish(c, 6);
  });
}
function concrete() {
  return cached('concrete', () => {
    const S = 512, [c, x] = cv(S, S);
    x.fillStyle = '#9a9ca3'; x.fillRect(0, 0, S, S);
    blotches(x, S, 30, 'rgba(40,40,50,A)', .18, 20, 80);
    noise(x, S, 9000, ['#6d7078', '#b8bac0', '#55585f'], .15, .45, 1, 2);
    x.fillStyle = 'rgba(40,42,48,.55)'; x.fillRect(0, 0, S, 3); x.fillRect(0, 0, 3, S); x.fillRect(0, S / 2, S, 2); x.fillRect(S / 2, 0, 2, S);
    cracks(x, S, 4, 'rgba(40,40,48,.5)');
    return finish(c, 4);
  });
}
function grass() {
  return cached('grass', () => {
    const S = 512, [c, x] = cv(S, S);
    x.fillStyle = '#2d5a3a'; x.fillRect(0, 0, S, S);
    blotches(x, S, 40, 'rgba(70,130,70,A)', .35, 20, 70);
    blotches(x, S, 30, 'rgba(10,40,30,A)', .4, 20, 60);
    const cols = ['#3f7d4a', '#4f9a55', '#255033', '#6cb565', '#1e4029'];
    for (let i = 0; i < 11000; i++) {
      const X = R(0, S), Y = R(0, S), l = R(3, 8), a = R(-.5, .5) - Math.PI / 2;
      x.strokeStyle = pick(cols); x.globalAlpha = R(.4, .9); x.lineWidth = R(1, 1.8);
      x.beginPath(); x.moveTo(X, Y); x.lineTo(X + Math.cos(a) * l, Y + Math.sin(a) * l); x.stroke();
    }
    x.globalAlpha = 1;
    for (let i = 0; i < 60; i++) { x.fillStyle = pick(['#ffd6ef', '#fff3a8', '#c7b8ff']); x.globalAlpha = .7; x.beginPath(); x.arc(R(0, S), R(0, S), R(1, 2.2), 0, 7); x.fill(); }
    x.globalAlpha = 1;
    return finish(c, 4);
  });
}
function plaster() {
  return cached('plaster', () => {
    const S = 256, [c, x] = cv(S, S);
    x.fillStyle = '#dcd9d5'; x.fillRect(0, 0, S, S);
    blotches(x, S, 18, 'rgba(120,115,110,A)', .12, 15, 50);
    noise(x, S, 5000, ['#b9b5b0', '#f2f0ee'], .15, .4, 1, 2);
    for (let i = 0; i < 14; i++) { const X = R(0, S), g = x.createLinearGradient(0, 0, 0, S); g.addColorStop(0, 'rgba(70,65,60,.12)'); g.addColorStop(1, 'rgba(70,65,60,0)'); x.fillStyle = g; x.fillRect(X, 0, R(2, 6), S * R(.3, 1)); }
    return finish(c, 3);
  });
}
function siding() {
  return cached('siding', () => {
    const S = 256, [c, x] = cv(S, S);
    x.fillStyle = '#e8eaec'; x.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 32) { x.fillStyle = 'rgba(255,255,255,.7)'; x.fillRect(0, y, S, 3); x.fillStyle = 'rgba(0,0,0,.18)'; x.fillRect(0, y + 28, S, 4); }
    noise(x, S, 2500, ['#c8ccd0', '#ffffff'], .2, .4);
    return finish(c, 2);
  });
}
function roof() {
  return cached('roof', () => {
    const S = 512, [c, x] = cv(S, S);
    x.fillStyle = '#74767d'; x.fillRect(0, 0, S, S);
    for (let i = 0; i < 26; i++) { x.fillStyle = rgb(R(90, 130), R(90, 130), R(95, 135), .5); x.fillRect(R(0, S), R(0, S), R(30, 120), R(30, 120)); }
    blotches(x, S, 30, 'rgba(30,30,36,A)', .35, 20, 70);
    noise(x, S, 9000, ['#5a5c63', '#9a9ca3'], .2, .5);
    return finish(c, 4);
  });
}
function wood() {
  return cached('wood', () => {
    const S = 256, [c, x] = cv(S, S);
    for (let i = 0; i < 4; i++) {
      const v = R(-14, 14); x.fillStyle = rgb(176 + v, 128 + v, 86 + v); x.fillRect(i * 64, 0, 64, S);
      for (let k = 0; k < 14; k++) { x.strokeStyle = rgb(120 + v, 80 + v, 50 + v, .35); x.lineWidth = R(.6, 1.6); x.beginPath(); const X = i * 64 + R(4, 60); x.moveTo(X, 0); x.bezierCurveTo(X + R(-6, 6), S * .3, X + R(-6, 6), S * .6, X + R(-3, 3), S); x.stroke(); }
      x.fillStyle = 'rgba(40,24,14,.55)'; x.fillRect(i * 64, 0, 3, S);
    }
    return finish(c, 1.4);
  });
}
function shutter() {
  return cached('shutter', () => {
    const S = 128, [c, x] = cv(S, S);
    for (let y = 0; y < S; y += 16) { const g = x.createLinearGradient(0, y, 0, y + 16); g.addColorStop(0, '#d7dbe0'); g.addColorStop(.6, '#a9afb6'); g.addColorStop(1, '#6f757c'); x.fillStyle = g; x.fillRect(0, y, S, 16); }
    noise(x, S, 900, ['#555', '#eee'], .1, .25);
    return finish(c, .8);
  });
}
function leaf() {
  return cached('leaf', () => {
    const S = 256, [c, x] = cv(S, S);
    x.fillStyle = '#24503a'; x.fillRect(0, 0, S, S);
    for (let i = 0; i < 1400; i++) { x.fillStyle = pick(['#2f6a45', '#3d8452', '#1a3d2b', '#4f9c5e']); x.beginPath(); x.ellipse(R(0, S), R(0, S), R(3, 7), R(2, 4), R(0, 3), 0, 7); x.fill(); }
    return finish(c, 1.5);
  });
}
function stone() {
  return cached('stone', () => {
    const S = 512, [c, x] = cv(S, S);
    x.fillStyle = '#3b423d'; x.fillRect(0, 0, S, S);
    let y = 0;
    while (y < S) {
      let h = R(48, 86); if (S - y - h < 40) h = S - y;
      let X = R(-60, 0);
      while (X < S) {
        const w = R(60, 120), v = R(-12, 12), b = pick([[150, 146, 140], [138, 136, 134], [160, 152, 140], [128, 130, 132]]);
        for (const ox of [0, S]) { x.fillStyle = rgb(b[0] + v, b[1] + v, b[2] + v); rrect(x, X + 3 - ox, y + 3, w - 6, h - 6, 9); x.fill(); x.fillStyle = 'rgba(255,255,255,.08)'; x.fillRect(X + 8 - ox, y + 5, w - 16, 2); }
        X += w;
      }
      y += h;
    }
    noise(x, S, 7000, ['#000', '#fff'], .04, .1);
    blotches(x, S, 18, 'rgba(40,70,45,A)', .25, 15, 50);
    return finish(c, 4);
  });
}

export const TEX = {
  paving: () => tiles('paving', { cols: 4, rows: 4, palette: [[128, 112, 126], [118, 104, 120], [136, 120, 128], [122, 110, 132]], vary: 7, grout: '#2a2129', gw: 7, world: 3.2, cracks: 5, stains: 12 }),
  plaza: () => tiles('plaza', { cols: 4, rows: 4, offset: .5, palette: [[128, 124, 136], [118, 116, 128], [136, 130, 138]], vary: 7, grout: '#26252e', gw: 6, world: 3, stains: 8 }),
  sidewalk: () => tiles('sidewalk', { cols: 4, rows: 8, offset: .5, palette: [[132, 100, 98], [118, 110, 114], [140, 112, 104], [108, 100, 106]], vary: 6, grout: '#352b31', gw: 4, world: 3.2, stains: 10, cracks: 3 }),
  wallTiles: () => tiles('wallTiles', { S: 256, cols: 8, rows: 8, palette: [[236, 234, 230], [226, 224, 220]], vary: 5, grout: '#a9a59f', gw: 3, world: 1.6, speck: .3, stains: 3, round: 2 }),
  brick: () => tiles('brick', { S: 256, cols: 4, rows: 8, offset: .5, palette: [[214, 208, 204], [196, 190, 186], [226, 220, 214]], vary: 8, grout: '#8c8782', gw: 4, world: 1.6, speck: .4, round: 2 }),
  asphalt, concrete, grass, plaster, siding, roof, wood, shutter, leaf, stone,
  radial: () => cached('radial', () => {
    const S = 128, [c, x] = cv(S, S), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.3, 'rgba(255,255,255,.6)'); g.addColorStop(.65, 'rgba(255,255,255,.16)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, S, S); return finish(c, 0, false);
  }),
  grime: () => cached('grime', () => {
    const [c, x] = cv(16, 64), g = x.createLinearGradient(0, 64, 0, 0);
    g.addColorStop(0, 'rgba(255,255,255,.85)'); g.addColorStop(.35, 'rgba(255,255,255,.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 16, 64); return finish(c, 0, false);
  }),
  manhole: () => cached('manhole', () => {
    const S = 128, [c, x] = cv(S, S);
    x.fillStyle = '#2a2c31'; x.beginPath(); x.arc(64, 64, 62, 0, 7); x.fill();
    x.strokeStyle = '#4f535c'; x.lineWidth = 5; x.beginPath(); x.arc(64, 64, 56, 0, 7); x.stroke();
    x.lineWidth = 3; for (let r = 14; r < 50; r += 10) { x.beginPath(); x.arc(64, 64, r, 0, 7); x.stroke(); }
    for (let a = 0; a < 8; a++) { x.beginPath(); x.moveTo(64, 64); x.lineTo(64 + Math.cos(a * .785) * 50, 64 + Math.sin(a * .785) * 50); x.stroke(); }
    return finish(c);
  }),
  grate: () => cached('grate', () => {
    const [c, x] = cv(128, 64);
    x.fillStyle = '#50545c'; x.fillRect(0, 0, 128, 64);
    x.fillStyle = '#0c0d10'; for (let i = 8; i < 124; i += 12) x.fillRect(i, 8, 6, 48);
    return finish(c);
  }),
  caustic: () => cached('caustic', () => {
    const S = 256, [c, x] = cv(S, S);
    x.fillStyle = '#0a3c66'; x.fillRect(0, 0, S, S);
    x.strokeStyle = 'rgba(140,240,255,.28)'; x.lineWidth = 2.5;
    for (let i = 0; i < 70; i++) { const X = R(0, S), Y = R(0, S); x.beginPath(); x.ellipse(X, Y, R(8, 26), R(5, 14), R(0, 3), 0, 7); x.stroke(); }
    return finish(c, 2);
  }),
};

export function stripeTex(a, b) {
  return cached(`stripe|${a}|${b}`, () => {
    const [c, x] = cv(256, 64);
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? b : a; x.fillRect(i * 32, 0, 32, 64); }
    const g = x.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(0,0,0,.18)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 64);
    noise(x, 256, 600, ['#000', '#fff'], .05, .12);
    const t = finish(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 2.6, 1 / 2.6); return t;
  });
}

/* ------------------------------------------------------------------ lit interiors / windows */
const INTERIOR = {
  shelves: ['#fffaf0', '#ffe8b8'], restaurant: ['#ffd08a', '#ff8f45'], pharmacy: ['#f0fff8', '#b8f0d8'],
  cafe: ['#ffd9a0', '#c4844a'], karaoke: ['#ff86dc', '#6a3cff'], laundry: ['#eaf6ff', '#a6d4ff'],
  tea: ['#fff2d4', '#ffbe63'], hotel: ['#ffe6b8', '#d99456'], dark: ['#2a3346', '#121824'],
};
export function interiorTex(kind = 'shelves', v = 0) {
  return cached(`int|${kind}|${v}`, () => {
    const S = 256, [c, x] = cv(S, S), P = INTERIOR[kind] || INTERIOR.shelves;
    const g = x.createLinearGradient(0, 0, 0, S); g.addColorStop(0, P[0]); g.addColorStop(1, P[1]); x.fillStyle = g; x.fillRect(0, 0, S, S);
    for (let i = 0; i < 3; i++) { x.fillStyle = 'rgba(255,255,255,.95)'; x.shadowColor = '#fff'; x.shadowBlur = 14; x.fillRect(20 + i * 80, 10, 54, 7); }
    x.shadowBlur = 0;
    if (kind === 'shelves' || kind === 'pharmacy') {
      for (let r = 0; r < 4; r++) {
        const y = 62 + r * 44; x.fillStyle = 'rgba(70,60,60,.75)'; x.fillRect(0, y + 30, S, 6);
        for (let X = 4; X < S - 10; X += R(9, 16)) { x.fillStyle = pick(['#e8453c', '#2f8fdb', '#f2c230', '#3cb86a', '#f07ab8', '#ffffff', '#8a5cd6']); x.fillRect(X, y + R(4, 14), R(6, 12), 30 - R(4, 14) + 4); }
      }
    } else if (kind === 'laundry') {
      for (let i = 0; i < 4; i++) { x.fillStyle = '#f4f8fb'; x.fillRect(10 + i * 62, 120, 54, 110); x.fillStyle = '#4a6278'; x.beginPath(); x.arc(37 + i * 62, 170, 18, 0, 7); x.fill(); x.fillStyle = '#9ad3ff'; x.beginPath(); x.arc(37 + i * 62, 170, 12, 0, 7); x.fill(); }
    } else if (kind === 'karaoke') {
      for (let i = 0; i < 60; i++) { x.fillStyle = pick(['#fff', '#7ff8ff', '#ffe96b']); x.globalAlpha = R(.3, .9); x.beginPath(); x.arc(R(0, S), R(30, 200), R(1.5, 4), 0, 7); x.fill(); }
      x.globalAlpha = 1; x.fillStyle = 'rgba(30,10,60,.7)'; x.fillRect(0, 200, S, 56);
    } else if (kind !== 'dark') {
      // restaurant / cafe / tea / hotel: menu boards, pendant lamps, tables
      for (let i = 0; i < 3; i++) {
        x.fillStyle = kind === 'cafe' ? '#3b2a20' : '#b3262e'; x.fillRect(14 + i * 80, 34, 66, 46);
        x.fillStyle = '#ffe9a6'; for (let l = 0; l < 4; l++) x.fillRect(20 + i * 80, 42 + l * 9, R(30, 54), 4);
      }
      for (let i = 0; i < 4; i++) { const X = 32 + i * 64; x.strokeStyle = 'rgba(60,40,30,.6)'; x.beginPath(); x.moveTo(X, 0); x.lineTo(X, 104); x.stroke(); x.fillStyle = '#fff1c4'; x.shadowColor = '#ffcf6a'; x.shadowBlur = 20; x.beginPath(); x.arc(X, 110, 9, 0, 7); x.fill(); x.shadowBlur = 0; }
      for (let i = 0; i < 3; i++) { x.fillStyle = 'rgba(60,30,20,.7)'; x.fillRect(16 + i * 84, 196, 64, 10); x.fillRect(42 + i * 84, 206, 10, 50); x.fillStyle = 'rgba(40,20,30,.55)'; x.beginPath(); x.arc(30 + i * 84, 178, 12, 0, 7); x.fill(); x.fillRect(20 + i * 84, 188, 22, 30); }
    }
    const vg = x.createRadialGradient(S / 2, S / 2, S * .2, S / 2, S / 2, S * .75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.45)');
    x.fillStyle = vg; x.fillRect(0, 0, S, S);
    x.fillStyle = 'rgba(255,255,255,.10)'; x.beginPath(); x.moveTo(S * .55, 0); x.lineTo(S * .75, 0); x.lineTo(S * .35, S); x.lineTo(S * .15, S); x.fill();
    return finish(c);
  });
}
export function windowTex(kind = 'warm') {
  return cached(`win|${kind}`, () => {
    const W = 128, H = 160, [c, x] = cv(W, H);
    const P = { warm: ['#ffd88c', '#ff9b45'], cool: ['#e8f6ff', '#94c4ff'], pink: ['#ffa6dc', '#a95cff'], tv: ['#1c2a4c', '#0e1428'], dark: ['#26314a', '#0c111d'] }[kind] || ['#26314a', '#0c111d'];
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, P[0]); g.addColorStop(1, P[1]); x.fillStyle = g; x.fillRect(0, 0, W, H);
    if (kind === 'warm' || kind === 'pink') {
      x.fillStyle = kind === 'warm' ? 'rgba(255,236,200,.85)' : 'rgba(255,210,240,.8)';
      x.fillRect(0, 0, 30, H); x.fillRect(W - 30, 0, 30, H);
      x.strokeStyle = 'rgba(160,90,50,.35)'; for (let i = 6; i < 30; i += 7) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); x.beginPath(); x.moveTo(W - i, 0); x.lineTo(W - i, H); x.stroke(); }
      x.fillStyle = 'rgba(80,40,30,.35)'; x.fillRect(40, 110, 48, 50);
    } else if (kind === 'cool') {
      for (let y = 4; y < H * .6; y += 8) { x.fillStyle = 'rgba(255,255,255,.75)'; x.fillRect(0, y, W, 5); }
    } else if (kind === 'tv') {
      const t = x.createRadialGradient(64, 100, 4, 64, 100, 70); t.addColorStop(0, 'rgba(120,190,255,.9)'); t.addColorStop(1, 'rgba(120,190,255,0)'); x.fillStyle = t; x.fillRect(0, 0, W, H);
    }
    x.fillStyle = 'rgba(255,255,255,.12)'; x.beginPath(); x.moveTo(70, 0); x.lineTo(100, 0); x.lineTo(40, H); x.lineTo(10, H); x.fill();
    return finish(c);
  });
}
const WIN_KINDS = ['warm', 'cool', 'pink', 'tv', 'dark'];
const WIN_GAIN = { warm: 1, cool: .95, pink: 1, tv: .85, dark: .7 };
export function windowAtlas() {
  return cached('winAtlas', () => {
    const [c, x] = cv(128 * WIN_KINDS.length, 160);
    WIN_KINDS.forEach((k, i) => { x.globalAlpha = 1; x.drawImage(windowTex(k).image, i * 128, 0); x.fillStyle = `rgba(0,0,0,${1 - WIN_GAIN[k]})`; x.fillRect(i * 128, 0, 128, 160); });
    return finish(c);
  });
}
export function posterAtlas() {
  return cached('posterAtlas', () => {
    const [c, x] = cv(384, 256);
    for (let i = 0; i < 8; i++) x.drawImage(posterTex(i).image, (i % 4) * 96, Math.floor(i / 4) * 128);
    return finish(c);
  });
}
function subUV(geo, u0, v0, u1, v1) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  return geo;
}
export function windowPlane(w, h, kind) {
  const i = Math.max(0, WIN_KINDS.indexOf(kind)), n = WIN_KINDS.length;
  return cg('wp' + kk([w, h, i]), () => subUV(new THREE.PlaneGeometry(w, h), i / n + .004, 0, (i + 1) / n - .004, 1));
}
export function posterPlane(w, h, v) {
  const i = Math.abs(v | 0) % 8, u0 = (i % 4) / 4, v0 = i < 4 ? .5 : 0;
  return cg('pp' + kk([w, h, i]), () => subUV(new THREE.PlaneGeometry(w, h), u0, v0, u0 + .25, v0 + .5));
}
export function posterTex(v = 0) {
  return cached(`poster|${v % 8}`, () => {
    const [c, x] = cv(96, 128);
    const bg = pick(['#ff5d8f', '#ffd447', '#38c6ff', '#9b6bff', '#ff8a3c', '#56e39f', '#f4f1e8']);
    x.fillStyle = bg; x.fillRect(0, 0, 96, 128);
    x.fillStyle = 'rgba(0,0,0,.75)'; x.font = `900 34px ${FONT}`; x.textAlign = 'center';
    x.fillText(pick(['特價', '新開', '招租', '演唱', '美食', '夜市', '限定', '優惠']), 48, 46);
    x.fillStyle = pick(['#fff', '#222', '#e33']); x.fillRect(12, 62, 72, 26);
    x.fillStyle = 'rgba(0,0,0,.6)'; for (let i = 0; i < 3; i++) x.fillRect(12, 96 + i * 9, R(40, 72), 4);
    return finish(c);
  });
}
export function menuTex(v = 0) {
  return cached(`menu|${v % 4}`, () => {
    const [c, x] = cv(128, 160);
    x.fillStyle = '#1f2a26'; x.fillRect(0, 0, 128, 160);
    x.fillStyle = '#ffe58a'; x.font = `900 22px ${FONT}`; x.textAlign = 'center';
    x.fillText(pick(['今日菜單', '本店招牌', '人氣推薦', 'MENU']), 64, 28);
    x.font = `700 14px ${FONT}`; x.textAlign = 'left';
    const items = ['滷肉飯', '蚵仔煎', '臭豆腐', '雞排', '珍奶', '炒米粉', '肉圓', '鹽酥雞'];
    for (let i = 0; i < 5; i++) { x.fillStyle = pick(['#fff', '#9ff', '#fbd']); x.fillText(items[(i + v * 3) % items.length], 12, 54 + i * 21); x.fillText('$' + (30 + Math.floor(R(0, 9)) * 10), 86, 54 + i * 21); }
    return finish(c);
  });
}
export function vendingTex(v = 0) {
  return cached(`vend|${v % 2}`, () => {
    const [c, x] = cv(128, 256);
    const g = x.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#d8ecff'); x.fillStyle = g; x.fillRect(0, 0, 128, 256);
    for (let r = 0; r < 5; r++) {
      x.fillStyle = 'rgba(60,70,90,.5)'; x.fillRect(4, 36 + r * 38, 120, 3);
      for (let i = 0; i < 6; i++) { x.fillStyle = pick(['#e8453c', '#2f8fdb', '#f2c230', '#3cb86a', '#f07ab8', '#8a5cd6', '#ff8a2a']); rrect(x, 8 + i * 19, 12 + r * 38, 13, 22, 4); x.fill(); }
    }
    x.fillStyle = '#26303d'; x.fillRect(0, 208, 128, 48);
    return finish(c);
  });
}

/* ------------------------------------------------------------------ signs */
export function neonTex(text, color, { vertical = false, backing = null, border = false } = {}) {
  return cached(`neon|${text}|${color}|${vertical}|${backing}|${border}`, () => {
    const chars = [...String(text)], unit = 104;
    const [m, mx] = cv(8, 8); mx.font = `900 92px ${FONT}`;
    const W = vertical ? 150 : Math.max(180, Math.ceil(mx.measureText(text).width) + 90);
    const H = vertical ? chars.length * unit + 70 : 156;
    const [c, x] = cv(W, H);
    if (backing) { x.fillStyle = backing; rrect(x, 4, 4, W - 8, H - 8, 22); x.fill(); }
    if (border) { x.strokeStyle = color; x.lineWidth = 7; x.shadowColor = color; x.shadowBlur = 18; rrect(x, 14, 14, W - 28, H - 28, 16); x.stroke(); }
    x.font = `900 ${vertical ? 88 : 92}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    const draw = fn => { if (vertical) chars.forEach((ch, i) => fn(ch, W / 2, 35 + unit * (i + .5))); else fn(text, W / 2, H / 2 + 4); };
    x.lineJoin = 'round';
    x.shadowColor = color; x.shadowBlur = 26; x.strokeStyle = color; x.lineWidth = 12; x.globalAlpha = .55; draw((t, X, Y) => x.strokeText(t, X, Y));
    x.globalAlpha = 1; x.shadowBlur = 10; x.lineWidth = 6; draw((t, X, Y) => x.strokeText(t, X, Y));
    x.shadowBlur = 0; x.fillStyle = mixWhite(color, .65); draw((t, X, Y) => x.fillText(t, X, Y));
    return { tex: finish(c), w: W, h: H };
  });
}
export function boxSignTex(text, bg, fg, { vertical = false, sub = '' } = {}) {
  return cached(`box|${text}|${bg}|${fg}|${vertical}|${sub}`, () => {
    const chars = [...String(text)], unit = 110;
    const [m, mx] = cv(8, 8); mx.font = `900 96px ${FONT}`;
    const W = vertical ? 160 : Math.max(220, Math.ceil(mx.measureText(text).width) + 110);
    const H = vertical ? chars.length * unit + 70 : 170;
    const [c, x] = cv(W, H);
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, mixWhite(bg, .35)); g.addColorStop(.5, bg); g.addColorStop(1, shade(bg, -.18));
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.strokeStyle = shade(bg, -.35); x.lineWidth = 10; x.strokeRect(5, 5, W - 10, H - 10);
    x.font = `900 ${vertical ? 92 : 96}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = fg;
    x.shadowColor = 'rgba(0,0,0,.25)'; x.shadowOffsetY = 3; x.shadowBlur = 4;
    if (vertical) chars.forEach((ch, i) => x.fillText(ch, W / 2, 35 + unit * (i + .5)));
    else x.fillText(text, W / 2, sub ? H / 2 - 8 : H / 2 + 4);
    if (sub && !vertical) { x.font = `700 26px ${FONT}`; x.fillText(sub, W / 2, H - 22); }
    return { tex: finish(c), w: W, h: H };
  });
}
export function mixWhite(hex, t) { const c = new THREE.Color(hex); c.lerp(new THREE.Color('#ffffff'), t); return '#' + c.getHexString(); }
export function shade(hex, t) { const c = new THREE.Color(hex); if (t < 0) c.multiplyScalar(1 + t); else c.lerp(new THREE.Color('#fff'), t); return '#' + c.getHexString(); }

/* ------------------------------------------------------------------ materials (palette proxies) */
// Plain-coloured materials are "proxies": real materials usable on their own, but the batcher merges
// every proxy that shares a palette base into one draw call using vertex colours.
const mats = new Map();
function cm(key, fn) { let m = mats.get(key); if (!m) { m = fn(); m.name = key; mats.set(key, m); } return m; }
function proxy(key, base, color, vc) {
  return cm(key, () => { const m = base.clone(); m.vertexColors = false; m.color = color; m.userData = { palette: base, vc }; return m; });
}
const col = c => new THREE.Color(c);
const qr = v => v < .5 ? .35 : .8;
const qm = v => v < .3 ? 0 : .7;
const qk = k => k < 2 ? 1.6 : 2.6;
export const M = {
  std(color, rough = .75, metal = 0) {
    const R = qr(rough), Mt = qm(metal), base = cm(`S|${R}|${Mt}`, () => new THREE.MeshStandardMaterial({ roughness: R, metalness: Mt, vertexColors: true }));
    return proxy(`s|${color}|${rough}|${metal}`, base, col(color), col(color));
  },
  tex(name, color = '#ffffff', rough = .82, metal = 0) {
    const R = qr(rough), Mt = qm(metal), base = cm(`T|${name}|${R}|${Mt}`, () => new THREE.MeshStandardMaterial({ map: TEX[name](), roughness: R, metalness: Mt, vertexColors: true }));
    return proxy(`t|${name}|${color}|${rough}|${metal}`, base, col(color), col(color));
  },
  metal(color = '#a9b2ba', rough = .34) { return M.std(color, rough, .8); },
  neon(color, k = 2.6) {
    const K = qk(k), base = cm(`N|${K}`, () => new THREE.MeshBasicMaterial({ color: new THREE.Color(K, K, K), vertexColors: true }));
    return proxy(`n|${color}|${K}`, base, col(color).multiplyScalar(K), col(color));
  },
  decal(color, strength = 1) {
    const base = cm('D', () => new THREE.MeshBasicMaterial({ map: TEX.radial(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    return proxy(`d|${color}|${strength}`, base, col(color).multiplyScalar(strength), col(color).multiplyScalar(strength));
  },
  awning(a, b) { return cm(`aw|${a}|${b}`, () => new THREE.MeshStandardMaterial({ map: stripeTex(a, b), roughness: .7 })); },
  glass(tint = '#1a2536') { return cm(`gl|${tint}`, () => new THREE.MeshStandardMaterial({ color: tint, roughness: .06, metalness: .7, envMapIntensity: 1.6 })); },
  lit(tex, key, intensity = 1) { return cm(`lit|${key}|${intensity}`, () => new THREE.MeshStandardMaterial({ color: '#0d0f14', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: intensity, roughness: .12, metalness: .3 })); },
  interior(kind, v = 0, intensity = 1) { const k = ['shelves', 'pharmacy', 'laundry'].includes(kind) ? .72 : .95; return M.lit(interiorTex(kind, v), `int${kind}${v}`, +(intensity * k).toFixed(2)); },
  window() { return M.lit(windowAtlas(), 'winAtlas', 1.0); },
  poster() { return cm('posterAtlas', () => new THREE.MeshStandardMaterial({ map: posterAtlas(), roughness: .8 })); },
  face(tex, key, k = 1.5) { return cm(`face|${key}|${k}`, () => new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(k, k, k) })); },
  neonSign(tex, key, k = 2.2) { return cm(`ns|${key}|${k}`, () => new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(k, k, k), transparent: true, depthWrite: false, side: THREE.DoubleSide })); },
  flicker(color, k = 2.6) { const m = new THREE.MeshBasicMaterial({ color: col(color).multiplyScalar(k) }); m.userData.flicker = { base: col(color).multiplyScalar(k) }; return m; },
  paper(tex, key) { return cm(`pp|${key}`, () => new THREE.MeshStandardMaterial({ map: tex, roughness: .8 })); },
  blob(op = .5) { return cm(`blob|${op}`, () => new THREE.MeshBasicMaterial({ color: 0, map: TEX.radial(), transparent: true, opacity: op, depthWrite: false })); },
  grime(op = .55) { op = .55; return cm(`grime|${op}`, () => new THREE.MeshBasicMaterial({ color: 0x0b0710, map: TEX.grime(), transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide })); },
  ground(name, color = '#ffffff', rough = .7) { return cm(`gr|${name}|${color}|${rough}`, () => { const m = new THREE.MeshStandardMaterial({ map: TEX[name](), color, roughness: rough, metalness: 0 }); m.userData.noShadow = true; return m; }); },
  marking(color, op = .85) { return cm(`mk|${color}|${op}`, () => new THREE.MeshStandardMaterial({ color, roughness: .6, transparent: true, opacity: op, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); },
  water() { return cm('water', () => new THREE.MeshStandardMaterial({ color: '#0c4f7a', emissive: '#3fd6ff', emissiveMap: TEX.caustic(), emissiveIntensity: .55, roughness: .04, metalness: .2, transparent: true, opacity: .9 })); },
  steam() { return cm('steam', () => new THREE.SpriteMaterial({ map: TEX.radial(), color: '#ffffff', transparent: true, opacity: .22, depthWrite: false })); },
};

/* ------------------------------------------------------------------ geometry kit */
const geos = new Map();
const kk = a => a.map(v => typeof v === 'number' ? +v.toFixed(3) : v).join(',');
function cg(key, fn) { let g = geos.get(key); if (!g) { g = fn(); geos.set(key, g); } return g; }
export function projectUV(geo, scale = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = p.getX(i); v = -p.getZ(i); }
    else if (nx >= nz) { u = p.getZ(i) * (n.getX(i) > 0 ? -1 : 1); v = p.getY(i); }
    else { u = p.getX(i) * (n.getZ(i) > 0 ? 1 : -1); v = p.getY(i); }
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
export const G = {
  box: (w, h, d) => cg('b' + kk([w, h, d]), () => projectUV(new THREE.BoxGeometry(w, h, d))),
  rbox: (w, h, d, r = .06) => cg('r' + kk([w, h, d, r]), () => {
    const rr = Math.min(r, w / 2 - .003, h / 2 - .003, d / 2 - .003);
    return projectUV(rr > .008 ? new RoundedBoxGeometry(w, h, d, 1, rr) : new THREE.BoxGeometry(w, h, d));
  }),
  cyl: (rt, rb, h, s = 12, open = false, start = 0, len = Math.PI * 2) => cg('c' + kk([rt, rb, h, s, open, start, len]), () => projectUV(new THREE.CylinderGeometry(rt, rb, h, s, 1, open, start, len))),
  sph: (r, ws = 12, hs = 8) => cg('s' + kk([r, ws, hs]), () => projectUV(new THREE.SphereGeometry(r, ws, hs))),
  cone: (r, h, s = 12) => cg('k' + kk([r, h, s]), () => projectUV(new THREE.ConeGeometry(r, h, s))),
  torus: (r, t, rs = 6, ts = 18, arc = Math.PI * 2) => cg('t' + kk([r, t, rs, ts, arc]), () => projectUV(new THREE.TorusGeometry(r, t, rs, ts, arc))),
  plane: (w, h) => cg('p' + kk([w, h]), () => new THREE.PlaneGeometry(w, h)),
  circle: (r, s = 28) => cg('ci' + kk([r, s]), () => new THREE.CircleGeometry(r, s)),
  ring: (r1, r2, s = 40) => cg('ri' + kk([r1, r2, s]), () => new THREE.RingGeometry(r1, r2, s)),
  lathe: (key, pts, s = 28) => cg('l' + key, () => projectUV(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), s))),
  // organic foliage / rock blob, deterministic per variant
  blob: (r, v = 0, rough = .22, detail = 2) => cg('bl' + kk([r, v, rough, detail]), () => {
    let g = new THREE.IcosahedronGeometry(r, detail);
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    g = mergeVertices(g);
    const p = g.attributes.position, rnd = makeRng(977 + v * 131);
    const ph = [rnd() * 6, rnd() * 6, rnd() * 6];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1 + rough * (Math.sin(x * 3.1 / r + ph[0]) * Math.cos(z * 2.7 / r + ph[1]) * .6 + Math.sin(y * 4.3 / r + ph[2]) * .4);
      p.setXYZ(i, x * n, y * n * .86, z * n);
    }
    g.computeVertexNormals();
    return projectUV(g);
  }),
};

/* ------------------------------------------------------------------ placement helpers */
export function put(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
  parent.add(m);
  return m;
}
// bottom-anchored rounded box
export function B(p, w, h, d, mat, x = 0, y = 0, z = 0, r = .05, ry = 0) { return put(p, G.rbox(w, h, d, r), mat, x, y + h / 2, z, 0, ry); }
// bottom-anchored sharp box (cheap)
export function Bx(p, w, h, d, mat, x = 0, y = 0, z = 0, ry = 0) { return put(p, G.box(w, h, d), mat, x, y + h / 2, z, 0, ry); }
export function C(p, r, h, mat, x = 0, y = 0, z = 0, s = 12, rb = r) { return put(p, G.cyl(r, rb, h, s), mat, x, y + h / 2, z); }
// thin rod between two points
const UP = new THREE.Vector3(0, 1, 0);
export function rod(p, a, b, r, mat, s = 5) {
  const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b), d = Bv.clone().sub(A), len = d.length();
  if (len < 1e-4) return null;
  const m = new THREE.Mesh(G.cyl(r, r, 1, s), mat);
  m.position.copy(A).addScaledVector(d, .5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  m.scale.set(1, len, 1);
  p.add(m); return m;
}
export function decalGlow(p, color, radius, x = 0, z = 0, strength = .5, y = .035) {
  return put(p, G.plane(1, 1), M.decal(color, strength), x, y, z, -Math.PI / 2, 0, 0, radius * 2, radius * 2, 1);
}
export function blobShadow(p, w, d, x = 0, z = 0, op = .5) {
  return put(p, G.plane(1, 1), M.blob(op), x, .028, z, -Math.PI / 2, 0, 0, w, d, 1);
}
export function addLight(g, x, y, z, color, intensity = 1, distance = 7) {
  (g.userData.lights ||= []).push({ p: [x, y, z], color, intensity, distance });
}
export function neonPlane(p, text, color, size, x, y, z, ry = 0, opts = {}) {
  const { tex, w, h } = neonTex(text, color, opts);
  const W = opts.vertical ? size : size * w / h, H = opts.vertical ? size * h / w : size;
  const m = put(p, G.plane(+W.toFixed(3), +H.toFixed(3)), M.neonSign(tex, `${text}|${color}|${!!opts.vertical}|${opts.backing}|${opts.border}`, opts.k ?? 2.2), x, y, z, 0, ry);
  m.userData.size = [W, H];
  return m;
}
export function boxSignPlane(p, text, bg, fg, size, x, y, z, ry = 0, opts = {}) {
  const { tex, w, h } = boxSignTex(text, bg, fg, opts);
  const W = opts.vertical ? size : size * w / h, H = opts.vertical ? size * h / w : size;
  const m = put(p, G.plane(+W.toFixed(3), +H.toFixed(3)), M.face(tex, `${text}|${bg}|${fg}|${!!opts.vertical}|${opts.sub || ''}`, opts.k ?? 1.15), x, y, z, 0, ry);
  m.userData.size = [W, H];
  return m;
}
export function signSize(text, size, vertical, box = false) {
  const { w, h } = box ? boxSignTex(text, '#fff', '#000', { vertical }) : neonTex(text, '#fff', { vertical });
  return vertical ? [size, size * h / w] : [size * w / h, size];
}
