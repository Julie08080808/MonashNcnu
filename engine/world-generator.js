// Glitch Arena v3 — data-driven world generator.
// SceneSpec (AI / template JSON)  ->  normalizeSceneSpec  ->  block layout per scene type  ->  WorldSpec
// Layouts are organised city blocks (rows of shopfronts along streets, alleys, plazas, lanes);
// the SceneSpec decides which buildings / props / colours / sign texts fill the layout slots.
import { ASSET_DEFS } from './asset-factory.js';
import { BUILDING_PRESETS } from './building-factory.js';

export const REGION = 40;
const PI = Math.PI;
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const clampInt = (v, a, b) => clamp(Math.floor(Number(v) || 0), a, b);
const color = (v, f = null) => typeof v === 'string' && HEX.test(v) ? v : f;
const str = (v, n = 10) => typeof v === 'string' && v.trim() ? [...v.trim()].slice(0, n).join('') : undefined;
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; }; }
function shuffle(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ------------------------------------------------------------------ default templates (also in data/templates) */
export const DEFAULT_TEMPLATES = {
  night_market: {
    sceneId: 'night_market', sceneType: 'night_market',
    theme: { groundColor: '#48393f', accentColor: '#ff6fc1', lightColor: '#ffd46c' },
    buildings: [{ variant: 'noodle' }, { variant: 'tea' }, { variant: 'chicken' }, { variant: 'hotel' }, { variant: 'snack' }, { variant: 'karaoke' }, { variant: 'pharmacy' }, { variant: 'laundry' }],
    objects: [
      { type: 'stall', quantity: 4 }, { type: 'food_cart', quantity: 2 }, { type: 'table_set', quantity: 7 }, { type: 'lantern', quantity: 4 },
      { type: 'signboard', quantity: 4 }, { type: 'vending_machine', quantity: 2 }, { type: 'goods_rack', quantity: 2 }, { type: 'a_frame', quantity: 3 },
      { type: 'crate_stack', quantity: 4 }, { type: 'scooter', quantity: 7 }, { type: 'trash_bin', quantity: 3 }, { type: 'traffic_cone', quantity: 3 },
      { type: 'planter', quantity: 3 }, { type: 'power_box', quantity: 2 }, { type: 'street_lamp', quantity: 2 }, { type: 'lantern_string', quantity: 6 },
    ],
  },
  city: {
    sceneId: 'city', sceneType: 'city',
    theme: { groundColor: '#3f4b57', accentColor: '#7ce1ff', lightColor: '#ffd9a0' },
    buildings: [{ variant: 'convenience' }, { variant: 'apartment' }, { variant: 'brick' }, { variant: 'pharmacy' }, { variant: 'apartment', wallColor: '#a9c0d6' }, { variant: 'hotel' }, { variant: 'laundry' }, { variant: 'apartment', wallMaterial: 'wallTiles', wallColor: '#d9c9b0' }],
    objects: [
      { type: 'street_lamp', quantity: 12 }, { type: 'traffic_light', quantity: 4 }, { type: 'scooter', quantity: 14 }, { type: 'van', quantity: 3 },
      { type: 'utility_pole', quantity: 6 }, { type: 'vending_machine', quantity: 3 }, { type: 'trash_bin', quantity: 3 }, { type: 'traffic_cone', quantity: 6 },
      { type: 'planter', quantity: 5 }, { type: 'bus_stop', quantity: 1 }, { type: 'power_box', quantity: 3 }, { type: 'signboard', quantity: 2 }, { type: 'crate_stack', quantity: 2 },
    ],
  },
  park: {
    sceneId: 'park', sceneType: 'park',
    theme: { groundColor: '#3e5447', accentColor: '#7dffc3', lightColor: '#b5ffd7' },
    buildings: [],
    objects: [
      { type: 'fountain', quantity: 1 }, { type: 'gazebo', quantity: 1 }, { type: 'pond', quantity: 1 }, { type: 'tree', quantity: 24 },
      { type: 'bush', quantity: 12 }, { type: 'bench', quantity: 8 }, { type: 'park_light', quantity: 14 }, { type: 'flowerbed', quantity: 6 },
      { type: 'rock', quantity: 7 }, { type: 'stone_lantern', quantity: 4 }, { type: 'lantern_string', quantity: 4 }, { type: 'trash_bin', quantity: 2 }, { type: 'vending_machine', quantity: 1 },
    ],
  },
};

/* ------------------------------------------------------------------ SceneSpec normalisation */
const SCENE_ALIASES = {
  night_market: 'night_market', nightmarket: 'night_market', market: 'night_market', food_street: 'night_market', street_food: 'night_market', 夜市: 'night_market',
  city: 'city', street: 'city', urban: 'city', downtown: 'city', crossroad: 'city', intersection: 'city', neighborhood: 'city', classroom: 'city', 都市: 'city', 街道: 'city',
  park: 'park', garden: 'park', nature: 'park', plaza: 'park', 公園: 'park',
};
const TYPE_ALIASES = {
  food_stall: 'stall', stand: 'stall', booth: 'stall', cart: 'food_cart', food_truck: 'food_cart', table: 'table_set', tables: 'table_set', stool: 'table_set',
  lamp: 'street_lamp', streetlight: 'street_lamp', street_light: 'street_lamp', light: 'street_lamp', crate: 'crate_stack', box: 'crate_stack', boxes: 'crate_stack',
  motorcycle: 'scooter', motorbike: 'scooter', bike: 'scooter', truck: 'van', car: 'van', cone: 'traffic_cone', bin: 'trash_bin', trash: 'trash_bin', trash_can: 'trash_bin',
  vending: 'vending_machine', pole: 'utility_pole', power_pole: 'utility_pole', sign: 'signboard', neon_sign: 'signboard', lightbox: 'signboard', menu: 'a_frame',
  plant: 'planter', pot: 'planter', flower: 'flowerbed', flowers: 'flowerbed', shrub: 'bush', lanterns: 'lantern_string', bunting: 'lantern_string', pavilion: 'gazebo',
  stone: 'rock', boulder: 'rock', water: 'pond', lake: 'pond', shelf: 'goods_rack', produce: 'goods_rack', cabinet: 'power_box', signal: 'traffic_light',
};
const BUILDING_TYPES = new Set(['building', 'shop', 'store', 'house', 'apartment', 'restaurant', 'hotel', 'convenience_store', 'convenience', 'pharmacy', 'cafe', 'karaoke', 'laundry', 'noodle', 'tea', 'snack', 'brick', 'chicken']);
const VARIANT_ALIASES = { convenience_store: 'convenience', store: 'convenience', restaurant: 'noodle', food: 'noodle', house: 'apartment', residential: 'apartment', cafe: 'brick', coffee: 'brick', ktv: 'karaoke', drink: 'tea', bubble_tea: 'tea' };
const keyOf = v => String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_');

function normBuilding(b = {}) {
  const raw = keyOf(b.variant || b.style || b.kind || (b.type !== 'building' && b.type !== 'shop' ? b.type : ''));
  const variant = BUILDING_PRESETS[raw] ? raw : VARIANT_ALIASES[raw] || (b.type === 'shop' ? 'noodle' : 'apartment');
  const P = {
    variant,
    wallColor: color(b.wallColor || b.color), wallMaterial: ['plaster', 'brick', 'wallTiles', 'siding'].includes(b.wallMaterial || b.material) ? (b.wallMaterial || b.material) : undefined,
    signText: str(b.signText || b.sign, 8), signBg: color(b.signColor || b.signBg), signFg: color(b.signTextColor || b.signFg), neonColor: color(b.neonColor),
    blade: str(b.bladeText, 4), lightColor: color(b.lightColor), awning: ['stripe', 'canopy', 'none'].includes(b.awning) ? b.awning : undefined,
    awningColors: Array.isArray(b.awningColors) && b.awningColors.every(c => HEX.test(c)) ? b.awningColors.slice(0, 2) : undefined,
    floors: b.floors != null ? clampInt(b.floors, 1, 6) : undefined, windows: Array.isArray(b.windows) ? b.windows.filter(w => ['warm', 'cool', 'pink', 'tv', 'dark'].includes(w)) : undefined,
    grille: b.grille != null ? clamp(+b.grille || 0, 0, 1) : undefined, ac: b.ac != null ? clamp(+b.ac || 0, 0, 1) : undefined,
  };
  return Object.fromEntries(Object.entries(P).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)));
}
function propParams(o) {
  const p = { ...(o.params && typeof o.params === 'object' ? o.params : {}) };
  if (str(o.signText || o.text)) p.signText = str(o.signText || o.text, 6);
  if (color(o.signColor)) p.signBg = color(o.signColor);
  return p;
}

export function normalizeSceneSpec(raw, { fallback = 'night_market' } = {}) {
  const issues = [];
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  if (!s) issues.push('SceneSpec 不是有效物件');
  let layout = SCENE_ALIASES[keyOf(s?.sceneType ?? s?.type)];
  if (!layout) { issues.push(`未知場景類型「${s?.sceneType ?? '無'}」，改用預設模板 ${fallback}`); layout = fallback; }
  const def = DEFAULT_TEMPLATES[layout];
  const theme = {
    groundColor: color(s?.theme?.groundColor, def.theme.groundColor),
    accentColor: color(s?.theme?.accentColor, def.theme.accentColor),
    lightColor: color(s?.theme?.lightColor, def.theme.lightColor),
  };
  const buildings = [], props = [];
  const addB = (b, q) => { for (let i = 0; i < q; i++) buildings.push(normBuilding(b)); };
  for (const b of Array.isArray(s?.buildings) ? s.buildings : []) if (b && typeof b === 'object') addB(b, clampInt(b.quantity ?? 1, 0, 12));
  for (const o of Array.isArray(s?.objects) ? s.objects : []) {
    if (!o || typeof o !== 'object') continue;
    const t0 = keyOf(o.type);
    if (BUILDING_TYPES.has(t0)) { addB({ ...o, variant: o.variant || (t0 !== 'building' && t0 !== 'shop' ? t0 : undefined) }, clampInt(o.quantity ?? 1, 0, 12)); continue; }
    const t = TYPE_ALIASES[t0] || t0;
    if (!ASSET_DEFS[t] || t === 'building' || t === 'shop') { issues.push(`未知物件「${o.type}」已略過`); continue; }
    props.push({ type: t, quantity: clampInt(o.quantity ?? 1, 0, 30), color: color(o.color), params: propParams(o) });
  }
  const usedDefaults = !buildings.length && !props.length;
  if (!buildings.length) for (const b of def.buildings) buildings.push(normBuilding(b));
  if (!props.length) for (const o of def.objects) props.push({ type: o.type, quantity: o.quantity, color: null, params: {} });
  else if (s?.strict !== true) {
    // environmental dressing: keep the scene dense even when recognition only found a few object kinds
    const have = new Set(props.map(p => p.type));
    for (const o of def.objects) if (!have.has(o.type)) props.push({ type: o.type, quantity: Math.ceil(o.quantity * .6), color: null, params: {}, dressing: true });
  }
  return {
    sceneId: String(s?.sceneId || layout).slice(0, 40), sceneType: layout, theme, buildings, props,
    features: Array.isArray(s?.features) ? s.features.slice(0, 12).map(String) : [], issues, usedDefaults,
  };
}

/* ------------------------------------------------------------------ site: placement with overlap + keep-out checks */
class Site {
  constructor(id, ox, rand, theme) { Object.assign(this, { id, ox, rand, theme, objects: [], ground: [], occ: [], keep: [], n: 0, spots: { spawn: [], enemies: [], shop: null } }); }
  R(a, b) { return a + (b - a) * this.rand(); }
  pick(a) { return a[Math.floor(this.rand() * a.length)]; }
  chance(p) { return this.rand() < p; }
  surf(s) {
    const o = { ...s };
    if (o.rect) o.rect = [o.rect[0] + this.ox, o.rect[1], o.rect[2], o.rect[3]];
    if (o.center) o.center = [o.center[0] + this.ox, o.center[1]];
    if (o.at) o.at = [o.at[0] + this.ox, o.at[1]];
    this.ground.push(o);
  }
  keepout(x, z, w, d) { this.keep.push([x, z, w, d]); }
  spot(kind, x, z) {
    const p = [this.ox + x, 0, z];
    if (kind === 'shop') this.spots.shop = p; else this.spots[kind].push(p);
    this.keepout(x - 1.1, z - 1.1, 2.2, 2.2);
  }
  free(cx, cz, w, d, m = .12, useKeep = true, outside = false) {
    const x0 = cx - w / 2, z0 = cz - d / 2;
    if (!outside && (x0 < .15 || z0 < .15 || x0 + w > REGION - .15 || z0 + d > REGION - .15)) return false;
    const hit = r => x0 - m < r[0] + r[2] && x0 + w + m > r[0] && z0 - m < r[1] + r[3] && z0 + d + m > r[1];
    if (this.occ.some(hit)) return false;
    if (useKeep && this.keep.some(r => x0 < r[0] + r[2] && x0 + w > r[0] && z0 < r[1] + r[3] && z0 + d > r[1])) return false;
    return true;
  }
  place(type, cx, cz, rot = 0, extra = {}, opts = {}) {
    const def = ASSET_DEFS[type]; if (!def) return null;
    const [w, h, d] = extra.size || def.size;
    const q = ((Math.round(rot / (PI / 2)) % 4) + 4) % 4, axis = Math.abs(rot - Math.round(rot / (PI / 2)) * PI / 2) < .01;
    const sw = (a, b) => !axis ? [Math.max(a, b), Math.max(a, b)] : q % 2 ? [b, a] : [a, b];
    const [fw, fd] = sw(w, d);
    if (!opts.force && !this.free(cx, cz, fw, fd, opts.margin ?? .12, !opts.ignoreKeep, opts.outside)) return null;
    if (!opts.noOcc) this.occ.push([cx - fw / 2, cz - fd / 2, fw, fd]);
    let size = [0, h, 0], solid = false, colliders;
    if (def.collider === 'full') { size = [fw, h, fd]; solid = true; }
    else if (Array.isArray(def.collider)) { let [a, b] = sw(...def.collider); if (!axis) a = b = Math.max(...def.collider) * .72; size = [a, h, b]; solid = true; }
    else if (def.collider === 'pillars') {
      solid = true; size = [.5, h, .5];
      colliders = [[-1.85, -1.85], [1.85, -1.85], [-1.85, 1.85], [1.85, 1.85]].map(([x, z]) => [this.ox + cx + x, cz + z, .45, .45]);
    }
    if (type === 'fountain') colliders = [[this.ox + cx, cz, 4.4, 2.6], [this.ox + cx, cz, 2.6, 4.4], [this.ox + cx, cz, 3.7, 3.7]];
    if (type === 'pond') colliders = [[this.ox + cx, cz, 7.2, 3.6], [this.ox + cx, cz, 5.2, 5.4]];
    if (type === 'hedge') { const L = extra.params?.length || 4; size = q % 2 ? [.8, h, L] : [L, h, .8]; }
    if (opts.decor) solid = false;
    const o = {
      id: `${this.id}_${type}_${this.n++}`, type, position: [+(this.ox + cx).toFixed(3), 0, +cz.toFixed(3)], rotation: rot,
      size, footprint: [fw, h, fd], solid, color: extra.color || null,
      accentColor: extra.accentColor || this.theme.accentColor, lightColor: extra.lightColor || this.theme.lightColor,
      params: extra.params || {},
    };
    if (colliders && solid) o.colliders = colliders;
    this.objects.push(o);
    return o;
  }
  building(cx, cz, w, d, rot, spec, extra = {}) {
    const preset = BUILDING_PRESETS[spec.variant] || BUILDING_PRESETS.apartment;
    const fr = spec.floors != null ? [spec.floors, spec.floors] : preset.floors || [2, 4];
    let floors = Math.round(fr[0] + this.rand() * (fr[1] - fr[0]));
    if (extra.maxFloors) floors = Math.min(floors, extra.maxFloors);
    if (extra.minFloors) floors = Math.max(floors, extra.minFloors);
    const doorX = this.pick([-1, 0, 1]) * Math.max(0, w / 2 - 1.5);
    const params = { ...spec, width: +w.toFixed(2), depth: +d.toFixed(2), floors, doorX, seed: Math.floor(this.rand() * 1e9), ...(extra.params || {}) };
    const o = this.place('building', cx, cz, rot, { size: [w, 8, d], params }, { force: true, outside: extra.outside, decor: extra.decor });
    // keep the doorway clear (door is in local +z, mirrored by rotation)
    if (!extra.outside) {
      const lx = doorX, lz = d / 2 + .9, c = Math.cos(rot), s = Math.sin(rot);
      this.keepout(cx + lx * c + lz * s - .9, cz - lx * s + lz * c - .9, 1.8, 1.8);
    }
    return o;
  }
  // fill a list of slots with a prop request; returns how many were placed
  fill(req, slots) {
    let placed = 0;
    for (const s of slots) {
      if (placed >= req.quantity) break;
      if (s.used) continue;
      const o = this.place(req.type, s.x, s.z, s.rot || 0, { color: req.color, params: { ...req.params, ...(s.params || {}) } }, s.opts || {});
      if (o) { s.used = true; placed++; }
    }
    return placed;
  }
  scatter(req, rects, n, opts = {}) {
    let placed = 0;
    for (let tries = 0; tries < n * 30 && placed < n; tries++) {
      const [x, z, w, d] = this.pick(rects);
      const rot = opts.rot ?? this.pick([0, PI / 2, PI, -PI / 2]);
      if (this.place(req.type, x + this.R(0, w), z + this.R(0, d), rot, { color: req.color, params: req.params || {} }, opts)) placed++;
    }
    return placed;
  }
}

function splitRow(a, b, rand, min = 5, max = 7.4) {
  const L = b - a; let n = Math.max(1, Math.round(L / 6.2));
  while (L / n > max) n++;
  while (n > 1 && L / n < min) n--;
  const ws = []; let rem = L;
  for (let i = 0; i < n - 1; i++) { const w = clamp(L / n + (rand() - .5) * 1.6, min, max); ws.push(w); rem -= w; }
  ws.push(rem);
  const out = []; let x = a;
  for (const w of ws) { out.push([x + .05, x + w - .05]); x += w; }
  return out;
}
const slots = (pts, rot = 0) => pts.map(([x, z, r]) => ({ x, z, rot: r ?? rot }));

// role -> where a prop of that type is allowed to go inside a layout
const ROLE = {
  stall: 'stall', food_cart: 'cart', table_set: 'table', lantern: 'lamp', street_lamp: 'lamp', park_light: 'lamp', traffic_light: 'corner',
  scooter: 'parking', van: 'vehicle', utility_pole: 'pole', bus_stop: 'feature', tree: 'green', bush: 'green', rock: 'green', flowerbed: 'green',
  bench: 'bench', fountain: 'feature', gazebo: 'feature', pond: 'feature', stone_lantern: 'green', hedge: 'green', lantern_string: 'overhead',
};

function fillProps(site, props, pools, scatterRects, skip = []) {
  const pending = [];
  for (const p of props) {
    if (skip.includes(p.type) || !p.quantity) continue;
    const role = ROLE[p.type] || 'frontage';
    let got = site.fill(p, shuffle([...(pools[role] || [])], site.rand));
    if (got < p.quantity && role !== 'frontage' && !['feature', 'overhead', 'vehicle', 'corner', 'pole'].includes(role)) got += site.fill({ ...p, quantity: p.quantity - got }, shuffle([...(pools.frontage || [])], site.rand));
    if (got < p.quantity && scatterRects.length && !['feature', 'overhead', 'corner', 'pole'].includes(role)) pending.push({ ...p, quantity: p.quantity - got });
  }
  for (const p of pending) site.scatter(p, scatterRects, p.quantity);
}
const want = (props, type) => props.filter(p => p.type === type).reduce((a, p) => a + p.quantity, 0);

/* ------------------------------------------------------------------ Template 1: neon night market */
function layoutNightMarket(site, spec) {
  const { rand } = site;
  site.surf({ kind: 'rect', tex: 'paving', rect: [0, 0, REGION, REGION], y: 0 });
  site.surf({ kind: 'rect', tex: 'concrete', rect: [0, 0, REGION, 3.5], y: .006 });
  site.surf({ kind: 'rect', tex: 'concrete', rect: [0, 36.5, REGION, 3.5], y: .006 });
  site.surf({ kind: 'rect', tex: 'concrete', rect: [17.6, 3.5, 4.8, 7.5], y: .006 });
  site.surf({ kind: 'rect', tex: 'concrete', rect: [16.6, 29, 4.8, 7.5], y: .006 });
  site.surf({ kind: 'rect', tex: 'sidewalk', rect: [0, 11, REGION, 2.85], y: .008 });
  site.surf({ kind: 'rect', tex: 'sidewalk', rect: [0, 26.15, REGION, 2.85], y: .008 });
  site.surf({ kind: 'gutter', rect: [0, 13.85, REGION, .3] });
  site.surf({ kind: 'gutter', rect: [0, 25.85, REGION, .3] });
  site.surf({ kind: 'rect', tex: 'plaza', rect: [13.6, 16.6, 12.8, 6.8], y: .01 });
  for (const at of [[6, 15.2], [30, 24.6], [20, 2], [19, 38]]) site.surf({ kind: 'manhole', at });
  for (let i = 0; i < 14; i++) site.surf({ kind: 'stain', at: [site.R(1, 39), site.R(12, 28)], r: site.R(.6, 1.6), op: site.R(.12, .25) });
  for (let i = 0; i < 5; i++) site.surf({ kind: 'puddle', at: [site.R(2, 38), site.R(14.5, 25.5)], r: site.R(.6, 1.3) });

  // walking lanes, plaza and alleys stay open
  site.keepout(0, 14.25, REGION, 2.5); site.keepout(0, 23.3, REGION, 2.5);
  site.keepout(13.6, 14, 12.8, 12); site.keepout(18.3, 0, 3.4, 14.3); site.keepout(17.3, 25.7, 3.4, 14.3);
  site.keepout(0, 1.2, REGION, 1.8); site.keepout(0, 37.1, REGION, 1.8);

  site.spot('spawn', 16.2, 20); site.spot('shop', 20, 20);
  for (const [x, z] of [[24.5, 17.3], [24.6, 22.7], [8, 15.5], [32, 24.6], [20, 7]]) site.spot('enemies', x, z);

  const bs = spec.buildings; let bi = 0;
  const nextB = () => bs[bi++ % bs.length];
  const north = [], south = [];
  for (const [a, b] of [[.3, 17.6], [22.4, 39.7]]) for (const [x0, x1] of splitRow(a, b, rand)) { const w = x1 - x0; site.building((x0 + x1) / 2, 7.3, w, 7.4, 0, nextB(), { minFloors: 2 }); north.push([x0, x1]); }
  for (const [a, b] of [[.3, 16.6], [21.4, 39.7]]) for (const [x0, x1] of splitRow(a, b, rand)) { const w = x1 - x0; site.building((x0 + x1) / 2, 32.6, w, 7.0, PI, nextB(), { maxFloors: 2 }); south.push([x0, x1]); }

  const pools = {
    stall: slots([[5, 19.2, 0], [35, 19.2, 0], [9, 12.5, 0], [31.5, 12.5, 0], [11.5, 27.6, PI], [28.5, 27.6, PI]]),
    cart: slots([[10.2, 18.6, 0], [29.8, 18.6, 0], [3.2, 12.6, 0], [36.6, 27.4, PI]]),
    table: slots([[3, 22], [6.4, 22], [9.8, 22], [30.2, 22], [33.6, 22], [37, 22], [12.2, 18.6], [27.8, 18.6], [1.6, 18.6]]),
    lamp: slots([[13.2, 14.8, 0], [26.8, 25.2, PI], [1.2, 25.2, PI], [38.8, 14.8, 0], [13.2, 25.2, PI], [26.8, 14.8, 0]]),
    parking: [], frontage: [], pole: [],
  };
  // frontage slots in front of every shop (arcade sidewalks)
  for (const [x0, x1] of north) for (let x = x0 + .9; x < x1 - .6; x += 1.5) pools.frontage.push({ x, z: 12.7, rot: 0 });
  for (const [x0, x1] of south) for (let x = x0 + .9; x < x1 - .6; x += 1.5) pools.frontage.push({ x, z: 27.4, rot: PI });
  // alley clutter
  for (let z = 4.2; z < 10.5; z += 1.6) { pools.frontage.push({ x: 18.1, z, rot: PI / 2 }); pools.frontage.push({ x: 21.9, z, rot: -PI / 2 }); }
  for (let z = 30; z < 36; z += 1.6) { pools.frontage.push({ x: 17.1, z, rot: PI / 2 }); pools.frontage.push({ x: 20.9, z, rot: -PI / 2 }); }
  for (let x = 1; x < 39; x += 1.0) { pools.parking.push({ x, z: 27.5, rot: 0 }); pools.parking.push({ x, z: 12.6, rot: PI }); }
  for (let z = 4.5; z < 10; z += 1) pools.parking.push({ x: 21.9, z, rot: PI / 2 });

  fillProps(site, spec.props, pools, [[1, 11.2, 38, 2.6], [1, 26.3, 38, 2.6]], ['lantern_string']);

  // lantern strings across the market street (from north to south arcades)
  const nStr = want(spec.props, 'lantern_string') || 0;
  const xs = [4, 10, 16, 24, 30, 36].slice(0, Math.min(6, nStr));
  for (const x of xs) site.place('lantern_string', x, 11.1, 0, { params: { y: 3.35, to: [site.R(-2, 2), -.2, 17.8], sag: .7 } }, { force: true, noOcc: true });
  if (nStr > 6) for (const z of [15.6, 24.4]) site.place('lantern_string', 1, z, 0, { params: { y: 3.1, to: [38, 0, 0], sag: .4, colors: ['#ff3d5a', '#ffe066'] } }, { force: true, noOcc: true });
  // service alley utility poles + wires
  const poles = [3, 14, 26, 37];
  poles.forEach((x, i) => site.place('utility_pole', x, .5, 0, { params: { wires: i < poles.length - 1 ? [[poles[i + 1] - x, 0]] : [] } }, { force: true }));
  for (const x of [8, 29]) site.place('trash_bin', x, .55, 0, {}, { ignoreKeep: true });
  for (const x of [11, 33]) site.place('power_box', x, 39.5, PI, {}, { ignoreKeep: true });
  for (const x of [6, 24.5, 35]) site.place('crate_stack', x, 39.3, PI, {}, { ignoreKeep: true });
}

/* ------------------------------------------------------------------ Template 2: neon city crossroads */
function layoutCity(site, spec) {
  const { rand } = site;
  site.surf({ kind: 'rect', tex: 'sidewalk', rect: [0, 0, REGION, REGION], y: 0 });
  site.surf({ kind: 'rect', tex: 'asphalt', rect: [0, 16, REGION, 8], y: .008 });
  site.surf({ kind: 'rect', tex: 'asphalt', rect: [16, 0, 8, 16], y: .008 });
  site.surf({ kind: 'rect', tex: 'asphalt', rect: [16, 24, 8, 16], y: .008 });
  for (const r of [[0, 0, 13, 5.6], [27, 0, 13, 5.6], [0, 27, 5.6, 13], [27, 34.4, 13, 5.6]]) site.surf({ kind: 'rect', tex: 'concrete', rect: r, y: .006 });
  for (const r of [[0, 15.8, 16, .2], [24, 15.8, 16, .2], [0, 24, 16, .2], [24, 24, 16, .2], [15.8, 0, .2, 15.8], [15.8, 24.2, .2, 15.8], [24, 0, .2, 15.8], [24, 24.2, .2, 15.8]]) site.surf({ kind: 'curb', rect: r });
  for (const r of [[0, 16, 11, .3], [29, 16, 11, .3], [0, 23.7, 11, .3], [29, 23.7, 11, .3], [16, 0, .3, 11], [23.7, 0, .3, 11], [16, 29, .3, 11], [23.7, 29, .3, 11]]) site.surf({ kind: 'gutter', rect: r });
  site.surf({ kind: 'crosswalk', rect: [11.6, 16.2, 3.6, 7.6], dir: 'x' }); site.surf({ kind: 'crosswalk', rect: [24.8, 16.2, 3.6, 7.6], dir: 'x' });
  site.surf({ kind: 'crosswalk', rect: [16.2, 11.6, 7.6, 3.6], dir: 'z' }); site.surf({ kind: 'crosswalk', rect: [16.2, 24.8, 7.6, 3.6], dir: 'z' });
  for (const [a, b] of [[0, 11.3], [28.7, 40]]) {
    site.surf({ kind: 'line', rect: [a, 19.82, b - a, .12], color: '#f2c94c' }); site.surf({ kind: 'line', rect: [a, 20.08, b - a, .12], color: '#f2c94c' });
    site.surf({ kind: 'line', rect: [19.82, a, .12, b - a], color: '#f2c94c' }); site.surf({ kind: 'line', rect: [20.08, a, .12, b - a], color: '#f2c94c' });
    for (const z of [17.9, 22]) site.surf({ kind: 'line', rect: [a, z, b - a, .1], dash: 1.6, gap: 1.6 });
    for (const x of [17.9, 22]) site.surf({ kind: 'line', rect: [x, a, .1, b - a], dash: 1.6, gap: 1.6 });
  }
  site.surf({ kind: 'line', rect: [11.2, 16.2, .25, 3.7] }); site.surf({ kind: 'line', rect: [28.55, 20.1, .25, 3.7] });
  site.surf({ kind: 'line', rect: [20.1, 11.2, 3.7, .25] }); site.surf({ kind: 'line', rect: [16.2, 28.55, 3.7, .25] });
  for (const [x, z] of [[8.8, 20.5], [8.8, 22.9], [10.6, 20.5]]) void [x, z];
  // scooter waiting box (機車待轉區)
  for (const r of [[8.6, 20.6, 2.2, .08], [8.6, 22.9, 2.2, .08], [8.6, 20.6, .08, 2.38], [10.72, 20.6, .08, 2.38]]) site.surf({ kind: 'line', rect: r });
  for (const at of [[6, 18.5], [33, 21.5], [20.8, 6], [19.2, 34], [20, 20]]) site.surf({ kind: 'manhole', at });
  for (let i = 0; i < 16; i++) site.surf({ kind: 'stain', at: [site.R(1, 39), site.R(1, 39)], r: site.R(.6, 1.8), op: site.R(.1, .22) });
  for (let i = 0; i < 6; i++) site.surf({ kind: 'puddle', at: i % 2 ? [site.R(2, 38), site.R(16.8, 23.2)] : [site.R(16.8, 23.2), site.R(2, 38)], r: site.R(.7, 1.5) });

  site.keepout(0, 16.4, REGION, 4.4); site.keepout(16.4, 0, 4.4, REGION); site.keepout(11, 11, 18, 18);
  site.keepout(0, 13.9, 13.4, 1.0); site.keepout(26.6, 13.9, 13.4, 1.0); site.keepout(0, 25.1, 13.4, 1.0); site.keepout(26.6, 25.1, 13.4, 1.0);
  site.keepout(13.9, 0, 1.0, 13.4); site.keepout(25.1, 0, 1.0, 13.4); site.keepout(13.9, 26.6, 1.0, 13.4); site.keepout(25.1, 26.6, 1.0, 13.4);
  site.keepout(.5, 1.3, 12.6, 1.4); site.keepout(26.9, 1.3, 12.6, 1.4); site.keepout(1.6, 27, 1.4, 12.6); site.keepout(26.9, 37.3, 12.6, 1.4);

  site.spot('spawn', 6.5, 18.5); site.spot('shop', 20, 20);
  for (const [x, z] of [[20, 8.5], [31.5, 18.6], [20, 31.5], [26.5, 21.5], [8, 3]]) site.spot('enemies', x, z);

  const bs = spec.buildings; let bi = 0; const nextB = () => bs[bi++ % bs.length];
  const lots = [
    [4.35, 9.3, 7.9, 7, 0], [10.65, 9.3, 4.3, 7, 0], [30.3, 9.3, 6.2, 7, 0], [36.6, 9.3, 6.2, 7, 0],
    [9.3, 30.3, 6.2, 7, PI / 2], [9.3, 36.6, 6.2, 7, PI / 2], [30.3, 30.7, 6.2, 7, PI], [36.6, 30.7, 6.2, 7, PI],
  ];
  for (const [x, z, w, d, r] of lots) site.building(x, z, w, d, r, nextB());

  const pools = { lamp: [], corner: [], parking: [], vehicle: [], frontage: [], pole: [], feature: [] };
  for (const x of [3, 9, 31, 37]) { pools.lamp.push({ x, z: 15.35, rot: 0 }, { x, z: 24.65, rot: PI }); }
  for (const z of [3, 9, 31, 37]) { pools.lamp.push({ x: 15.35, z, rot: PI / 2 }, { x: 24.65, z, rot: -PI / 2 }); }
  pools.corner = slots([[15.2, 15.2, 0], [24.8, 15.2, -PI / 2], [24.8, 24.8, PI], [15.2, 24.8, PI / 2]]);
  pools.vehicle = slots([[5.5, 22.6, PI / 2], [34.5, 22.6, -PI / 2], [22.6, 5.5, 0], [22.6, 34.5, PI]]);
  for (let x = 1; x < 12.6; x += .95) pools.parking.push({ x, z: 3.6, rot: 0 });
  for (let x = 28; x < 39.6; x += .95) pools.parking.push({ x, z: 3.6, rot: 0 });
  for (let z = 28; z < 39.6; z += .95) pools.parking.push({ x: 4, z, rot: PI / 2 });
  for (let x = 1.5; x < 12.5; x += 2.1) pools.parking.push({ x, z: 15.2, rot: PI / 2 });
  for (let x = 27.5; x < 39; x += 2.1) pools.parking.push({ x, z: 24.8, rot: PI / 2 });
  for (let x = 1; x < 12.8; x += 1.4) pools.frontage.push({ x, z: 13.4, rot: 0 });
  for (let x = 27.4; x < 39.6; x += 1.4) { pools.frontage.push({ x, z: 13.4, rot: 0 }); pools.frontage.push({ x, z: 26.6, rot: PI }); }
  for (let z = 27.4; z < 39.6; z += 1.4) pools.frontage.push({ x: 13.4, z, rot: PI / 2 });
  for (let x = 1; x < 12; x += 1.6) pools.frontage.push({ x, z: .6, rot: 0 });
  for (let x = 28; x < 39; x += 1.6) pools.frontage.push({ x, z: .6, rot: 0 });
  pools.feature = slots([[31, 26, PI], [9, 14.2, 0]]);

  fillProps(site, spec.props, pools, [[.5, .5, 12, 4.5], [27.5, .5, 12, 4.5], [.5, 27.5, 4.5, 12], [27.5, 35, 12, 4.5]], ['utility_pole']);
  // utility poles with wires along the back lots
  const nPoles = Math.min(6, want(spec.props, 'utility_pole'));
  const pp = [[1.2, 5.2], [12.2, 5.2], [27.8, 5.2], [38.8, 5.2], [1.2, 33], [38.8, 34]].slice(0, nPoles);
  pp.forEach(([x, z], i) => {
    const nx = pp[i + 1]; const wires = nx && Math.hypot(nx[0] - x, nx[1] - z) < 20 ? [[nx[0] - x, nx[1] - z]] : [];
    site.place('utility_pole', x, z, 0, { params: { wires } }, { force: true });
  });
  // road-work vignette
  for (const [x, z] of [[32, 21], [34, 21], [32, 22.4], [34, 22.4]]) if (want(spec.props, 'traffic_cone')) site.place('traffic_cone', x - 3.5, z - 3.2, 0, {}, { ignoreKeep: true });
}

/* ------------------------------------------------------------------ Template 3: glow park */
function layoutPark(site, spec) {
  site.surf({ kind: 'rect', tex: 'grass', rect: [0, 0, REGION, REGION], y: 0 });
  site.surf({ kind: 'rect', tex: 'stone', rect: [0, 17, REGION, 6], y: .008 });
  site.surf({ kind: 'rect', tex: 'stone', rect: [17, 0, 6, 17], y: .008 });
  site.surf({ kind: 'rect', tex: 'stone', rect: [17, 23, 6, 17], y: .008 });
  site.surf({ kind: 'circle', tex: 'plaza', center: [20, 20], r: 8.6, y: .012 });
  site.surf({ kind: 'ring', center: [20, 20], r1: 8.6, r2: 8.9, y: .016, color: '#cfc6b4' });
  site.surf({ kind: 'ring', center: [20, 20], r1: 6.1, r2: 6.25, y: .016, neon: true, color: site.theme.accentColor, k: 1.6 });
  site.surf({ kind: 'circle', tex: 'paving', center: [20, 20], r: 3.4, y: .014 });
  for (const r of [[0, 16.85, 11.6, .15], [28.4, 16.85, 11.6, .15], [0, 23, 11.6, .15], [28.4, 23, 11.6, .15], [16.85, 0, .15, 11.6], [23, 0, .15, 11.6], [16.85, 28.4, .15, 11.6], [23, 28.4, .15, 11.6]]) site.surf({ kind: 'curb', rect: r, h: .1, color: '#c8c0b0' });
  // stepping stones
  for (let i = 0; i < 7; i++) site.surf({ kind: 'circle', tex: 'stone', center: [9 + i * 1.15, 13.5 - i * .4], r: .42, y: .01 });
  for (let i = 0; i < 6; i++) site.surf({ kind: 'circle', tex: 'stone', center: [27 + i * 1.2, 27.2 + Math.sin(i) * .5], r: .42, y: .01 });
  for (const r of [[25, 2, 4, 3], [33, 9, 4, 3]]) site.surf({ kind: 'bed', rect: r });
  for (let i = 0; i < 10; i++) site.surf({ kind: 'glow', at: [site.R(2, 38), site.R(2, 38)], r: site.R(.8, 1.6), color: site.pick(['#7dffc3', '#ff8ad8', '#9ab8ff']), strength: .18 });

  site.keepout(0, 16.6, REGION, 6.8); site.keepout(16.6, 0, 6.8, REGION); site.keepout(11.2, 11.2, 17.6, 17.6);
  site.keepout(25, 2, 4, 3); site.keepout(33, 9, 4, 3);
  site.spot('spawn', 8, 20); site.spot('shop', 20, 31.5);
  for (const [x, z] of [[31.5, 20], [20, 9], [20, 26.6], [26.6, 20.2], [8, 2.8]]) site.spot('enemies', x, z);

  const has = t => want(spec.props, t) > 0;
  if (has('fountain')) site.place('fountain', 20, 20, 0, { lightColor: '#5ed2ff' }, { force: true });
  if (has('gazebo')) site.place('gazebo', 8.2, 8.2, 0, {}, { force: true });
  if (has('pond')) site.place('pond', 8.6, 31.4, 0, {}, { force: true });

  const pools = { lamp: [], bench: [], green: [], frontage: [], overhead: [] };
  for (const x of [2.5, 9, 31, 37.5]) { pools.lamp.push({ x, z: 16.3, rot: 0 }, { x, z: 23.7, rot: 0 }); }
  for (const z of [2.5, 9, 31, 37.5]) { pools.lamp.push({ x: 16.3, z, rot: 0 }, { x: 23.7, z, rot: 0 }); }
  for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2; pools.lamp.push({ x: 20 + Math.cos(a) * 9.3, z: 20 + Math.sin(a) * 9.3, rot: 0, opts: { ignoreKeep: true } }); }
  for (const x of [5.5, 12.5, 27.5, 34.5]) { pools.bench.push({ x, z: 16.0, rot: PI }, { x, z: 24.0, rot: 0 }); }
  for (const z of [5.5, 12.5, 27.5, 34.5]) { pools.bench.push({ x: 16.0, z, rot: -PI / 2 }, { x: 24.0, z, rot: PI / 2 }); }
  for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2, x = 20 + Math.cos(a) * 7.4, z = 20 + Math.sin(a) * 7.4; pools.bench.push({ x, z, rot: Math.atan2(20 - x, 20 - z), opts: { ignoreKeep: true } }); }
  for (const [x, z] of [[13.5, 6], [3.5, 12.5], [12.6, 26.5], [4, 25.8], [13.4, 36.5]]) pools.green.push({ x, z, rot: 0 });
  pools.frontage = slots([[15.6, 2.2, 0], [24.4, 37.8, PI], [37.8, 15.2, 0], [2.2, 24.8, PI]]);

  const quads = [[.8, 1.6, 15.4, 14.6], [24, 1.6, 15.2, 14.6], [.8, 24, 15.4, 14.4], [24, 24, 15.2, 14.4]];
  // flowerbeds in a formal grid in the south-east garden
  const beds = want(spec.props, 'flowerbed');
  const bedSlots = slots([[28, 30.5], [32.2, 30.5], [36.4, 30.5], [28, 35.5], [32.2, 35.5], [36.4, 35.5], [28.6, 9], [12, 30]]);
  site.fill({ type: 'flowerbed', quantity: beds, color: null, params: {} }, bedSlots);
  const rest = spec.props.filter(p => !['fountain', 'gazebo', 'pond', 'flowerbed', 'lantern_string'].includes(p.type));
  // trees: get fairy lights now and then
  for (const p of rest) if (p.type === 'tree') p.params = { ...p.params };
  fillProps(site, rest.map(p => p.type === 'tree' ? { ...p, params: { ...p.params, fairyLights: true } } : p).filter(p => p.type !== 'tree'), pools, quads);
  const trees = rest.filter(p => p.type === 'tree').reduce((a, p) => a + p.quantity, 0);
  const treeReq = rest.find(p => p.type === 'tree') || { type: 'tree', color: null, params: {} };
  let placedTrees = 0;
  for (let k = 0; k < trees * 40 && placedTrees < trees; k++) {
    const [x, z, w, d] = site.pick(quads);
    const fairy = site.chance(.35);
    if (site.place('tree', x + site.R(0, w), z + site.R(0, d), 0, { color: treeReq.color, params: { ...treeReq.params, fairyLights: fairy, fairyColor: site.pick(['#fff0a8', '#ff9ad8', '#9af8ff']) } }, { margin: .05 })) placedTrees++;
  }
  // lantern strings across the paths
  const nStr = want(spec.props, 'lantern_string');
  [[16.4, 5, 7.2, 0], [16.4, 34.5, 7.2, 0], [5, 16.4, 0, 7.2], [34.5, 16.4, 0, 7.2]].slice(0, nStr).forEach(([x, z, dx, dz]) =>
    site.place('lantern_string', x, z, 0, { params: { y: 3.1, to: [dx, 0, dz], sag: .5, colors: ['#7dffc3', '#ff8ad8', '#ffe066', '#9ab8ff'] } }, { force: true, noOcc: true }));
  // boundary hedges (north/south) leave the path openings
  for (const [x, z, L] of [[8.4, .55, 15.6], [31.6, .55, 15.6], [8.4, 39.45, 15.6], [31.6, 39.45, 15.6]]) site.place('hedge', x, z, 0, { params: { length: L } }, { force: true });
}

const LAYOUTS = { night_market: layoutNightMarket, city: layoutCity, park: layoutPark };

/* ------------------------------------------------------------------ backdrop outside the playable area */
function backdrop(site, width, rand) {
  const variants = ['apartment', 'hotel', 'noodle', 'brick', 'karaoke', 'apartment', 'tea', 'pharmacy', 'convenience'];
  let x = -7.5;
  while (x < width + 7.5) {
    const w = 5 + rand() * 2.4;
    site.building(x + w / 2 - site.ox, -4.5, w - .1, 7, 0, { variant: variants[Math.floor(rand() * variants.length)] }, { outside: true, decor: true, minFloors: 3, params: { lod: 'low' } });
    x += w;
  }
  let z = 0;
  while (z < REGION) {
    const w = 5 + rand() * 2;
    site.building(-4.4 - site.ox, z + w / 2, w - .1, 7, PI / 2, { variant: variants[Math.floor(rand() * variants.length)] }, { outside: true, decor: true, minFloors: 2, params: { lod: 'low' } });
    z += w;
  }
  for (let xx = 2; xx < width; xx += 9) {
    site.place('street_lamp', xx - site.ox, 41.2, PI, {}, { force: true, outside: true, decor: true });
    site.place('hedge', xx + 4.5 - site.ox, 40.9, 0, { params: { length: 6 } }, { force: true, outside: true, decor: true });
  }
}

/* ------------------------------------------------------------------ collision helpers shared with the engine */
export function buildCollision(world) {
  const cell = 4, grid = new Map(), rects = [], owner = [], dead = new Set(); // owner[i]＝這個矩形屬於哪個物件；dead＝被打壞的物件 id
  for (const o of world.objects || []) {
    if (!o.solid) continue;
    const list = o.colliders || [[o.position[0], o.position[2], o.size?.[0] || 0, o.size?.[2] || 0]];
    for (const [cx, cz, w, d] of list) if (w > 0 && d > 0) { rects.push([cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2]); owner.push(o.id); }
  }
  rects.forEach((r, i) => {
    for (let gx = Math.floor(r[0] / cell); gx <= Math.floor(r[2] / cell); gx++)
      for (let gz = Math.floor(r[1] / cell); gz <= Math.floor(r[3] / cell); gz++) { const k = gx + ',' + gz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
  });
  const { width, depth } = world.worldSize;
  const valid = (x, z, r = .37) => {
    if (x < r || z < r || x > width - r || z > depth - r) return false;
    for (let gx = Math.floor((x - r) / cell); gx <= Math.floor((x + r) / cell); gx++)
      for (let gz = Math.floor((z - r) / cell); gz <= Math.floor((z + r) / cell); gz++) {
        const ids = grid.get(gx + ',' + gz); if (!ids) continue;
        for (const i of ids) { if (dead.size && dead.has(owner[i])) continue; const q = rects[i]; if (x > q[0] - r && x < q[2] + r && z > q[1] - r && z < q[3] + r) return false; }
      }
    return true;
  };
  valid.destroy = id => dead.add(id); // 建築被打壞後，這塊地變成可以走過去
  return valid;
}
export function checkConnectivity(world, valid = buildCollision(world)) {
  const step = .5, { width, depth } = world.worldSize, W = Math.ceil(width / step), D = Math.ceil(depth / step);
  const seen = new Uint8Array(W * D), q = [];
  const idx = (x, z) => Math.floor(z / step) * W + Math.floor(x / step);
  const start = world.spawnPoints[0];
  if (!valid(start[0], start[2])) return { ok: false, reason: 'spawn blocked', unreachable: [start] };
  seen[idx(start[0], start[2])] = 1; q.push([Math.floor(start[0] / step), Math.floor(start[2] / step)]);
  while (q.length) {
    const [i, j] = q.pop();
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= D) continue;
      const k = b * W + a; if (seen[k]) continue;
      if (!valid(a * step + step / 2, b * step + step / 2)) continue;
      seen[k] = 1; q.push([a, b]);
    }
  }
  const targets = [...world.spawnPoints, ...(world.enemySpots || []), world.shop.position];
  const unreachable = targets.filter(p => {
    const i = Math.floor(p[0] / step), j = Math.floor(p[2] / step);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (seen[(j + b) * W + (i + a)]) return false;
    return true;
  });
  let open = 0; for (const v of seen) open += v;
  return { ok: !unreachable.length, unreachable, reachableArea: +(open * step * step).toFixed(1) };
}

/* ------------------------------------------------------------------ main entry */
export function generateWorld(specs, seed = 12345) {
  if (!Array.isArray(specs)) specs = [specs];
  specs = specs.slice(0, 6);
  if (!specs.length) specs = [DEFAULT_TEMPLATES.night_market];
  const random = rng(seed);
  const width = REGION * specs.length, depth = REGION;
  const regions = [], objects = [], ground = [], spawn = [], enemies = [], shops = [], issues = [];

  specs.forEach((raw, i) => {
    const spec = normalizeSceneSpec(raw);
    issues.push(...spec.issues.map(m => `[${spec.sceneId}] ${m}`));
    const site = new Site(`${spec.sceneId}_${i}`, i * REGION, random, spec.theme);
    try { LAYOUTS[spec.sceneType](site, spec); }
    catch (err) {
      console.warn('[world-generator] layout failed, using default template', err);
      issues.push(`[${spec.sceneId}] 生成失敗，改用預設模板`);
      site.objects.length = site.ground.length = site.occ.length = site.keep.length = 0;
      site.spots = { spawn: [], enemies: [], shop: null };
      const fb = normalizeSceneSpec(DEFAULT_TEMPLATES[spec.sceneType] || DEFAULT_TEMPLATES.night_market);
      LAYOUTS[fb.sceneType](site, fb);
    }
    regions.push({ id: site.id, type: spec.sceneType, bounds: [i * REGION, 0, REGION, REGION], ...spec.theme, features: spec.features });
    objects.push(...site.objects); ground.push(...site.ground);
    spawn.push(...site.spots.spawn); enemies.push(...site.spots.enemies); shops.push(site.spots.shop);
  });
  const deco = new Site('backdrop', 0, random, { accentColor: '#ff6fc1', lightColor: '#ffd46c' });
  backdrop(deco, width, random);
  objects.push(...deco.objects);
  // region seams: open connectors along the main street (z 17..23) are guaranteed by every layout

  const shop = { position: shops[Math.floor((shops.length - 1) / 2)] || [width / 2, 0, 20], radius: 1.65 };
  const world = {
    version: 3, seed, worldSize: { width, depth }, regions, ground, objects,
    spawnPoints: spawn.length ? spawn : [[4, 0, 20]], enemySpots: enemies, shop,
    meta: { style: 'stylized-neon-diorama', issues },
  };
  world.meta.connectivity = checkConnectivity(world);
  if (!world.meta.connectivity.ok) console.warn('[world-generator] connectivity', world.meta.connectivity);
  return world;
}
