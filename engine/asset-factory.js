// Glitch Arena v3 — modular stylized props. Each prop is assembled from many beveled parts,
// carries its own light anchors / glow decals / contact shadow, and is batched later.
import { DESTRUCTIBLE } from '../game/buildingRules.js';
import * as THREE from 'three';
import { G, M, put, B, Bx, C, rod, decalGlow, blobShadow, addLight, neonPlane, boxSignPlane, menuTex, vendingTex, posterTex, makeRng, hashStr, shade } from './materials.js';
import { createBuilding, acUnit, plantPot, BUILDING_PRESETS } from './building-factory.js';

// size = visual footprint [w,h,d]; collider = walk-blocking footprint [w,d] (null = walkable)
export const ASSET_DEFS = {
  building: { size: [6, 8, 7], collider: 'full' },
  shop: { size: [6, 7, 7], collider: 'full' },
  stall: { size: [3.4, 3.2, 2.8], collider: [3.0, 2.0] },
  food_cart: { size: [2.6, 2.2, 1.6], collider: [2.3, 1.3] },
  table_set: { size: [2.4, 1, 2.4], collider: [1.1, 1.1] },
  lantern: { size: [.9, 2.6, .6], collider: [.3, .3] },
  lantern_string: { size: [.2, 3, .2], collider: null },
  signboard: { size: [.9, 2.9, .5], collider: [.5, .35] },
  a_frame: { size: [.8, 1.1, .8], collider: [.7, .6] },
  vending_machine: { size: [1.1, 2, .9], collider: [1.0, .8] },
  traffic_cone: { size: [.5, .7, .5], collider: [.4, .4] },
  trash_bin: { size: [1.3, 1.1, .7], collider: [1.2, .6] },
  scooter: { size: [.8, 1.3, 1.9], collider: [.6, 1.6] },
  van: { size: [2.1, 2.3, 4.5], collider: [2.0, 4.3] },
  utility_pole: { size: [.6, 7.5, .6], collider: [.4, .4] },
  street_lamp: { size: [.6, 4.5, .6], collider: [.3, .3] },
  park_light: { size: [.5, 2.4, .5], collider: [.3, .3] },
  traffic_light: { size: [.6, 4.2, .6], collider: [.3, .3] },
  planter: { size: [1.6, 1.1, .8], collider: [1.5, .7] },
  crate_stack: { size: [1.7, 1.4, 1.3], collider: [1.5, 1.1] },
  goods_rack: { size: [1.7, 1.4, 1.0], collider: [1.5, .8] },
  power_box: { size: [1, 1.4, .7], collider: [.9, .5] },
  bus_stop: { size: [3.4, 2.7, 1.6], collider: [3.2, .4] },
  tree: { size: [2.1, 4.8, 2.1], collider: [.6, .6] },
  bush: { size: [1.4, 1, 1.4], collider: [1.1, 1.1] },
  hedge: { size: [4, 1, .9], collider: [4, .8] },
  bench: { size: [1.9, 1, .9], collider: [1.7, .6] },
  rock: { size: [1.4, 1, 1.2], collider: [1.1, .9] },
  flowerbed: { size: [2.2, .6, 1.6], collider: [2.0, 1.4] },
  fountain: { size: [4.8, 2.8, 4.8], collider: [3.8, 3.8] },
  gazebo: { size: [4.8, 4.2, 4.8], collider: 'pillars' },
  pond: { size: [8.4, .4, 6.8], collider: [7.2, 5.6] },
  stone_lantern: { size: [.7, 1.5, .7], collider: [.5, .5] },
  desk: { size: [1.8, 1.05, 1], collider: [1.7, .9] },
  chair: { size: [.85, 1, .85], collider: [.7, .7] },
  blackboard: { size: [2.9, 1.9, .4], collider: [2.8, .3] },
};
// backwards compatible export used by v2 code
export const ASSET_SIZES = Object.fromEntries(Object.entries(ASSET_DEFS).map(([k, v]) => [k, v.size]));

const PI = Math.PI;
const steamPuffs = (g, x, y, z, n = 3) => {
  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(M.steam().clone());
    s.position.set(x + (i - 1) * .12, y, z); s.scale.setScalar(.5);
    s.userData.dynamic = true; g.add(s);
    g.userData.anims.push({ type: 'steam', obj: s, phase: i / n });
  }
};

/* ------------------------------------------------------------------ night market */
function stall(g, o, r) {
  const p = o.params || {}, body = p.bodyColor || o.color || '#2f4a86', accent = o.accentColor || '#ff6fc1', warm = o.lightColor || '#ffd46c';
  const [ra, rb] = p.roofColors || [['#d8435a', '#f6e3cf'], ['#e05a2a', '#fff0d8'], ['#7c4ad8', '#f3e8ff'], ['#2fa6a0', '#eafffb']][Math.floor(r() * 4)];
  blobShadow(g, 3.6, 2.8, 0, .3, .55);
  // counter on wheels
  B(g, 2.9, .9, 1.1, M.std(body, .5, .1), 0, .16, .35, .06);
  Bx(g, 2.95, .05, .05, M.neon(accent, 2.2), 0, .2, .91);
  Bx(g, 3.05, .07, 1.28, M.metal('#cfd4da', .28), 0, 1.06, .35);
  neonPlane(g, p.signText || '好吃', accent, .42, 0, .62, .915, 0, { k: 2.4 });
  for (const s of [-1, 1]) { put(g, G.cyl(.16, .16, .09, 14), M.std('#202126', .8), s * 1.15, .16, .82, 0, 0, PI / 2); put(g, G.cyl(.07, .07, .1, 10), M.metal('#c9ced3'), s * 1.15, .16, .82, 0, 0, PI / 2); }
  // back cabinet with bottles
  B(g, 2.7, 1.2, .38, M.std(shade(body, -.25), .6), 0, .1, -.35, .04);
  for (let i = 0; i < 9; i++) C(g, .045, .22, M.std(['#e8453c', '#3cb86a', '#f2c230', '#ffffff'][i % 4], .3), -1.1 + i * .27, 1.3, -.38, 8);
  put(g, G.plane(.7, .85), M.paper(menuTex(Math.floor(r() * 4)), 'menu' + Math.floor(r() * 4)), -.7, 1.95, -.15);
  // posts + pitched striped roof
  for (const sx of [-1.4, 1.4]) for (const sz of [-.45, 1.05]) C(g, .035, 2.45, M.metal('#9aa0a8'), sx, .1, sz, 6);
  const rm = M.awning(ra, rb);
  put(g, G.rbox(3.3, .06, 1.0, .025), rm, 0, 2.66, .86, .34);
  put(g, G.rbox(3.3, .06, 1.0, .025), rm, 0, 2.66, -.06, -.34);
  Bx(g, 3.35, .09, .1, M.std(ra, .6), 0, 2.78, .4);
  for (let i = 0; i < 10; i++) put(g, G.cyl(.165, .165, .03, 8, false, -PI / 2, PI), M.std(i % 2 ? rb : ra, .7), -1.485 + i * .33, 2.43, 1.33, PI / 2 + .34);
  // roof sign
  B(g, 1.5, .62, .14, M.std('#24182f', .6), 0, 2.86, .4, .04);
  neonPlane(g, p.roofText || '小吃', warm, .5, 0, 3.17, .48, 0, { k: 2.4 });
  neonPlane(g, p.roofText || '小吃', warm, .5, 0, 3.17, .32, PI, { k: 2.4 });
  // hanging lanterns
  for (const s of [-1, 1]) {
    rod(g, [s * 1.3, 2.5, 1.1], [s * 1.3, 2.25, 1.1], .01, M.std('#222'));
    C(g, .14, .3, M.neon(warm, 1.5), s * 1.3, 1.95, 1.1, 12);
    C(g, .1, .04, M.std('#3b2a1a'), s * 1.3, 2.25, 1.1, 10); C(g, .1, .04, M.std('#3b2a1a'), s * 1.3, 1.92, 1.1, 10);
  }
  // food: trays of skewers / rice cakes, bowls
  for (let t = 0; t < 3; t++) {
    const tx = -.95 + t * .95;
    B(g, .78, .07, .5, M.metal('#dde2e6', .25), tx, 1.11, .45, .02);
    for (let k = 0; k < 9; k++) put(g, G.cyl(.04, .04, .2, 6), M.std(['#ff6a2a', '#ffb070', '#e8452a'][k % 3], .45), tx - .27 + (k % 5) * .13 + (k > 4 ? .06 : 0), 1.22, .35 + (k > 4 ? .2 : 0), 0, r() * 3, PI / 2);
  }
  for (let b = 0; b < 3; b++) { const bx = -1.05 + b * 1.05; C(g, .15, .22, M.std('#3e9a4c', .5), bx, 1.13, .82, 12, .12); put(g, G.cyl(.13, .13, .02, 12), M.std('#ff5a1f', .35), bx, 1.34, .82); }
  steamPuffs(g, 0, 1.5, .5, 3);
  addLight(g, 0, 2.0, 1.2, warm, 1.5, 7.5);
  decalGlow(g, warm, 2.8, 0, 1.2, .55);
  decalGlow(g, accent, 1.4, 0, 1.3, .3);
}
function foodCart(g, o, r) {
  const warm = o.lightColor || '#ffd46c';
  blobShadow(g, 2.8, 1.8, 0, 0, .55);
  for (const [x, z] of [[-1, -.5], [1, -.5], [-1, .5], [1, .5]]) { C(g, .03, .9, M.metal('#b8bfc6'), x, .12, z, 6); put(g, G.cyl(.07, .07, .05, 10), M.std('#222'), x, .07, z, PI / 2); }
  Bx(g, 2.15, .04, 1.1, M.metal('#c3c9cf'), 0, .38, 0);
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3 - (i > 1 ? 1 : 0); k++) C(g, .17, .15, M.std('#3e9a4c', .5), -.6 + i * .55, .42 + k * .1, -.15, 12, .14);
  B(g, .5, .35, .4, M.std('#c08a50', .8), .7, .42, .2, .02);
  B(g, 2.3, .24, 1.3, M.metal('#cfd5db', .22), 0, .95, 0, .04);
  Bx(g, 2.1, .02, 1.1, M.std('#ff5a1f', .25), 0, 1.15, 0);
  for (let k = 0; k < 26; k++) put(g, G.cyl(.05, .05, .22, 6), M.std(['#ffb07a', '#ff8a4a', '#ffd0a0'][k % 3], .4), -.9 + r() * 1.8, 1.19, -.45 + r() * .9, 0, r() * 3, PI / 2);
  rod(g, [.8, 1.18, .2], [1.25, 1.6, .55], .025, M.metal('#e5e8eb'));
  put(g, G.sph(.1, 10, 6), M.metal('#e5e8eb'), .78, 1.2, .18, 0, 0, 0, 1, .5, 1);
  put(g, G.torus(.35, .03, 5, 14, PI), M.std('#2a2d33', .7), -1.25, .7, .3, 0, PI / 2, 0);
  C(g, .1, .25, M.std('#6b4a2a', .7), -.95, 1.19, .5, 8);
  for (let i = 0; i < 5; i++) rod(g, [-.95 + (i - 2) * .02, 1.4, .5], [-.95 + (i - 2) * .05, 1.6, .5 + (i % 2) * .03], .008, M.std('#e8d5a8'));
  steamPuffs(g, 0, 1.4, 0, 4);
  addLight(g, 0, 1.8, .6, warm, .9, 5);
  decalGlow(g, '#ff7a3a', 2.0, 0, 0, .35);
}
function tableSet(g, o, r) {
  const cushions = (o.params?.cushions) || ['#5b4bd6', '#3f63d6', '#8a4ad6', '#4a3aa8'];
  blobShadow(g, 2.6, 2.6, 0, 0, .45);
  put(g, G.cyl(.32, .38, .05, 16), M.metal('#3b3f45'), 0, .025, 0);
  C(g, .06, .7, M.metal('#4a4f56'), 0, .05, 0, 8);
  put(g, G.cyl(.58, .58, .07, 22), M.tex('wood', '#c08355', .6), 0, .76, 0);
  put(g, G.torus(.58, .025, 4, 22), M.std('#7a4a2a', .6), 0, .78, 0, PI / 2);
  for (let i = 0; i < 2; i++) { C(g, .1, .1, M.std('#3e9a4c', .5), -.18 + i * .36, .8, .1 - i * .2, 10, .08); put(g, G.cyl(.085, .085, .015, 10), M.std('#ff5a1f', .35), -.18 + i * .36, .9, .1 - i * .2); }
  const a0 = r() * PI;
  for (let i = 0; i < 4; i++) {
    const a = a0 + i * PI / 2, x = Math.cos(a) * 1.0, z = Math.sin(a) * 1.0;
    for (let k = 0; k < 3; k++) { const b = k * 2.1; rod(g, [x + Math.cos(b) * .17, 0, z + Math.sin(b) * .17], [x + Math.cos(b) * .1, .4, z + Math.sin(b) * .1], .025, M.std('#7a2a2a', .6), 5); }
    put(g, G.cyl(.24, .22, .07, 16), M.tex('wood', '#a85a3a', .6), x, .43, z);
    put(g, G.sph(.24, 14, 6), M.std(cushions[i % cushions.length], .85), x, .47, z, 0, 0, 0, 1, .4, 1);
    put(g, G.sph(.04, 6, 4), M.std('#2a2050', .8), x, .565, z);
  }
}
function lantern(g, o) {
  const red = o.color && o.color !== '#909090' ? o.color : '#ff3d3a', warm = o.lightColor || '#ffcf6a';
  blobShadow(g, .7, .7, 0, 0, .45);
  B(g, .32, .12, .32, M.tex('concrete', '#7b7680'), 0, 0, 0, .03);
  C(g, .05, 2.4, M.tex('wood', '#6b3f22', .7), 0, .1, 0, 8);
  Bx(g, .9, .06, .06, M.tex('wood', '#6b3f22', .7), .3, 2.35, 0);
  for (const [x, y] of [[.15, 1.95], [.6, 1.85]]) {
    rod(g, [x, 2.35, 0], [x, y + .3, 0], .008, M.std('#222'));
    put(g, G.sph(.21, 14, 10), M.neon(red, 1.35), x, y, 0, 0, 0, 0, 1, 1.25, 1);
    for (const dy of [.25, -.25]) C(g, .1, .05, M.std('#d9a43a', .4, .6), x, y + dy - .025, 0, 10);
    rod(g, [x, y - .28, 0], [x, y - .5, 0], .02, M.std('#ffd447'));
  }
  addLight(g, .35, 1.8, 0, '#ff6a3a', 1.1, 6);
  decalGlow(g, '#ff5a3a', 1.8, .3, 0, .45);
  void warm;
}
function lanternString(g, o) {
  const p = o.params || {}, to = p.to || [6, 0, 0], y0 = p.y ?? 3.2, sag = p.sag ?? .55;
  const len = Math.hypot(to[0], to[2]), n = Math.max(4, Math.round(len / 1.05));
  const cols = p.colors || ['#ff3d5a', '#ffb02a', '#ff5fc8', '#ffe066', '#ff7a3a'];
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push([to[0] * t, y0 + to[1] * t - 4 * sag * t * (1 - t), to[2] * t]); }
  for (let i = 0; i < n; i++) rod(g, pts[i], pts[i + 1], .012, M.std('#1d1d22', .7), 4);
  for (let i = 1; i < n; i++) {
    const [x, y, z] = pts[i], c = cols[i % cols.length];
    put(g, G.sph(.13, 10, 8), M.neon(c, 1.7), x, y - .2, z, 0, 0, 0, 1, 1.25, 1);
    rod(g, [x, y, z], [x, y - .05, z], .01, M.std('#1d1d22'));
    C(g, .07, .035, M.std('#3a2a1a'), x, y - .055, z, 8);
  }
  const mid = pts[Math.floor(n / 2)];
  addLight(g, mid[0], mid[1] - .4, mid[2], '#ffb05a', .9, 7);
  decalGlow(g, '#ff8a4a', Math.min(3, len * .35), mid[0], mid[2], .22);
}
function signboard(g, o, r) {
  const p = o.params || {}, text = p.signText || ['旅館', '小吃', '冰店', '按摩', '燒烤', '台菜'][Math.floor(r() * 6)];
  const bg = p.signBg || ['#ffd84a', '#ff5fa8', '#5fe0ff', '#ffffff'][Math.floor(r() * 4)], fg = p.signFg || (bg === '#ffffff' ? '#e8343c' : '#c4242f');
  blobShadow(g, .9, .7, 0, 0, .45);
  B(g, .62, .16, .44, M.tex('concrete', '#6d6a72'), 0, 0, 0, .04);
  C(g, .05, .95, M.metal('#7d858d'), 0, .16, 0, 8);
  const chars = [...text].length, h = Math.min(1.9, .42 * chars + .35);
  B(g, .72, h, .24, M.std('#2c2a33', .5, .2), 0, 1.05, 0, .05);
  for (const s of [1, -1]) {
    const f = boxSignPlane(g, text, bg, fg, .62, 0, 1.05 + h / 2, s * .125, s > 0 ? 0 : PI, { vertical: true, k: 1.5 });
    f.scale.y = (h - .08) / f.userData.size[1];
  }
  Bx(g, .76, .04, .28, M.neon(bg, 1.8), 0, 1.05 + h, 0);
  addLight(g, 0, 1.6, .7, bg, .8, 5);
  decalGlow(g, bg, 1.3, 0, .3, .35);
}
function aFrame(g, o, r) {
  blobShadow(g, .8, .8, 0, 0, .45);
  const v = Math.floor(r() * 4), wood = M.tex('wood', '#9a6a40', .7);
  for (const s of [1, -1]) {
    const p = new THREE.Group(); p.position.set(0, 0, s * .22); p.rotation.x = s * .22; g.add(p);
    Bx(p, .7, .05, .04, wood, 0, 1.0, 0); Bx(p, .05, 1.05, .04, wood, -.33, 0, 0); Bx(p, .05, 1.05, .04, wood, .33, 0, 0); Bx(p, .7, .05, .04, wood, 0, .15, 0);
    put(p, G.plane(.6, .78), M.paper(menuTex(v), 'menu' + v), 0, .6, s * .025, 0, s > 0 ? 0 : PI);
  }
}
function vending(g, o, r) {
  const c = o.color && o.color !== '#909090' ? o.color : ['#d8303c', '#2f6fd8', '#f2f2f2', '#1fa66b'][Math.floor(r() * 4)];
  blobShadow(g, 1.3, 1.1, 0, 0, .55);
  B(g, 1.0, 1.95, .8, M.std(c, .38, .2), 0, 0, 0, .06);
  const v = Math.floor(r() * 2);
  put(g, G.plane(.7, 1.22), M.lit(vendingTex(v), 'vend' + v, 1.1), -.08, 1.2, .405);
  Bx(g, .74, .04, .03, M.metal('#cfd4da'), -.08, 1.82, .4);
  for (let i = 0; i < 6; i++) put(g, G.box(.06, .03, .02), M.neon(['#7cff9a', '#ff5a5a'][i % 2], 1.8), -.36 + i * .11, .62, .41);
  B(g, .16, .5, .05, M.std('#2a2f36', .5), .38, 1.05, .41, .02);
  put(g, G.box(.08, .03, .02), M.neon('#7cf0ff', 2), .38, 1.4, .44);
  B(g, .62, .2, .06, M.std('#15181d', .6), -.08, .22, .41, .02);
  Bx(g, 1.02, .1, .05, M.neon(shade(c, .4), 1.6), 0, 1.86, .4);
  addLight(g, 0, 1.2, .8, '#d8ecff', .8, 4.5);
  decalGlow(g, '#b8dcff', 1.4, 0, .9, .4);
}
function cone(g) {
  blobShadow(g, .55, .55, 0, 0, .45);
  Bx(g, .42, .04, .42, M.std('#d4541a', .6), 0, 0, 0);
  put(g, G.cone(.17, .62, 14), M.std('#ff6a1f', .45), 0, .35, 0);
  put(g, G.cyl(.085, .108, .1, 14, true), M.std('#f4f4f4', .3), 0, .3, 0);
}
function trashBin(g, o, r) {
  blobShadow(g, 1.4, .8, 0, 0, .5);
  const cols = [['#2f8f4a', '一般垃圾'], ['#2f6fd8', '資源回收']];
  cols.forEach(([c], i) => {
    const x = i ? .32 : -.32;
    B(g, .56, .85, .56, M.std(c, .55), x, 0, 0, .05);
    B(g, .6, .08, .62, M.std(shade(c, -.25), .5), x, .85, 0, .03);
    Bx(g, .3, .04, .06, M.std('#1d1d22'), x, .7, .29);
    put(g, G.plane(.34, .2), M.std('#f4f4f0', .6), x, .45, .282);
  });
  if (r() < .5) B(g, .3, .2, .25, M.std('#c9a070', .9), .05, 0, .45, .02);
}
function scooter(g, o, r) {
  const c = o.color && o.color !== '#909090' ? o.color : ['#e8e3d8', '#d94545', '#3d7bd9', '#2b2b2b', '#7fc4b8', '#f2c230'][Math.floor(r() * 6)];
  blobShadow(g, .8, 1.9, 0, 0, .55);
  const tire = M.std('#18181c', .8), body = M.std(c, .35, .15);
  for (const z of [-.62, .62]) { put(g, G.torus(.19, .075, 6, 16), tire, 0, .27, z, 0, PI / 2, 0); put(g, G.cyl(.12, .12, .1, 12), M.metal('#a8b0b8'), 0, .27, z, 0, 0, PI / 2); }
  B(g, .34, .1, .85, M.std('#1f2126', .7), 0, .28, 0, .03);
  B(g, .44, .42, .78, body, 0, .3, -.32, .16);
  B(g, .36, .12, .64, M.std('#202024', .6), 0, .78, -.28, .05);
  put(g, G.rbox(.44, .78, .16, .07), body, 0, .82, .5, -.28);
  put(g, G.rbox(.3, .42, .22, .07), body, 0, .52, .62, .4);
  Bx(g, .66, .05, .05, M.metal('#3a3d44'), 0, 1.22, .58);
  for (const s of [-1, 1]) { rod(g, [s * .22, 1.24, .58], [s * .3, 1.42, .52], .012, M.metal('#3a3d44'), 4); put(g, G.box(.1, .07, .02), M.metal('#cfd4da'), s * .3, 1.44, .52); }
  put(g, G.sph(.07, 10, 6), M.neon('#fff6d8', 2.2), 0, 1.08, .64);
  put(g, G.box(.18, .05, .03), M.neon('#ff2a2a', 1.8), 0, .62, -.72);
  if (r() < .5) B(g, .36, .3, .36, M.std(r() < .5 ? '#2a2a2e' : '#e8e8e8', .4), 0, .84, -.68, .06);
  if (r() < .4) put(g, G.sph(.15, 10, 8), M.std(['#ff5a8a', '#ffd447', '#5ab0ff'][Math.floor(r() * 3)], .3), 0, .95, -.15, 0, 0, 0, 1, .85, 1.1);
}
function van(g, o, r) {
  const c = o.color && o.color !== '#909090' ? o.color : ['#e9eef2', '#f2c230', '#3d7bd9', '#d94545'][Math.floor(r() * 4)];
  blobShadow(g, 2.4, 4.8, 0, 0, .6);
  const body = M.std(c, .3, .25), tire = M.std('#18181c', .8);
  for (const x of [-.82, .82]) for (const z of [-1.35, 1.35]) { put(g, G.cyl(.34, .34, .26, 16), tire, x, .34, z, 0, 0, PI / 2); put(g, G.cyl(.2, .2, .27, 12), M.metal('#b8c0c8'), x, .34, z, 0, 0, PI / 2); }
  B(g, 1.9, 1.15, 4.2, body, 0, .42, 0, .14);
  B(g, 1.86, .85, 2.6, body, 0, 1.5, -.6, .16);
  put(g, G.plane(1.6, .6), M.glass('#22324a'), 0, 1.95, .72, -.35);
  for (const s of [-1, 1]) { put(g, G.plane(1.0, .5), M.glass('#22324a'), s * .935, 1.92, .1, 0, s * PI / 2); put(g, G.plane(1.3, .5), M.glass('#22324a'), s * .935, 1.92, -1.2, 0, s * PI / 2); Bx(g, .02, .18, 3.9, M.std(shade(c, -.45), .5), s * .955, 1.05, 0); }
  Bx(g, 1.95, .2, .14, M.metal('#5a6068', .5), 0, .35, 2.12); Bx(g, 1.95, .2, .14, M.metal('#5a6068', .5), 0, .35, -2.12);
  for (const s of [-1, 1]) { put(g, G.box(.32, .14, .04), M.neon('#fff8e0', 2.6), s * .62, .95, 2.11); put(g, G.box(.24, .2, .04), M.neon('#ff2a3a', 2), s * .78, 1.0, -2.11); }
  put(g, G.plane(.9, .32), M.paper(posterTex(5), 'vanp'), .956, 1.0, -.4, 0, PI / 2);
  Bx(g, .5, .08, .04, M.metal('#2a2d33'), 0, .42, 2.11);
  addLight(g, 0, .9, 3.2, '#fff4d8', .6, 6);
  decalGlow(g, '#fff4d8', 1.6, 0, 2.9, .3);
}
function utilityPole(g, o) {
  const p = o.params || {};
  blobShadow(g, .7, .7, 0, 0, .45);
  C(g, .14, 7.2, M.tex('concrete', '#aaa69e', .85), 0, 0, 0, 10, .18);
  Bx(g, 1.9, .12, .14, M.metal('#3e444b', .6), 0, 6.65, 0);
  Bx(g, 1.3, .1, .12, M.metal('#3e444b', .6), 0, 6.1, 0);
  for (const x of [-.8, 0, .8]) C(g, .045, .16, M.std('#e8e4da', .4), x, 6.77, 0, 8);
  C(g, .3, .85, M.std('#7e8a8f', .45, .4), .38, 4.8, .05, 14);
  put(g, G.cyl(.32, .32, .06, 14), M.metal('#59626a'), .38, 5.68, .05);
  rod(g, [.38, 5.7, .05], [.8, 6.7, 0], .02, M.std('#222'));
  rod(g, [0, 1.2, .16], [0, 6.0, .16], .025, M.std('#2a2a30'), 4);
  put(g, G.plane(.34, .5), M.paper(posterTex(2), 'pole2'), 0, 2.1, .175);
  put(g, G.box(.28, .8, .04), M.std('#ffd447', .6), 0, 3.0, .17);
  for (const [dx, dz] of p.wires || []) {
    const len = Math.hypot(dx, dz), n = Math.max(6, Math.round(len / 1.2));
    const px = -dz / len, pz = dx / len;
    for (const off of [-.7, 0, .7]) {
      const pts = [];
      for (let i = 0; i <= n; i++) { const t = i / n; pts.push([dx * t + px * off, 6.8 - 4 * .75 * t * (1 - t), dz * t + pz * off]); }
      for (let i = 0; i < n; i++) rod(g, pts[i], pts[i + 1], .014, M.std('#15161a', .7), 3);
    }
  }
}
function streetLamp(g, o) {
  const warm = o.lightColor || '#ffd9a0';
  blobShadow(g, .7, .7, 0, 0, .45);
  C(g, .16, .4, M.metal('#3c434b', .5), 0, 0, 0, 10, .2);
  C(g, .07, 4.1, M.metal('#4f5862', .45), 0, .4, 0, 10, .09);
  rod(g, [0, 4.4, 0], [0, 4.6, .45], .05, M.metal('#4f5862', .45), 8);
  rod(g, [0, 4.6, .45], [0, 4.5, 1.0], .05, M.metal('#4f5862', .45), 8);
  B(g, .38, .14, .62, M.metal('#3b424a', .5), 0, 4.36, 1.05, .05);
  Bx(g, .28, .02, .5, M.neon(warm, 3), 0, 4.34, 1.05);
  addLight(g, 0, 4.0, 1.05, warm, 1.6, 10);
  decalGlow(g, warm, 2.6, 0, 1.05, .45);
}
function parkLight(g, o) {
  const c = o.lightColor || o.accentColor || '#9ef7e8';
  blobShadow(g, .6, .6, 0, 0, .45);
  C(g, .16, .3, M.tex('stone', '#9a958c'), 0, 0, 0, 8, .2);
  C(g, .05, 1.6, M.metal('#2f3a40', .5), 0, .3, 0, 8);
  B(g, .34, .06, .34, M.metal('#2f3a40'), 0, 1.9, 0, .02);
  put(g, G.rbox(.28, .4, .28, .05), M.neon(c, 1.9), 0, 2.16, 0);
  put(g, G.cone(.28, .22, 4), M.metal('#2f3a40'), 0, 2.46, 0, 0, PI / 4);
  addLight(g, 0, 2.1, 0, c, 1.0, 6.5);
  decalGlow(g, c, 1.9, 0, 0, .45);
}
function trafficLight(g, o) {
  blobShadow(g, .7, .7, 0, 0, .45);
  C(g, .09, 4.0, M.metal('#5a6470', .45), 0, 0, 0, 10, .11);
  Bx(g, .1, .1, 2.3, M.metal('#5a6470', .45), 0, 3.85, 1.15);
  B(g, .34, .95, .3, M.std('#2a3038', .5), 0, 3.0, 2.2, .04);
  const cols = ['#ff3a3a', '#ffcf3a', '#3aff7a'], on = 2;
  cols.forEach((c, i) => { put(g, G.circle(.1, 14), i === on ? M.neon(c, 3) : M.std(shade(c, -.7), .4), 0, 3.78 - i * .29, 2.36); put(g, G.cyl(.14, .14, .08, 12, true, 0, PI), M.std('#1a1d22'), 0, 3.84 - i * .29, 2.39, PI / 2); });
  B(g, .3, .55, .22, M.std('#2a3038', .5), 0, 2.2, .18, .03);
  put(g, G.plane(.2, .2), M.neon('#3aff7a', 2.4), 0, 2.55, .295);
  put(g, G.plane(.2, .2), M.std('#5a1a1a', .5), 0, 2.32, .295);
  decalGlow(g, '#3aff7a', 1.0, 0, 2.6, .25);
}
function planter(g, o, r) {
  blobShadow(g, 1.7, .9, 0, 0, .5);
  B(g, 1.4, .55, .62, M.tex('concrete', o.color && o.color !== '#909090' ? o.color : '#8a8690', .85), 0, 0, 0, .05);
  Bx(g, 1.28, .03, .5, M.std('#3a2a20', .95), 0, .53, 0);
  const leaf = ['#3f8f55', '#2f7a48', '#58a868'];
  for (let i = 0; i < 3; i++) put(g, G.blob(.32 + r() * .1, i, .25, 1), M.std(leaf[i], .9), -.42 + i * .42, .78 + r() * .1, 0);
  for (let i = 0; i < 6; i++) put(g, G.sph(.06, 6, 4), M.std(['#ff7ab8', '#ffd447', '#ffffff'][i % 3], .6), -.55 + r() * 1.1, .95 + r() * .15, -.2 + r() * .4);
}
function crateStack(g, o, r) {
  blobShadow(g, 1.8, 1.4, 0, 0, .5);
  const wood = M.tex('wood', o.color && o.color !== '#909090' ? o.color : '#c99a62', .8), dark = M.std('#6b4a2a', .8);
  const crate = (x, y, z, ry = 0) => {
    const c = new THREE.Group(); c.position.set(x, y, z); c.rotation.y = ry; g.add(c);
    B(c, .7, .5, .55, wood, 0, 0, 0, .02);
    for (const yy of [.02, .44]) Bx(c, .72, .06, .57, dark, 0, yy, 0);
    for (const s of [-1, 1]) Bx(c, .06, .5, .57, dark, s * .33, 0, 0);
  };
  crate(-.38, 0, 0, r() * .2); crate(.38, 0, .05, -r() * .2); crate(0, .5, .02, r() * .4);
  const box = M.std('#c9a070', .9);
  B(g, .5, .38, .42, box, .55, 0, .55, .02); Bx(g, .52, .02, .08, M.std('#d8c8a0', .6), .55, .38, .55);
  B(g, .5, .36, .5, M.std(['#2f6fd8', '#e8453c', '#ffd447'][Math.floor(r() * 3)], .5), -.55, 0, .55, .04);
  for (let i = 0; i < 5; i++) put(g, G.sph(.07, 8, 6), M.std(['#ff7a2a', '#ffd447', '#8fd14f'][i % 3], .5), -.7 + (i % 3) * .14, .4, .45 + Math.floor(i / 3) * .14);
}
function goodsRack(g, o, r) {
  blobShadow(g, 1.8, 1.1, 0, 0, .5);
  const wood = M.tex('wood', '#b98a5a', .7);
  for (let t = 0; t < 3; t++) {
    B(g, 1.5, .08, .32, wood, 0, .35 + t * .38, .25 - t * .26, .02);
    for (let i = 0; i < 9; i++) put(g, G.sph(.075, 8, 6), M.std(['#ff5a3a', '#ffd447', '#8fd14f', '#ff9a2a', '#c94aff'][(i + t * 2) % 5], .5), -.62 + i * .155, .5 + t * .38, .25 - t * .26);
    put(g, G.plane(.16, .09), M.std('#ffffff', .6), -.5 + t * .4, .38 + t * .38, .42 - t * .26);
  }
  for (const s of [-1, 1]) Bx(g, .06, 1.2, .9, wood, s * .75, 0, 0);
  addLight(g, 0, 1.4, .8, '#ffd9a0', .4, 3);
}
function powerBox(g, o, r) {
  blobShadow(g, 1, .7, 0, 0, .5);
  B(g, .9, 1.25, .5, M.std('#8f989e', .45, .35), 0, 0, 0, .04);
  Bx(g, .94, .06, .54, M.std('#6a7278', .5, .3), 0, 1.25, 0);
  Bx(g, .5, .25, .02, M.tex('shutter', '#9aa1a8'), 0, .8, .255);
  put(g, G.plane(.3, .42), M.paper(posterTex(Math.floor(r() * 8)), 'pb' + Math.floor(r() * 8)), -.2, .45, .256, 0, 0, .08);
  put(g, G.box(.12, .12, .02), M.std('#ffd447', .5), .3, 1.05, .26);
}
function busStop(g, o) {
  blobShadow(g, 3.6, 1.6, 0, 0, .5);
  const metal = M.metal('#4a5560', .4);
  for (const x of [-1.5, 1.5]) for (const z of [-.5, .5]) C(g, .05, 2.4, metal, x, 0, z, 8);
  B(g, 3.4, .1, 1.5, M.metal('#3b444e', .45), 0, 2.4, 0, .04);
  Bx(g, 3.4, .04, .05, M.neon('#7cf0ff', 2.4), 0, 2.38, .76);
  put(g, G.plane(2.9, 1.6), M.glass('#2a3d55'), .1, 1.25, -.5);
  B(g, .9, 1.7, .14, M.std('#2a2f36', .5), -1.0, .3, -.48, .03);
  put(g, G.plane(.76, 1.5), M.lit(posterTex(4), 'busad', 1.1), -1.0, 1.15, -.405);
  Bx(g, 1.6, .06, .4, M.tex('wood', '#b07a4a', .6), .6, .5, -.25);
  for (const x of [0, 1.2]) Bx(g, .05, .5, .3, metal, x, 0, -.25);
  C(g, .04, 2.9, metal, 1.75, 0, .7, 8);
  B(g, .5, .5, .06, M.std('#1f6fd8', .4), 1.75, 2.5, .7, .03);
  neonPlane(g, '公車', '#ffffff', .22, 1.75, 2.75, .74, 0, { k: 1.8 });
  addLight(g, 0, 2.2, .3, '#cfefff', .7, 5);
  decalGlow(g, '#9fdcff', 2.0, 0, .2, .35);
}

/* ------------------------------------------------------------------ park */
function tree(g, o, r) {
  const p = o.params || {}, h = p.height || 3.4 + r() * 1.3, leaf = p.leafColors || [o.color && o.color !== '#909090' ? o.color : '#3f8f5a', '#2f7448', '#5aae6a'];
  g.userData.batch = 'self'; g.userData.occluder = true; g.userData.kind = 'tree';
  blobShadow(g, 2.6, 2.6, 0, 0, .5);
  C(g, .13, h * .6, M.tex('wood', '#7a5236', .9), 0, 0, 0, 8, .2);
  for (let i = 0; i < 4; i++) C(g, .05, .3, M.tex('wood', '#6a4630'), Math.cos(i * 1.6) * .2, 0, Math.sin(i * 1.6) * .2, 6, .09);
  rod(g, [0, h * .45, 0], [.55, h * .7, .2], .07, M.tex('wood', '#7a5236', .9), 6);
  rod(g, [0, h * .5, 0], [-.45, h * .75, -.25], .06, M.tex('wood', '#7a5236', .9), 6);
  const blobs = [[0, h * .78, 0, 1.15], [.6, h * .7, .3, .8], [-.55, h * .72, -.2, .85], [.1, h * .98, -.1, .8], [-.2, h * .62, .55, .7]];
  const yaw = r() * 6, cy = Math.cos(yaw), sy = Math.sin(yaw);
  blobs.forEach(([x, y, z, s], i) => put(g, G.blob(s, (i + Math.floor(r() * 4)) % 5, .2, 2), M.std(leaf[i % leaf.length], .88), x * cy + z * sy, y, z * cy - x * sy, 0, r() * 6));
  if (p.fairyLights) {
    const c = p.fairyColor || '#fff0a8';
    for (let i = 0; i < 14; i++) { const a = r() * PI * 2, y = h * (.6 + r() * .4), rr = .9 + r() * .3; put(g, G.sph(.045, 6, 4), M.neon(c, 3), Math.cos(a) * rr, y, Math.sin(a) * rr); }
    addLight(g, 0, h * .7, 0, c, .6, 5);
  }
}
function bush(g, o, r) {
  blobShadow(g, 1.5, 1.5, 0, 0, .45);
  const leaf = [o.color && o.color !== '#909090' ? o.color : '#3d8a52', '#2c6e42', '#58a868'];
  for (let i = 0; i < 3; i++) put(g, G.blob(.45 + r() * .2, i + 1, .25, 1), M.std(leaf[i], .9), -.3 + i * .3, .35 + r() * .15, -.15 + r() * .3);
  if (r() < .6) for (let i = 0; i < 6; i++) put(g, G.sph(.05, 6, 4), M.std(['#ff8acb', '#fff3a8', '#ffffff'][i % 3], .5), -.5 + r(), .55 + r() * .3, -.35 + r() * .7);
}
function hedge(g, o, r) {
  const L = o.params?.length || 4;
  blobShadow(g, L + .3, 1.2, 0, 0, .45);
  B(g, L, .2, .8, M.tex('stone', '#8a857c'), 0, 0, 0, .04);
  B(g, L - .1, .75, .7, M.tex('leaf', '#ffffff', .95), 0, .2, 0, .2);
  for (let x = -L / 2 + .4; x < L / 2 - .2; x += .7) put(g, G.blob(.32, Math.floor(r() * 4), .25, 1), M.std(['#2f6a45', '#3d8452'][Math.floor(r() * 2)], .9), x, .95, (r() - .5) * .2);
}
function bench(g, o) {
  blobShadow(g, 2.0, .9, 0, 0, .5);
  const wood = M.tex('wood', o.color && o.color !== '#909090' ? o.color : '#b07a4a', .65), iron = M.metal('#2f353c', .5);
  for (const x of [-.75, .75]) { Bx(g, .08, .45, .55, iron, x, 0, 0); Bx(g, .08, .5, .08, iron, x, .45, -.25); Bx(g, .08, .06, .5, iron, x, .62, .02); }
  for (let i = 0; i < 3; i++) B(g, 1.8, .05, .15, wood, 0, .45, -.18 + i * .18, .015);
  for (let i = 0; i < 2; i++) put(g, G.rbox(1.8, .14, .04, .015), wood, 0, .7 + i * .18, -.28, -.15);
}
function rock(g, o, r) {
  blobShadow(g, 1.4, 1.2, 0, 0, .45);
  const m = put(g, G.blob(.55, Math.floor(r() * 5), .35, 1), M.tex('stone', o.color && o.color !== '#909090' ? o.color : '#9a9894', .9), 0, .32, 0, 0, r() * 6);
  m.scale.set(1.15, .75, 1);
  put(g, G.blob(.3, 2, .3, 1), M.tex('stone', '#8a8884', .9), .5, .15, .3, 0, 1).scale.set(1, .7, 1);
  put(g, G.blob(.42, 3, .25, 1), M.std('#4f8a4a', .95), 0, .55, 0).scale.set(1, .22, .9);
}
function flowerbed(g, o, r) {
  const c = o.accentColor || '#ff8ecf';
  blobShadow(g, 2.3, 1.7, 0, 0, .45);
  const stone = M.tex('stone', '#a8a296', .85);
  Bx(g, 2.0, .3, .14, stone, 0, 0, .68); Bx(g, 2.0, .3, .14, stone, 0, 0, -.68); Bx(g, .14, .3, 1.22, stone, .93, 0, 0); Bx(g, .14, .3, 1.22, stone, -.93, 0, 0);
  Bx(g, 1.76, .24, 1.24, M.std('#3a2a20', .95), 0, 0, 0);
  for (let i = 0; i < 7; i++) put(g, G.blob(.2 + r() * .1, i % 4, .25, 1), M.std(['#3f8f55', '#2f7a48'][i % 2], .9), -.7 + r() * 1.4, .3, -.45 + r() * .9);
  const cols = [c, '#ffd447', '#ffffff', '#b98aff', '#ff6a8a'];
  for (let i = 0; i < 22; i++) { const x = -.75 + r() * 1.5, z = -.5 + r(); rod(g, [x, .25, z], [x, .45 + r() * .1, z], .008, M.std('#2f7a48')); put(g, G.sph(.055, 6, 4), M.std(cols[i % cols.length], .5), x, .5 + r() * .08, z); }
  decalGlow(g, c, 1.2, 0, 0, .12);
}
function fountain(g, o) {
  const c = o.lightColor || '#5ed2ff';
  blobShadow(g, 5.2, 5.2, 0, 0, .4);
  const stone = M.tex('stone', '#b8b2a8', .75);
  put(g, G.lathe('basin', [[0, 0], [2.3, 0], [2.4, .08], [2.4, .52], [2.25, .58], [2.1, .55], [2.1, .2], [0, .2]], 40), stone, 0, 0, 0);
  put(g, G.circle(2.1, 40), M.water(), 0, .42, 0, -PI / 2);
  put(g, G.lathe('col', [[0, 0], [.42, 0], [.42, .15], [.28, .25], [.22, 1.2], [.3, 1.3], [0, 1.3]], 18), stone, 0, .2, 0);
  put(g, G.lathe('bowl', [[0, 0], [.3, 0], [1.05, .3], [1.12, .45], [1.0, .45], [.35, .2], [0, .2]], 28), stone, 0, 1.45, 0);
  put(g, G.circle(.98, 28), M.water(), 0, 1.86, 0, -PI / 2);
  put(g, G.lathe('top', [[0, 0], [.14, 0], [.1, .4], [.18, .5], [0, .55]], 12), stone, 0, 1.85, 0);
  const spray = cm2(c);
  put(g, G.cone(.5, 1.1, 16), spray, 0, 2.6, 0, PI);
  for (let i = 0; i < 8; i++) { const a = i * PI / 4; put(g, G.cyl(.02, .06, .9, 6, true), spray, Math.cos(a) * 1.3, .85, Math.sin(a) * 1.3, Math.sin(a) * .5, 0, -Math.cos(a) * .5); }
  for (let i = 0; i < 6; i++) { const a = i * PI / 3 + .3; put(g, G.sph(.07, 8, 6), M.neon(c, 3), Math.cos(a) * 1.9, .46, Math.sin(a) * 1.9); }
  addLight(g, 0, 1.4, 0, c, 1.6, 9);
  decalGlow(g, c, 3.8, 0, 0, .35);
}
const sprayMats = new Map();
function cm2(c) { if (!sprayMats.has(c)) sprayMats.set(c, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(.7), transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); return sprayMats.get(c); }
function gazebo(g, o) {
  const accent = o.accentColor || '#7dffc3', warm = o.lightColor || '#ffcf7a';
  g.userData.batch = 'self'; g.userData.occluder = true; g.userData.kind = 'gazebo';
  blobShadow(g, 5, 5, 0, 0, .4);
  B(g, 4.4, .05, 4.4, M.tex('stone', '#a8a296', .8), 0, 0, 0, .02);   // 貼地的石板（不墊高：人走上去不會陷進去）
  Bx(g, 4.0, .02, 4.0, M.tex('wood', '#b07a4a', .6), 0, .055, 0);
  for (const x of [-1.85, 1.85]) for (const z of [-1.85, 1.85]) { C(g, .13, 2.95, M.std('#b8322e', .5), x, .05, z, 10); B(g, .36, .2, .36, M.tex('stone', '#8a857c'), x, .05, z, .03); }
  for (const s of [-1, 1]) { Bx(g, 3.9, .18, .16, M.std('#8a2522', .5), 0, 2.8, s * 1.85); Bx(g, .16, .18, 3.9, M.std('#8a2522', .5), s * 1.85, 2.8, 0); }
  put(g, G.cone(3.5, 1.4, 4), M.std('#2f6a62', .6), 0, 3.66, 0, 0, PI / 4);
  put(g, G.cone(3.55, .12, 4), M.std('#e0c070', .4, .5), 0, 2.98, 0, 0, PI / 4);
  C(g, .1, .4, M.std('#e0c070', .3, .6), 0, 4.3, 0, 8); put(g, G.sph(.16, 10, 8), M.std('#e0c070', .3, .6), 0, 4.75, 0);
  for (const x of [-1.85, 1.85]) for (const z of [-1.85, 1.85]) { put(g, G.sph(.2, 12, 8), M.neon('#ff4a3a', 1.4), x * .9, 2.35, z * .9, 0, 0, 0, 1, 1.25, 1); rod(g, [x * .9, 2.8, z * .9], [x * .9, 2.6, z * .9], .01, M.std('#222')); }
  for (const s of [-1, 1]) { Bx(g, 2.4, .08, .45, M.tex('wood', '#9a6a40', .6), 0, .75, s * 1.5); Bx(g, .1, .7, .4, M.std('#6b3f22'), -1, .05, s * 1.5); Bx(g, .1, .7, .4, M.std('#6b3f22'), 1, .05, s * 1.5); }
  put(g, G.ring(1.2, 1.3, 40), M.neon(accent, 2), 0, .075, 0, -PI / 2);
  addLight(g, 0, 2.2, 0, warm, 1.4, 8);
  decalGlow(g, warm, 3.2, 0, 0, .4);
}
function pond(g, o, r) {
  const c = o.accentColor || '#7dffc3';
  put(g, G.circle(1, 36), M.std('#0c1a22', .9), 0, .03, 0, -PI / 2, 0, 0, 3.75, 3.0, 1);
  put(g, G.circle(1, 36), M.water(), 0, .12, 0, -PI / 2, 0, 0, 3.6, 2.85, 1);
  for (let i = 0; i < 26; i++) {
    const a = i / 26 * PI * 2, rx = 3.75, rz = 3.0;
    put(g, G.blob(.35 + r() * .2, i % 5, .35, 1), M.tex('stone', ['#9a9894', '#8a8884', '#aaa49a'][i % 3], .9), Math.cos(a) * rx, .12, Math.sin(a) * rz, 0, r() * 6).scale.set(1.2, .6, 1);
  }
  for (let i = 0; i < 9; i++) {
    const a = r() * PI * 2, d = r() * .75, x = Math.cos(a) * 3 * d, z = Math.sin(a) * 2.3 * d;
    put(g, G.circle(.28, 12), M.std('#3f8f55', .6), x, .14, z, -PI / 2, 0, r() * 6);
    if (i % 2 === 0) { put(g, G.sph(.1, 8, 6), M.neon(i % 4 ? '#ff8ad8' : '#ffffff', 2), x + .05, .2, z, 0, 0, 0, 1, .6, 1); }
  }
  addLight(g, 0, 1.2, 0, c, 1.1, 8);
  decalGlow(g, c, 3.6, 0, 0, .3, .16);
}
function stoneLantern(g, o) {
  const warm = o.lightColor || '#ffcf7a', st = M.tex('stone', '#a8a296', .85);
  blobShadow(g, .8, .8, 0, 0, .45);
  B(g, .6, .14, .6, st, 0, 0, 0, .04); C(g, .12, .55, st, 0, .14, 0, 8, .15);
  B(g, .5, .1, .5, st, 0, .69, 0, .03);
  B(g, .38, .36, .38, st, 0, .79, 0, .03);
  for (const s of [1, -1]) put(g, G.plane(.2, .2), M.neon(warm, 2.2), 0, .97, s * .195, 0, s > 0 ? 0 : PI);
  put(g, G.cone(.48, .3, 4), st, 0, 1.3, 0, 0, PI / 4);
  put(g, G.sph(.08, 8, 6), st, 0, 1.47, 0);
  addLight(g, 0, 1.0, 0, warm, .6, 4);
  decalGlow(g, warm, 1.2, 0, 0, .3);
}

/* ------------------------------------------------------------------ legacy classroom */
function desk(g, o) { blobShadow(g, 1.9, 1.1, 0, 0, .45); B(g, 1.65, .08, .9, M.tex('wood', o.color || '#a67443', .6), 0, .8, 0, .02); for (const x of [-.72, .72]) for (const z of [-.35, .35]) Bx(g, .06, .8, .06, M.metal('#5a6068'), x, 0, z); }
function chair(g, o) { blobShadow(g, .8, .8, 0, 0, .45); B(g, .6, .07, .6, M.tex('wood', o.color || '#896847', .6), 0, .42, 0, .02); B(g, .6, .4, .06, M.tex('wood', o.color || '#896847', .6), 0, .5, -.27, .02); for (const x of [-.25, .25]) for (const z of [-.25, .25]) Bx(g, .05, .42, .05, M.metal('#5a6068'), x, 0, z); }
function blackboard(g, o) { B(g, 2.8, 1.5, .1, M.std(o.color || '#285743', .8), 0, .35, 0, .02); Bx(g, 2.95, .08, .2, M.tex('wood', '#b6946e'), 0, .3, .05); for (const x of [-1.3, 1.3]) Bx(g, .06, .35, .06, M.metal('#5a6068'), x, 0, 0); }

const BUILDERS = { stall, food_cart: foodCart, table_set: tableSet, lantern, lantern_string: lanternString, signboard, a_frame: aFrame, vending_machine: vending, traffic_cone: cone, trash_bin: trashBin, scooter, van, utility_pole: utilityPole, street_lamp: streetLamp, park_light: parkLight, traffic_light: trafficLight, planter, crate_stack: crateStack, goods_rack: goodsRack, power_box: powerBox, bus_stop: busStop, tree, bush, hedge, bench, rock, flowerbed, fountain, gazebo, pond, stone_lantern: stoneLantern, desk, chair, blackboard };
export const PROP_TYPES = Object.keys(BUILDERS);

export function createAsset(o = {}) {
  let g;
  try {
    if (o.type === 'building' || o.type === 'shop') g = createBuilding(o);
    else {
      g = new THREE.Group(); g.userData = { lights: [], anims: [], batch: 'chunk' };
      const fn = BUILDERS[o.type];
      if (!fn) throw Error('unknown asset type ' + o.type);
      fn(g, o, makeRng(hashStr(o.id || o.type) + 7));
    }
  } catch (err) {
    console.warn('[asset-factory] fallback for', o.type, err);
    g = new THREE.Group(); g.userData = { lights: [], anims: [], batch: 'chunk' };
    crateStack(g, o, makeRng(1));
  }
  g.userData.id = o.id;
  // 可以被打壞的東西要各自獨立繪製，才能單獨壓扁倒下（見 systems/BuildingSystem.js）
  if (o.type in DESTRUCTIBLE && g.userData.batch !== 'self' && g.userData.batch !== 'none') g.userData.batch = 'self';
  if (o.position) g.position.set(...o.position);
  g.rotation.y = o.rotation || 0;
  return g;
}
export { BUILDING_PRESETS, acUnit, plantPot };
