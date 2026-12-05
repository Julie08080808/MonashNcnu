// Parametric stylized buildings: every building is assembled from dozens of beveled parts
// (arcade storefront, lit interiors, awnings, cornices, window frames, iron grilles, AC units,
// pipes, roof gear, neon blade signs) and fully driven by a parameter object.
import * as THREE from 'three';
import { G, M, put, B, Bx, C, rod, decalGlow, addLight, neonPlane, boxSignPlane, windowPlane, posterPlane, makeRng, hashStr, shade } from './materials.js';

export const BUILDING_PRESETS = {
  apartment: { wallMaterial: 'plaster', wallColor: '#c9c2d6', groundColor: '#4b4f63', trimColor: '#e4dfe8', frameColor: '#3a4350', floors: [3, 5], interior: 'dark', signType: 'none', awning: 'none', windows: ['warm', 'warm', 'cool', 'dark', 'tv', 'dark'], balcony: .5, grille: .5, ac: .45, lightColor: '#ffc982', neonColor: '#7cd8ff', shutter: true },
  brick: { wallMaterial: 'brick', wallColor: '#b5675a', groundColor: '#3d3238', trimColor: '#d9cfc4', frameColor: '#2b2a30', floors: [2, 4], interior: 'cafe', signType: 'neon', signText: '咖啡', neonColor: '#ffb347', awning: 'canopy', windows: ['warm', 'warm', 'dark', 'pink'], grille: .3, ac: .4, lightColor: '#ffb867' },
  noodle: { wallMaterial: 'wallTiles', wallColor: '#e3d6c2', groundColor: '#7a2f35', trimColor: '#c8b39d', frameColor: '#38231f', floors: [2, 4], interior: 'restaurant', signType: 'box', signText: '牛肉麵', signBg: '#ffd84a', signFg: '#c4242f', awning: 'stripe', awningColors: ['#d9424f', '#f6e9da'], blade: '麵館', bladeColor: '#ff4f8b', neonColor: '#ff4f8b', windows: ['warm', 'dark', 'warm', 'tv'], grille: .6, ac: .55, lightColor: '#ffb062' },
  tea: { wallMaterial: 'plaster', wallColor: '#8fd3c7', groundColor: '#2f5f63', trimColor: '#eaf6f2', frameColor: '#244046', floors: [2, 3], interior: 'tea', signType: 'neon', signText: '珍珠奶茶', neonColor: '#5ff2ff', awning: 'stripe', awningColors: ['#2fb5a5', '#f2fff9'], blade: '茶', bladeColor: '#5ff2ff', windows: ['warm', 'pink', 'dark'], grille: .4, ac: .5, lightColor: '#ffd28a' },
  chicken: { wallMaterial: 'wallTiles', wallColor: '#f0c27a', groundColor: '#6a2b1f', trimColor: '#fff0d6', frameColor: '#3d2215', floors: [2, 3], interior: 'restaurant', signType: 'box', signText: '炸雞排', signBg: '#ff5a2a', signFg: '#fff4c2', awning: 'stripe', awningColors: ['#ff8a2a', '#fff2dc'], blade: '雞排', bladeColor: '#ffd447', neonColor: '#ffd447', windows: ['warm', 'dark', 'warm'], grille: .5, ac: .5, lightColor: '#ffae55' },
  pharmacy: { wallMaterial: 'wallTiles', wallColor: '#d7e4dc', groundColor: '#e8f2ec', trimColor: '#ffffff', frameColor: '#2c4a3c', floors: [2, 4], interior: 'pharmacy', signType: 'box', signText: '藥局', signBg: '#ffffff', signFg: '#13a05a', awning: 'canopy', blade: '藥局', bladeColor: '#3dff9a', neonColor: '#3dff9a', windows: ['cool', 'dark', 'warm'], grille: .5, ac: .5, lightColor: '#d8fff0' },
  hotel: { wallMaterial: 'plaster', wallColor: '#e6c7a6', groundColor: '#5d3a2e', trimColor: '#f3e4d2', frameColor: '#3a2a22', floors: [4, 5], interior: 'hotel', signType: 'box', signText: '旅館', signBg: '#ffd23f', signFg: '#e0452b', awning: 'canopy', blade: 'HOTEL', bladeColor: '#ff5fc8', neonColor: '#ff5fc8', windows: ['warm', 'pink', 'dark', 'warm', 'cool'], grille: .2, ac: .6, roofSign: '旅館', lightColor: '#ffc074' },
  convenience: { wallMaterial: 'siding', wallColor: '#eef1f4', groundColor: '#f6f8fa', trimColor: '#ffffff', frameColor: '#cfd6dd', floors: [2, 3], interior: 'shelves', signType: 'band', signText: '24H 便利商店', bandColors: ['#1fb36b', '#ff8a1f', '#e8343c'], awning: 'none', windows: ['cool', 'warm', 'dark'], grille: .3, ac: .5, lightColor: '#eaf6ff', neonColor: '#7cf0ff', wideGlass: true },
  karaoke: { wallMaterial: 'siding', wallColor: '#3b2f5c', groundColor: '#1f1733', trimColor: '#6b5aa6', frameColor: '#1a1428', floors: [3, 4], interior: 'karaoke', signType: 'neon', signText: 'KTV', neonColor: '#c77dff', awning: 'canopy', blade: '歡唱', bladeColor: '#ff5fd2', windows: ['pink', 'pink', 'dark', 'tv'], grille: .1, ac: .4, lightColor: '#ff8be6' },
  laundry: { wallMaterial: 'plaster', wallColor: '#b9d3ea', groundColor: '#e8f1f8', trimColor: '#ffffff', frameColor: '#4b5e70', floors: [2, 3], interior: 'laundry', signType: 'neon', signText: '自助洗衣', neonColor: '#ff7ad9', awning: 'stripe', awningColors: ['#4d8fd6', '#ffffff'], windows: ['cool', 'dark', 'warm'], grille: .5, ac: .5, lightColor: '#e2f2ff' },
  snack: { wallMaterial: 'wallTiles', wallColor: '#cfd8e8', groundColor: '#41314a', trimColor: '#eef0f6', frameColor: '#2a2230', floors: [2, 3], interior: 'restaurant', signType: 'box', signText: '滷味', signBg: '#2b2b2b', signFg: '#ffd447', awning: 'stripe', awningColors: ['#8e44ad', '#f3e9ff'], blade: '小吃', bladeColor: '#ffd447', neonColor: '#b56bff', windows: ['warm', 'dark', 'tv'], grille: .6, ac: .6, lightColor: '#ffbf6e' },
};
export const BUILDING_VARIANTS = Object.keys(BUILDING_PRESETS);

const GF = 2.5, UF = 2.05, OV = .6;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

// ------------------------------------------------------------------ shared small parts
export function acUnit(p, x, y, z, ry = 0, color = '#e9ebe6') {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; p.add(g);
  B(g, .72, .48, .32, M.std(color, .55), 0, 0, .18, .04);
  put(g, G.cyl(.17, .17, .03, 16), M.std('#2b2f36', .6), -.1, .24, .35, Math.PI / 2);
  put(g, G.torus(.17, .018, 4, 16), M.metal('#8a9098'), -.1, .24, .365);
  Bx(g, .02, .3, .02, M.metal('#8a9098'), -.1, .09, .366);
  Bx(g, .16, .3, .02, M.std('#c9ccc6', .6), .22, .09, .345);
  Bx(g, .05, .05, .4, M.metal('#6d737a'), -.28, -.06, .18);
  Bx(g, .05, .05, .4, M.metal('#6d737a'), .28, -.06, .18);
  return g;
}
export function plantPot(p, x, y, z, s = 1, color = '#b56a46', leafColor = '#3f8f55') {
  C(p, .13 * s, .2 * s, M.std(color, .8), x, y, z, 10, .1 * s);
  put(p, G.blob(.2 * s, 1, .25, 1), M.std(leafColor, .9), x, y + .3 * s, z);
}
function waterTank(g, x, z, rand, H) {
  const blue = rand() < .5;
  for (const [dx, dz] of [[-.32, -.32], [.32, -.32], [-.32, .32], [.32, .32]]) Bx(g, .06, .55, .06, M.metal('#6d737a'), x + dx, H, z + dz);
  Bx(g, .9, .05, .9, M.metal('#6d737a'), x, H + .55, z);
  C(g, .46, .9, blue ? M.std('#3f7fd0', .45, .2) : M.metal('#cfd5da', .28), x, H + .6, z, 16);
  put(g, G.sph(.46, 16, 6), blue ? M.std('#3f7fd0', .45, .2) : M.metal('#cfd5da', .28), x, H + 1.5, z, 0, 0, 0, 1, .3, 1);
  rod(g, [x + .46, H + .9, z], [x + .46, H + .05, z + .5], .03, M.metal('#8a9098'));
}
function roofAC(g, x, z, H) {
  B(g, .95, .7, .7, M.std('#dfe2dc', .5), x, H, z, .04);
  put(g, G.cyl(.25, .25, .04, 16), M.std('#2b2f36'), x, H + .71, z);
  put(g, G.torus(.25, .02, 4, 16), M.metal('#8a9098'), x, H + .73, z, Math.PI / 2);
}
function stairHut(g, x, z, H, wallM, trimM) {
  B(g, 1.6, 1.7, 1.5, wallM, x, H, z, .06);
  Bx(g, 1.75, .12, 1.65, trimM, x, H + 1.7, z);
  Bx(g, .72, 1.35, .05, M.metal('#56606a', .5), x, H, z + .76);
}
function ventPipes(g, x, z, H) {
  C(g, .08, .8, M.metal('#9aa2aa'), x, H, z, 8);
  put(g, G.cyl(.13, .09, .12, 8), M.metal('#9aa2aa'), x, H + .86, z);
  C(g, .06, .55, M.metal('#9aa2aa'), x + .3, H, z + .2, 8);
}
function dish(g, x, z, H) {
  Bx(g, .05, .5, .05, M.metal('#888'), x, H, z);
  put(g, G.sph(.32, 14, 6), M.std('#e7e9ec', .5), x, H + .62, z + .08, -1.1, 0, 0, 1, .35, 1);
}

// window unit facing +z, origin at wall surface, y = sill height
function windowUnit(P, rand, kind, w = .95, h = 1.15) {
  const g = new THREE.Group();
  const frameM = M.std(P.frameColor, .45, .4), trimM = M.tex('concrete', P.trimColor, .7);
  put(g, windowPlane(w, h, kind), M.window(), 0, h / 2, .015);
  Bx(g, w + .12, .07, .1, frameM, 0, h, .03);
  Bx(g, w + .12, .07, .1, frameM, 0, -.04, .03);
  Bx(g, .07, h, .1, frameM, -w / 2 - .02, 0, .03);
  Bx(g, .07, h, .1, frameM, w / 2 + .02, 0, .03);
  Bx(g, .035, h, .05, frameM, 0, 0, .03);
  Bx(g, w + .3, .08, .22, trimM, 0, -.12, .09);
  if (rand() < P.grille) {
    const gm = M.metal(P.grilleColor || '#5e6a72', .5);
    for (let i = 0; i <= 4; i++) Bx(g, .025, h + .1, .025, gm, -w / 2 + i * w / 4, -.05, .24);
    for (const yy of [.05, h * .5, h + .02]) Bx(g, w + .08, .025, .025, gm, 0, yy, .24);
    Bx(g, .025, .025, .26, gm, -w / 2, h + .02, .12); Bx(g, .025, .025, .26, gm, w / 2, h + .02, .12);
    const hood = put(g, G.box(w + .2, .03, .34), M.std('#5aa0c8', .5), 0, h + .16, .16, .22);
    hood.userData.part = 'hood';
    if (rand() < .5) plantPot(g, -w / 4, -.06, .2, .8);
  } else if (rand() < .35) {
    plantPot(g, w / 3, -.06, .12, .75, '#c27b54', '#4ea35a');
  }
  return g;
}
function placeOn(parent, obj, face, W, D, along, y) {
  // face: 0 front(+z) 1 right(+x) 2 back(-z) 3 left(-x); along = offset along the face
  const s = [[along, D / 2, 0], [W / 2, -along, Math.PI / 2], [-along, -D / 2, Math.PI], [-W / 2, along, -Math.PI / 2]][face];
  obj.position.set(s[0], y, s[1]); obj.rotation.y = s[2]; parent.add(obj); return obj;
}

// ------------------------------------------------------------------ building
export function createBuilding(o = {}) {
  const params = o.params || {};
  const preset = BUILDING_PRESETS[params.variant || o.variant] || BUILDING_PRESETS.apartment;
  const P = { ...preset, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)) };
  if (o.color && !params.wallColor && o.type === 'building') P.wallColor = o.color;
  const rand = makeRng(P.seed ?? hashStr(o.id || JSON.stringify(P)));
  const W = clamp(+P.width || 6, 3, 14), D = clamp(+P.depth || 7, 3, 12);
  const floors = clamp(Math.round(Array.isArray(P.floors) ? P.floors[0] + rand() * (P.floors[1] - P.floors[0] + .999) : +P.floors || 3), 1, 7);
  const H = GF + (floors - 1) * UF + (floors === 1 ? .8 : 0);

  const g = new THREE.Group();
  g.userData = { lights: [], anims: [], batch: 'self', occluder: true, kind: 'building', height: H };

  const wallM = M.tex(P.wallMaterial || 'plaster', P.wallColor, .85);
  const trimM = M.tex('concrete', P.trimColor, .7);
  const gfM = M.std(P.groundColor, .55, .15);
  const frameM = M.std(P.frameColor, .4, .5);
  const darkM = M.std('#1c1d24', .8);
  const metalM = M.metal('#8d959e');
  const zf = D / 2 - OV;

  // ---- shell
  B(g, W + .14, .14, D + .14, M.tex('concrete', '#6d6872', .9), 0, 0, 0, .04);
  B(g, W - .04, GF, D - OV, wallM, 0, 0, -OV / 2, .05);                     // ground floor core (recessed)
  for (const sx of [-1, 1]) B(g, .38, GF, OV + .04, wallM, sx * (W / 2 - .19), 0, D / 2 - OV / 2, .04); // arcade pillars
  if (floors > 1) B(g, W, H - GF, D, wallM, 0, GF, 0, .07); else B(g, W, .8, D, wallM, 0, GF, 0, .06);
  Bx(g, W - .8, .04, OV, M.std('#d9d4cc', .8), 0, GF - .04, D / 2 - OV / 2);  // arcade ceiling
  Bx(g, W * .55, .04, .1, M.neon(P.lightColor, 1.6), 0, GF - .08, D / 2 - OV / 2);
  Bx(g, W - .8, .02, OV - .05, M.tex('paving', '#b8aeb6', .5), 0, .14, D / 2 - OV / 2);

  // ---- storefront
  const SW = W - .8, doorW = P.wideGlass ? 1.3 : 1.0;
  const doorX = clamp(P.doorX ?? (rand() < .5 ? -1 : 1) * (SW / 2 - doorW / 2 - .5) * (rand() < .4 ? 0 : 1), -SW / 2 + doorW / 2, SW / 2 - doorW / 2);
  const low = P.lod === 'low';
  const glassTop = GF - .55, kick = P.wideGlass ? .2 : .42;
  const segs = [[-SW / 2, doorX - doorW / 2], [doorX + doorW / 2, SW / 2]].filter(([a, b]) => b - a > .25);
  const intV = Math.floor(rand() * 3);
  for (const [a, b] of segs) {
    const w = b - a, cx = (a + b) / 2;
    Bx(g, w, kick, .14, gfM, cx, 0, zf + .07);
    put(g, G.plane(+w.toFixed(3), +(glassTop - kick).toFixed(3)), M.interior(P.interior, intV), cx, kick + (glassTop - kick) / 2, zf + .03);
    const n = Math.max(1, Math.round(w / 1.25));
    for (let i = 0; i <= n; i++) Bx(g, .06, glassTop - kick, .08, frameM, a + i * w / n, kick, zf + .06);
  }
  Bx(g, SW, .08, .1, frameM, 0, glassTop, zf + .06);
  Bx(g, SW, .07, .1, frameM, 0, kick - .02, zf + .07);
  // door
  put(g, G.plane(doorW, 2.0), M.interior(P.interior, intV), doorX, 1.0, zf + .02);
  Bx(g, doorW + .1, .08, .1, frameM, doorX, 2.0, zf + .06);
  for (const s of [-1, 1]) Bx(g, .07, 2.0, .1, frameM, doorX + s * doorW / 2, 0, zf + .06);
  Bx(g, .04, .5, .04, metalM, doorX + doorW * .3, .8, zf + .12);
  // transom band with shutter box
  Bx(g, SW, GF - glassTop - .04, .08, P.shutter || rand() < .5 ? M.tex('shutter', '#c3c8ce', .5, .4) : gfM, 0, glassTop + .04, zf + .04);
  // half-open roll-up shutter for some shops
  if (P.shutter && P.interior === 'dark') put(g, G.plane(doorW, 1.2), M.tex('shutter', '#b8bec4', .5, .4), doorX, 1.4, zf + .1);

  // ---- main sign on fascia
  const signY = GF + .45;
  if (P.signType === 'box' && P.signText) {
    const sw = Math.min(W * .82, 1.1 + [...P.signText].length * .62);
    B(g, sw + .14, .86, .22, M.std('#26222c', .6), 0, signY - .43, D / 2 + .11, .03);
    const face = boxSignPlane(g, P.signText, P.signBg, P.signFg, .76, 0, signY, D / 2 + .225, 0);
    face.scale.x = sw / face.userData.size[0];
    addLight(g, 0, signY, D / 2 + 1.2, P.signBg, .5, 6);
  } else if (P.signType === 'neon' && P.signText) {
    const back = Math.min(W * .8, .9 + [...P.signText].length * .55);
    B(g, back, .82, .1, M.std('#1d1828', .7), 0, signY - .41, D / 2 + .05, .03);
    const n = neonPlane(g, P.signText, P.neonColor, .78, 0, signY, D / 2 + .115, 0, { k: 2.4 });
    if (n.userData.size[0] > back) n.scale.setScalar(back / n.userData.size[0]);
    addLight(g, 0, signY, D / 2 + 1.1, P.neonColor, .6, 6.5);
  } else if (P.signType === 'band') {
    const cols = P.bandColors || ['#1fb36b', '#ff8a1f', '#e8343c'];
    cols.forEach((c, i) => Bx(g, W + .02, .14, .06, M.neon(c, 1.6), 0, GF + .05 + i * .16, D / 2 + .03));
    const n = neonPlane(g, P.signText, '#ffffff', .42, 0, GF + .82, D / 2 + .06, 0, { k: 1.6 });
    if (n.userData.size[0] > W * .9) n.scale.setScalar(W * .9 / n.userData.size[0]);
    addLight(g, 0, 1.6, D / 2 + 1.4, P.lightColor, 1.4, 8);
  }
  // neon trim under the fascia
  Bx(g, W - .1, .05, .05, M.neon(P.neonColor || '#ff6fd0', 2.2), 0, GF - .02, D / 2 + .02);

  // ---- awning
  if (P.awning === 'stripe') {
    const [a, b] = P.awningColors || ['#d9424f', '#f4e9dc'];
    const aw = put(g, G.rbox(W - .3, .05, 1.05, .02), M.awning(a, b), 0, GF - .22, D / 2 + .48, .36);
    aw.castShadow = true;
    const n = Math.round((W - .3) / .32);
    for (let i = 0; i < n; i++) put(g, G.cyl(.16, .16, .03, 8, false, -Math.PI / 2, Math.PI), M.std(i % 2 ? b : a, .7), -(W - .3) / 2 + (i + .5) * (W - .3) / n, GF - .42, D / 2 + .97, Math.PI / 2 + .36);
    for (const s of [-1, 1]) rod(g, [s * (W / 2 - .2), GF - .05, D / 2], [s * (W / 2 - .2), GF - .4, D / 2 + .95], .02, metalM, 4);
  } else if (P.awning === 'canopy') {
    B(g, W - .2, .1, 1.0, M.metal('#3b4049', .45), 0, GF - .1, D / 2 + .5, .03);
    Bx(g, W - .2, .05, .05, M.neon(P.neonColor || '#7cf0ff', 2.4), 0, GF - .12, D / 2 + 1.0);
    for (let i = 0; i < 3; i++) put(g, G.box(.3, .02, .12), M.neon(P.lightColor, 1.8), -W / 3 + i * W / 3, GF - .11, D / 2 + .5);
  }

  // ---- blade (vertical) sign on the +x corner
  if (P.blade) {
    const chars = [...P.blade].length, latin = /^[A-Za-z0-9 ]+$/.test(P.blade);
    const bh = Math.min(latin ? 2.4 : .58 * chars + .5, Math.max(1.4, H - GF - .3));
    const bx = W / 2 - .4, by = GF + .35, bz = D / 2 + .55;
    const body = B(g, .16, bh, .82, M.std('#1f1a2a', .6), bx, by, bz, .04);
    for (const s of [-1, 1]) {
      const pl = neonPlane(g, P.blade, P.bladeColor, .66, bx + s * .085, by + bh / 2, bz, s * Math.PI / 2, { vertical: true, backing: '#24123a', border: true, k: 2.2 });
      const sc = Math.min(1, (bh - .1) / pl.userData.size[1]); pl.scale.setScalar(sc);
    }
    Bx(g, .05, .05, .55, metalM, bx, by + .2, D / 2 + .1); Bx(g, .05, .05, .55, metalM, bx, by + bh - .3, D / 2 + .1);
    addLight(g, bx + .8, by + bh / 2, bz, P.bladeColor, .8, 6);
    body.userData.part = 'blade';
  }

  // ---- upper floors: cornices + windows
  const kinds = P.windows || ['warm', 'dark'];
  for (let f = 1; f < floors; f++) {
    const y0 = GF + (f - 1) * UF;
    B(g, W + .14, .13, D + .14, trimM, 0, y0 - .02, 0, .04);
    const n = Math.max(1, Math.floor((W - .6) / 1.55)), step = W / n;
    const balconyFloor = rand() < (P.balcony || 0);
    for (let i = 0; i < n; i++) {
      const cx = -W / 2 + step * (i + .5);
      if (balconyFloor) {
        B(g, step - .25, .1, .7, trimM, cx, y0 + .12, D / 2 + .33, .03);
        for (let k = 0; k <= 6; k++) Bx(g, .03, .7, .03, metalM, cx - (step - .35) / 2 + k * (step - .35) / 6, y0 + .22, D / 2 + .64);
        Bx(g, step - .3, .04, .05, metalM, cx, y0 + .92, D / 2 + .64);
        put(g, windowPlane(.95, 1.55, kinds[Math.floor(rand() * kinds.length)]), M.window(), cx, y0 + .2 + .8, D / 2 + .015);
        Bx(g, 1.05, .06, .08, frameM, cx, y0 + 1.78, D / 2 + .03);
        if (rand() < .6) plantPot(g, cx + (step - .5) / 2 - .1, y0 + .22, D / 2 + .45, .9);
        if (rand() < .4) { rod(g, [cx - .4, y0 + 1.45, D / 2 + .5], [cx + .4, y0 + 1.45, D / 2 + .5], .01, metalM, 3); Bx(g, .25, .4, .02, M.std(['#f2a7c3', '#9fd0ff', '#fff3b0'][i % 3], .9), cx - .15, y0 + 1.03, D / 2 + .5); }
      } else {
        const wu = windowUnit(P, rand, kinds[Math.floor(rand() * kinds.length)]);
        placeOn(g, wu, 0, W, D, cx, y0 + .5);
      }
      if (rand() < P.ac) acUnit(g, cx + (rand() < .5 ? -.55 : .55), y0 + .1, D / 2, 0);
    }
    if (low) continue;
    // side walls (+x is the camera-facing side, -x gets less)
    for (const face of [1, 3]) {
      const sideN = D > 5.5 ? 2 : 1;
      for (let i = 0; i < sideN; i++) {
        const along = sideN === 1 ? 0 : (i ? D * .22 : -D * .22);
        if (rand() < (face === 1 ? .85 : .55)) placeOn(g, windowUnit(P, rand, kinds[Math.floor(rand() * kinds.length)], .8, 1.0), face, W, D, along, y0 + .55);
      }
      if (face === 1 && rand() < P.ac + .2) {
        const a = new THREE.Group(); acUnit(a, 0, 0, 0, 0); placeOn(g, a, 1, W, D, D * (rand() < .5 ? -.42 : .38), y0 + .15);
      }
    }
    // back wall
    const nb = Math.max(1, Math.floor((W - .6) / 2));
    for (let i = 0; i < nb; i++) placeOn(g, windowUnit(P, rand, kinds[Math.floor(rand() * kinds.length)], .7, .9), 2, W, D, -W / 2 + (i + .5) * W / nb, y0 + .65);
    if (rand() < .7) { const a = new THREE.Group(); acUnit(a, 0, 0, 0); placeOn(g, a, 2, W, D, W * .3, y0 + .2); }
  }

  // ---- side & back street clutter on the shell
  if (!low) {
  const pipeX = W / 2 + .07, pz = -D / 2 + .35;
  C(g, .065, H + .2, M.metal('#9aa3aa', .5), pipeX, 0, pz, 8);
  for (let y = .8; y < H; y += 1.4) Bx(g, .16, .05, .16, metalM, pipeX - .03, y, pz);
  rod(g, [pipeX, H + .2, pz], [pipeX - .3, H + .35, pz], .065, M.metal('#9aa3aa', .5), 8);
  for (let i = 0; i < 3; i++) C(g, .03, H * .6, M.metal(['#c99b4a', '#8a939b', '#5c6670'][i]), -W / 2 - .05, .3, -D / 2 + .7 + i * .09, 6);
  B(g, .42, .55, .2, M.std('#8d939a', .5, .3), pipeX - .02, .5, D * .1, .03);              // meter box
  Bx(g, .5, .32, .04, M.tex('shutter', '#9aa1a8'), pipeX - .02, 1.6, -D * .1, Math.PI / 2); // vent
  put(g, posterPlane(.45, .6, Math.floor(rand() * 8)), M.poster(), W / 2 + .012, 1.25, D * .28, 0, Math.PI / 2);
  if (rand() < .6) put(g, posterPlane(.45, .6, Math.floor(rand() * 8)), M.poster(), W / 2 + .012, 1.3, D * .28 - .55, 0, Math.PI / 2);
  // back door
  Bx(g, 1.0, 2.0, .06, M.metal('#5c6670', .5), -W * .2, 0, -D / 2 - .03);
  Bx(g, 1.2, .08, .5, M.std('#4a525a', .6), -W * .2, 2.15, -D / 2 - .25);
  put(g, G.box(.2, .1, .1), M.neon('#ffe9b0', 1.6), -W * .2, 2.1, -D / 2 - .12);

  }
  // ---- roof
  const rimM = M.tex('concrete', shade(P.trimColor, -.08), .8);
  Bx(g, W - .3, .03, D - .3, M.tex('roof', '#a4a4aa', .9), 0, H, 0);
  Bx(g, W, .45, .16, rimM, 0, H, D / 2 - .08); Bx(g, W, .45, .16, rimM, 0, H, -D / 2 + .08);
  Bx(g, .16, .45, D - .32, rimM, W / 2 - .08, H, 0); Bx(g, .16, .45, D - .32, rimM, -W / 2 + .08, H, 0);
  Bx(g, W + .08, .06, .24, trimM, 0, H + .45, D / 2 - .08); Bx(g, .24, .06, D, trimM, W / 2 - .08, H + .45, 0);
  const spots = [[-W * .25, -D * .22], [W * .22, -D * .2], [-W * .22, D * .18], [W * .24, D * .16]].sort(() => rand() - .5);
  const gear = [waterTank, roofAC, stairHut, ventPipes, dish, roofAC];
  const nGear = 2 + Math.floor(rand() * 2.5);
  for (let i = 0; i < nGear && i < spots.length; i++) {
    const fn = gear[Math.floor(rand() * gear.length)], [x, z] = spots[i];
    if (fn === waterTank) fn(g, x, z, rand, H); else if (fn === stairHut) { if (W > 4.5 && D > 4.5) fn(g, x, z, H, wallM, trimM); else roofAC(g, x, z, H); } else fn(g, x, z, H);
  }
  if (P.roofSign) {
    const rs = P.roofSign, sw = Math.min(W * .9, 1.2 + [...rs].length * .9);
    for (const s of [-1, 1]) Bx(g, .08, 1.6, .08, metalM, s * sw * .4, H, D / 2 - .5);
    Bx(g, sw, .06, .08, metalM, 0, H + .6, D / 2 - .5);
    B(g, sw, 1.0, .25, M.std('#26222c', .6), 0, H + .9, D / 2 - .5, .03);
    const face = boxSignPlane(g, rs, P.signBg || '#ffd23f', P.signFg || '#e0452b', .9, 0, H + 1.4, D / 2 - .37, 0);
    face.scale.x = (sw - .1) / face.userData.size[0];
    addLight(g, 0, H + 1.4, D / 2 + .6, P.signBg || '#ffd23f', .8, 7);
  }

  // ---- fake ambient occlusion: grime band around the base + under the arcade
  const gm = M.grime(.6);
  put(g, G.plane(W - .8, .9), gm, 0, .45, zf + .005);
  put(g, G.plane(D, .9), gm, W / 2 + .006, .45, 0, 0, Math.PI / 2);
  put(g, G.plane(D, .9), gm, -W / 2 - .006, .45, 0, 0, -Math.PI / 2);
  put(g, G.plane(W, .9), gm, 0, .45, -D / 2 - .006, 0, Math.PI);
  put(g, G.plane(W - .1, .5), M.grime(.4), 0, H + .29, D / 2 - .17, 0, Math.PI);

  // ---- warm interior light spilling onto the street
  addLight(g, 0, 1.5, D / 2 + .9, P.lightColor, 1.3, 7);
  decalGlow(g, P.lightColor, Math.min(3.2, W * .5), 0, D / 2 + 1.1, .38);
  if (P.neonColor) decalGlow(g, P.neonColor, 1.6, W * .25, D / 2 + 1.6, .3);

  const proxy = put(g, G.box(W, H + .45, D), M.std('#000000'), 0, (H + .45) / 2, 0);
  proxy.userData.shadowProxy = true;
  if (P.awning === 'stripe' || P.awning === 'canopy') put(g, G.box(W - .2, .08, 1.0), M.std('#000000'), 0, GF - .2, D / 2 + .5).userData.shadowProxy = true;
  g.userData.footprint = [W, H, D];
  return g;
}
