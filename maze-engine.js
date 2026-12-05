// Glitch Arena Engine v3 — stylized isometric diorama renderer + MOBA-style arena gameplay.
// Public API is unchanged from v2 (loadMap / addPlayer / setMovement / attack / reset / teleport / syncPlayers …).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createAsset } from './engine/asset-factory.js';
import { buildGround, buildApron } from './engine/ground-factory.js';
import { batchAssets } from './engine/batcher.js';
import { applyTheme } from './engine/theme-manager.js';
import { PostFX } from './engine/post-fx.js';
import { attachModel } from './engine/model-library.js';
import { generateWorld, normalizeSceneSpec, buildCollision, checkConnectivity, DEFAULT_TEMPLATES } from './engine/world-generator.js';
import { G, M, put, TEX, neonPlane, B, C } from './engine/materials.js';
import { InputManager } from './systems/InputManager.js';
import { CameraController } from './systems/CameraController.js';
import { WorldCollision, CharacterCollider } from './characters/core/CharacterCollider.js';
import { CharacterController } from './characters/core/CharacterController.js';
import { getCharacterConfig, STATES } from './characters/config/characterConfig.js';
import { HERO_BUILDERS } from './characters/heroes/WindHero.js';

export { generateWorld, normalizeSceneSpec, checkConnectivity, DEFAULT_TEMPLATES };

const ELEMENTS = { metal: 0xdde6ef, wood: 0x65e28b, water: 0x49bbff, fire: 0xff7540, earth: 0xe9b64e };
const COUNTERS = { metal: 'wood', wood: 'earth', earth: 'water', water: 'fire', fire: 'metal' };
export function calculateDamage(base, attack, defense) {
  return Math.round(Math.max(0, base) * (COUNTERS[attack] === defense ? 1.5 : COUNTERS[defense] === attack ? 0.7 : 1));
}

export const QUALITY = {
  high: { pixelRatio: 2, shadow: 2048, bloom: true, lights: 10, label: '高畫質' },
  low: { pixelRatio: 1, shadow: 1024, bloom: false, lights: 5, label: '省電模式' },
};
export function detectQuality() {
  const coarse = matchMedia?.('(pointer: coarse)').matches, small = Math.min(screen.width, screen.height) < 820;
  return (coarse && small) || (navigator.deviceMemory || 8) <= 4 ? 'low' : 'high';
}

function disposeGeometries(root) {
  root?.traverse?.(o => { if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose?.(); });
  root?.removeFromParent?.();
}
function legacyGround(world) {
  return (world.regions || []).map(r => ({ kind: 'rect', tex: r.type === 'park' ? 'grass' : r.type === 'city' ? 'sidewalk' : 'paving', rect: r.bounds, y: 0 }));
}

const IDLE_INPUT = Object.freeze({ axis: Object.freeze({ x: 0, y: 0 }), run: false, jump: false });

export class MazeEngine {
  constructor(container, { onEvent = () => {}, demoCombat = true, theme = {}, quality = 'auto', hero = 'wind_hero', heroOverrides = {} } = {}) {
    this.container = container; this.onEvent = onEvent; this.demoCombat = demoCombat;
    this.heroId = hero; this.heroOverrides = heroOverrides; // hero = null → legacy capsule avatar
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-6, 6, 8, -8, .1, 220);
    this.cameraCtl = new CameraController(this.camera, { zoom: 6.4, minZoom: 4.4, maxZoom: 10 });
    this.cameraCtl.onZoom = () => this._updateProjection();
    this.offset = this.cameraCtl.offset;
    this.follow = this.cameraCtl.follow;
    this.inputs = new InputManager(window);
    this._unbindWheel = this.cameraCtl.bindWheel(container);

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(r.domElement);

    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; pm.dispose();
    this.lights = new THREE.Group(); this.scene.add(this.lights);
    const { theme: t, moon } = applyTheme(this.scene, theme, this.lights);
    this.theme = t; this.moon = moon;
    this.scene.environmentIntensity = t.envIntensity;
    r.toneMappingExposure = t.exposure;
    this.moonDir = new THREE.Vector3(...t.moonDir).normalize();

    this.worldGroup = new THREE.Group(); this.scene.add(this.worldGroup);
    this.players = new Map(); this.effects = []; this.facing = new THREE.Vector3(1, 0, 0);
    this.lastAttack = -Infinity; this.last = performance.now();
    this.anchors = []; this.anims = []; this.occluders = []; this.pool = []; this.collision = null;
    this.frameStats = { t: 0, n: 0, slow: 0 };
    this._input = { axis: null, run: false, jump: false }; this._camGoal = new THREE.Vector3();
    this.setQuality(quality);
    this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(container); this.resize();
    r.setAnimationLoop(t2 => this.update(t2));
  }

  /* ---------------------------------------------------------------- quality / sizing */
  setQuality(q = 'auto') {
    this.autoQuality = q === 'auto';
    const name = q === 'auto' ? detectQuality() : (QUALITY[q] ? q : 'high');
    this.quality = name; const Q = QUALITY[name];
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.pixelRatio));
    if (this.moon) { this.moon.shadow.mapSize.set(Q.shadow, Q.shadow); this.moon.shadow.map?.dispose(); this.moon.shadow.map = null; }
    this.post?.dispose(); this.post = null;
    if (Q.bloom) this.post = new PostFX(this.renderer, this.scene, this.camera, this.theme.bloom);
    for (const l of this.pool) l.removeFromParent();
    this.pool = Array.from({ length: Q.lights }, () => { const l = new THREE.PointLight(0xffffff, 0, 8, 2); l.userData = { anchor: null, target: 0 }; this.scene.add(l); return l; });
    this.lightTimer = 0;
    this.resize();
    this.onEvent({ type: 'quality', quality: name, label: Q.label });
    return name;
  }
  get viewHeight() { return this.cameraCtl.zoom; }
  _updateProjection() {
    const w = this.container.clientWidth, h = this.container.clientHeight; if (!w || !h) return;
    const a = w / h, vh = this.cameraCtl.zoom * (a < .8 ? 1.22 : a > 1.6 ? .92 : 1);
    Object.assign(this.camera, { left: -vh * a, right: vh * a, top: vh, bottom: -vh });
    this.camera.updateProjectionMatrix();
  }
  setZoom(z) { this.cameraCtl.setZoom(z); }
  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight; if (!w || !h) return;
    this._updateProjection();
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, this.renderer.getPixelRatio());
  }

  /* ---------------------------------------------------------------- world */
  loadMap(world) {
    if (!world?.worldSize || !Array.isArray(world.objects) || !world.spawnPoints?.length) throw Error('WorldSpec 格式錯誤');
    const t0 = performance.now();
    this.world = world;
    this._clearOcclusion();
    disposeGeometries(this.worldGroup); this.apron?.removeFromParent();
    for (const p of this.players.values()) this._disposePlayer(p);
    this.players.clear(); this.localId = null;
    for (const e of this.effects) disposeGeometries(e.mesh); this.effects = []; this.lastAttack = -Infinity;

    const assets = [...buildGround(world.ground?.length ? world.ground : legacyGround(world))];
    for (const o of world.objects) {
      const a = createAsset(o);
      if (typeof o.params?.model === 'string') { a.userData.batch = 'none'; a.userData.modelUrl = o.params.model; a.userData.modelFit = o.footprint || o.size; }
      assets.push(a);
    }
    if (world.shop) assets.push(this._makeShop(world.shop));
    const res = batchAssets(assets, { chunk: 20 });
    this.worldGroup = res.root; this.scene.add(this.worldGroup);
    for (const a of assets) if (a.userData.modelUrl) attachModel(a, a.userData.modelUrl, a.userData.modelFit);
    this.apron = buildApron(world.worldSize.width, world.worldSize.depth); this.scene.add(this.apron);
    this.anchors = res.lights; this.anims = res.anims; this.occluders = res.occluders;
    this.collision = new WorldCollision(world, buildCollision(world));
    this.lastShop = 0; this.currentRegion = null; this.lightTimer = 0;
    for (const l of this.pool) { l.intensity = 0; l.userData.anchor = null; l.userData.target = 0; }
    this.stats = { buildMs: Math.round(performance.now() - t0), objects: world.objects.length, anchors: this.anchors.length, occluders: this.occluders.length, meshes: 0 };
    this.worldGroup.traverse(o => { if (o.isMesh) this.stats.meshes++; });
    this.onEvent({ type: 'loaded', stats: this.stats, issues: world.meta?.issues || [] });
  }

  _makeShop(shop) {
    const g = new THREE.Group(); g.userData = { lights: [], anims: [], batch: 'none' };
    const [x, , z] = shop.position; g.position.set(x, 0, z);
    put(g, G.cyl(2.0, 2.15, .16, 6), M.std('#232836', .35, .6), 0, .08, 0);
    put(g, G.cyl(1.75, 1.75, .04, 6), M.std('#151a24', .2, .4), 0, .18, 0);
    put(g, G.ring(shop.radius - .14, shop.radius, 6), M.neon('#54ffd1', 2.6), 0, .205, 0, -Math.PI / 2, 0, Math.PI / 6);
    put(g, G.ring(.5, .58, 32), M.neon('#ff6fd0', 2.2), 0, .205, 0, -Math.PI / 2);
    const holo = new THREE.Mesh(G.cyl(1.25, 1.25, 2.6, 24, true), new THREE.MeshBasicMaterial({ color: new THREE.Color('#54ffd1').multiplyScalar(.5), transparent: true, opacity: .22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    holo.position.y = 1.5; g.add(holo);
    const icon = put(g, new THREE.OctahedronGeometry(.32), M.neon('#54ffd1', 2.6), 0, 1.7, 0);
    icon.userData.dynamic = true; g.userData.anims.push({ type: 'spin', obj: icon });
    for (const s of [-1, 1]) C(g, .05, 2.4, M.metal('#5a6470'), s * 1.2, 0, -2.1, 8);
    B(g, 2.6, .7, .12, M.std('#1d1828', .6), 0, 2.1, -2.1, .03);
    neonPlane(g, '改造站', '#54ffd1', .55, 0, 2.45, -2.03, 0, { k: 2.4 });
    g.userData.lights.push({ p: [0, 1.6, 0], color: '#54ffd1', intensity: 1.4, distance: 8 });
    put(g, G.plane(1, 1), M.decal('#54ffd1', .5), 0, .03, 0, -Math.PI / 2, 0, 0, 7, 7, 1);
    return g;
  }

  /* ---------------------------------------------------------------- players */
  addPlayer({ id, position, hp = 100, color: col, element = 'fire', local = false, hero }) {
    if (this.players.has(id)) this.removePlayer(id);
    const heroId = hero !== undefined ? hero : local ? this.heroId : null;
    if (heroId) {
      try { return this._addHero({ id, position, hp, local, heroId }); }
      catch (err) { console.error('[hero] failed to create character, using legacy avatar', err); this.onEvent({ type: 'characterLoad', phase: 'fallback', error: err.message }); }
    }
    const c = col || (local ? 0x45d9ff : ELEMENTS[element] || 0xf66b63);
    const g = new THREE.Group(), model = new THREE.Group(); g.add(model);
    const suit = new THREE.MeshStandardMaterial({ color: local ? '#1d2b44' : '#2b1d2c', roughness: .45, metalness: .3 });
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.2) });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(.3, .5, 6, 14), suit); body.position.y = .62; model.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.27, 18, 12), new THREE.MeshStandardMaterial({ color: '#f1d9c4', roughness: .6 })); head.position.y = 1.28; model.add(head);
    const hood = new THREE.Mesh(new THREE.SphereGeometry(.3, 18, 10, 0, Math.PI * 2, 0, Math.PI * .55), suit); hood.position.y = 1.3; model.add(hood);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(.36, .09, .12), glow); visor.position.set(0, 1.3, .22); model.add(visor);
    const belt = new THREE.Mesh(new THREE.TorusGeometry(.31, .035, 6, 20), glow); belt.rotation.x = Math.PI / 2; belt.position.y = .55; model.add(belt);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(.34, .4, .18), suit); pack.position.set(0, .78, -.3); model.add(pack);
    const core = new THREE.Mesh(new THREE.BoxGeometry(.12, .2, .03), glow); core.position.set(0, .8, -.4); model.add(core);
    model.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    const ring = new THREE.Mesh(new THREE.RingGeometry(.48, .56, 36), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.6), side: THREE.DoubleSide, transparent: true, opacity: .9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = .06; g.add(ring);
    if (local) {
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(.14, .34, 3), glow); arrow.rotation.x = Math.PI / 2; arrow.position.set(0, .07, .78); arrow.scale.y = .4; model.add(arrow);
    }
    const halo = new THREE.Mesh(G.plane(1, 1), M.decal('#' + new THREE.Color(c).getHexString(), .5)); halo.rotation.x = -Math.PI / 2; halo.position.y = .04; halo.scale.set(2.4, 2.4, 1); g.add(halo);
    const shadow = new THREE.Mesh(G.plane(1, 1), M.blob(.6)); shadow.rotation.x = -Math.PI / 2; shadow.position.y = .045; shadow.scale.set(1.1, 1.1, 1); g.add(shadow);
    const bg = new THREE.Mesh(new THREE.BoxGeometry(1, .1, .02), new THREE.MeshBasicMaterial({ color: 0x141b24 })); bg.position.y = 1.95;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1, .08, .03), new THREE.MeshBasicMaterial({ color: new THREE.Color(local ? '#6dffb0' : '#ff6d7a').multiplyScalar(1.3) })); bar.position.y = 1.95;
    const barRoot = new THREE.Group(); barRoot.add(bg); bar.position.z = .02; bg.position.y = bar.position.y = 0; barRoot.position.y = 1.95; barRoot.add(bar); g.add(barRoot);
    g.position.set(...position);
    this.scene.add(g);
    const p = { id, mesh: g, model, hp, bar, barRoot, element, spawn: [...position], hit: 0 };
    this.players.set(id, p); this.setHP(p, hp);
    if (!local) model.rotation.y = Math.random() * Math.PI * 2;
    if (local) { this.localId = id; this.follow.copy(g.position); this._placeCamera(); }
    return p;
  }
  /* Playable character: model (BaseCharacter subclass) + shared controller / collider. */
  _addHero({ id, position, hp, local, heroId }) {
    const config = getCharacterConfig(heroId, this.heroOverrides);
    const Builder = HERO_BUILDERS[config.model.builder];
    if (!Builder) throw Error(`no model builder "${config.model.builder}"`);
    const hero = new Builder(config, { onEvent: this.onEvent }).init();
    const collider = new CharacterCollider(config.collision, config.movement.stepHeight);
    collider.setWorld(this.collision);
    const controller = new CharacterController(hero, collider);
    const g = hero.root, own = [];
    // ground decals stay on the terrain while the body jumps
    const decals = new THREE.Group(); g.add(decals);
    const c = new THREE.Color(local ? 0x45d9ff : 0xff6d7a);
    const ringMat = new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(1.6), side: THREE.DoubleSide, transparent: true, opacity: .85, depthWrite: false });
    const ring = new THREE.Mesh(G.ring(.44, .5, 36), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = .06; decals.add(ring);
    const halo = new THREE.Mesh(G.plane(1, 1), M.decal('#2fe0c4', .45)); halo.rotation.x = -Math.PI / 2; halo.position.y = .04; halo.scale.set(2.2, 2.2, 1); decals.add(halo);
    const shadow = new THREE.Mesh(G.plane(1, 1), M.blob(.6)); shadow.rotation.x = -Math.PI / 2; shadow.position.y = .045; shadow.scale.set(1.05, 1.05, 1); decals.add(shadow);
    const bgMat = new THREE.MeshBasicMaterial({ color: 0x141b24 }), barMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(local ? '#6dffb0' : '#ff6d7a').multiplyScalar(1.3) });
    const bg = new THREE.Mesh(new THREE.BoxGeometry(1, .1, .02), bgMat);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1, .08, .03), barMat); bar.position.z = .02;
    const barRoot = new THREE.Group(); barRoot.position.y = 2.05; barRoot.add(bg, bar); g.add(barRoot);
    own.push(ringMat, bgMat, barMat, bg.geometry, bar.geometry);
    for (const m of [ring, halo, shadow, bg, bar]) m.userData.noShadow = true;
    const spawn = this.collision ? this.collision.findSafeSpawn(position, config.collision.radius) : [...position];
    this.scene.add(g);
    controller.teleport(...spawn);
    const p = { id, mesh: g, model: hero.model, hero, controller, decals, shadow, own, hp, bar, barRoot, element: config.element, spawn, hit: 0, config };
    this.players.set(id, p); this.setHP(p, hp);
    if (local) { this.localId = id; this.cameraCtl.snap(g.position); this._placeCamera(); }
    else controller.setYaw(Math.random() * Math.PI * 2);
    return p;
  }
  _disposePlayer(p) {
    if (!p.hero) return disposeGeometries(p.mesh);
    for (const r of p.own) r.dispose();
    p.decals.removeFromParent(); p.barRoot.removeFromParent();
    p.hero.dispose();
  }
  removePlayer(id) { const p = this.players.get(id); if (p) { this._disposePlayer(p); this.players.delete(id); } }
  setHP(p, hp) {
    const prev = p.hp;
    p.hp = Math.max(0, Math.min(100, hp)); p.bar.scale.x = Math.max(.001, p.hp / 100); p.bar.position.x = (p.hp / 100 - 1) / 2;
    if (!p.hero) { p.mesh.visible = p.hp > 0; return; }
    const h = p.hero; h.hp = p.hp;
    if (p.hp <= 0 && h.alive) { h.alive = false; h.animator?.trigger(STATES.DEATH); }
    else if (p.hp > 0 && !h.alive) h.revive(p.hp);
    else if (p.hp < prev) h.animator?.trigger(STATES.HIT);
  }
  /** Analog movement (joystick). Keyboard is read directly by the InputManager. */
  setMovement(x, y) { this.inputs.setAnalog(x, y); }
  jump() { this.inputs.pressJump(); }
  valid(x, z, r = .37) { return !!this.collision && this.collision.isFree(x, z, r); }
  get localPlayer() { return this.players.get(this.localId); }
  teleport(id, position) {
    const p = this.players.get(id); if (!p) return;
    if (p.controller) p.controller.teleport(...position); else p.mesh.position.set(...position);
    if (id === this.localId) { this.cameraCtl.snap(p.mesh.position); this._placeCamera(); }
  }
  reset() { const p = this.players.get(this.localId); if (p) { this.teleport(p.id, p.spawn); this.setHP(p, 100); } for (const e of this.players.values()) this.setHP(e, 100); }
  syncPlayers(states) { for (const s of states) { let p = this.players.get(s.id); if (!p) p = this.addPlayer(s); if (s.position) p.mesh.position.set(...s.position); if (s.hp != null) this.setHP(p, s.hp); if (s.element) p.element = s.element; } }

  /* ---------------------------------------------------------------- combat */
  attack({ element = 'fire', damage = 20, range = 3, angle = 100, cooldown = 650 } = {}) {
    const p = this.players.get(this.localId), now = performance.now();
    if (!p || !p.hp || now - this.lastAttack < cooldown) return false;
    this.lastAttack = now; p.element = element;
    p.hero?.play(STATES.ATTACK);
    const origin = p.mesh.position.clone(), dir = this.facing.clone();
    const shape = new THREE.Shape(); shape.moveTo(0, 0);
    for (let i = 0; i <= 40; i++) { const a = -angle * Math.PI / 360 + i * angle * Math.PI / 180 / 40; shape.lineTo(Math.cos(a) * range, -Math.sin(a) * range); }
    shape.closePath();
    const color = new THREE.Color(ELEMENTS[element] || 0xffffff);
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.8), transparent: true, opacity: .5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    m.rotation.order = 'YXZ'; m.rotation.x = -Math.PI / 2; m.rotation.y = -Math.atan2(dir.z, dir.x);
    m.position.copy(origin); m.position.y = .1;
    this.scene.add(m); this.effects.push({ mesh: m, end: now + 380, dur: 380, op: .5 });
    const flash = new THREE.PointLight(color, 12, 6, 2); flash.position.copy(origin).add(new THREE.Vector3(0, 1, 0)).addScaledVector(dir, 1.2);
    this.scene.add(flash); this.effects.push({ mesh: flash, end: now + 220, dur: 220, light: 12 });
    const hits = [];
    if (this.demoCombat) {
      for (const e of this.players.values()) {
        if (e === p || !e.hp) continue;
        const delta = e.mesh.position.clone().sub(origin), dist = delta.length();
        if (dist > range || dist < .001 || delta.normalize().dot(dir) < Math.cos(angle * Math.PI / 360)) continue;
        let blocked = false;
        for (let t = .15; t < dist; t += .15) if (!this.valid(origin.x + delta.x * t, origin.z + delta.z * t, .01)) { blocked = true; break; }
        if (blocked) continue;
        const amount = calculateDamage(damage, element, e.element); this.setHP(e, e.hp - amount); e.hit = now;
        hits.push({ id: e.id, damage: amount, hp: e.hp });
      }
    }
    this.onEvent({ type: 'attack', element, hits, origin: origin.toArray(), direction: dir.toArray() });
    return true;
  }

  /* ---------------------------------------------------------------- per-frame systems */
  _placeCamera() {
    this.cameraCtl.apply();
    if (this.moon) {
      // follow the player with the shadow frustum, snapped to texels to avoid shimmering
      const texel = 34 / this.moon.shadow.mapSize.x, f = this.follow;
      const sx = Math.round(f.x / texel) * texel, sz = Math.round(f.z / texel) * texel;
      this.moon.target.position.set(sx, 0, sz);
      this.moon.position.set(sx, 0, sz).addScaledVector(this.moonDir, 40);
      this.moon.target.updateMatrixWorld();
    }
  }
  _worldTriggers(dt, now, p) {
    const shop = this.world?.shop;
    if (shop && now - this.lastShop > 1500 && Math.hypot(p.mesh.position.x - shop.position[0], p.mesh.position.z - shop.position[2]) < shop.radius) {
      this.lastShop = now; this.onEvent({ type: 'shop', playerId: p.id }); if (this.demoCombat) this.teleport(p.id, p.spawn);
    }
    const region = this.world?.regions.find(r => { const [x, z, w, d] = r.bounds; return p.mesh.position.x >= x && p.mesh.position.x < x + w && p.mesh.position.z >= z && p.mesh.position.z < z + d; });
    if (region?.id !== this.currentRegion) { this.currentRegion = region?.id; this.onEvent({ type: 'region', region }); }
    this._updateOcclusion(dt, p);
  }
  _groundDecals(p) {
    const c = p.controller, pos = p.mesh.position, g = c.collider.groundAt(pos.x, pos.z);
    p.decals.position.y = Math.min(0, g - pos.y);
    const k = Math.max(.35, 1 - (pos.y - g) * .35); p.shadow.scale.set(1.05 * k, 1.05 * k, 1);
  }
  _updateLights(dt) {
    const base = this.theme.lightBase;
    this.lightTimer -= dt;
    if (this.lightTimer <= 0 && this.anchors.length) {
      this.lightTimer = .25;
      const f = this.follow, n = this.pool.length;
      const near = [];
      for (const a of this.anchors) { const d = (a.p.x - f.x) ** 2 + (a.p.z - f.z) ** 2; if (d < 260) near.push([d / (a.intensity || 1), a]); }
      near.sort((a, b) => a[0] - b[0]);
      const pick = new Set(near.slice(0, n).map(x => x[1]));
      const taken = new Set();
      for (const l of this.pool) { const a = l.userData.anchor; if (a && pick.has(a)) taken.add(a); else { l.userData.anchor = null; l.userData.target = 0; } }
      for (const a of pick) {
        if (taken.has(a)) continue;
        const l = this.pool.find(x => !x.userData.anchor && x.intensity < .05) || this.pool.find(x => !x.userData.anchor);
        if (!l) break;
        l.userData.anchor = a; l.position.copy(a.p); l.color.set(a.color); l.distance = (a.distance || 7) * 1.25;
        l.intensity = 0; l.userData.target = (a.intensity || 1) * base;
      }
    }
    const k = Math.min(1, dt * 5);
    for (const l of this.pool) l.intensity += (l.userData.target - l.intensity) * k;
  }
  _updateOcclusion(dt, p) {
    const dir = this._camDir ||= new THREE.Vector3();
    dir.copy(this.offset).normalize();
    const ray = this._ray ||= new THREE.Ray(), pts = [p.mesh.position.clone().setY(.35), p.mesh.position.clone().setY(1.35)];
    const box = this._box ||= new THREE.Box3();
    for (const o of this.occluders) {
      if (!o.box) continue;
      let hit = false;
      if (Math.abs(o.box.min.x - p.mesh.position.x) < 30 && Math.abs(o.box.min.z - p.mesh.position.z) < 30) {
        box.copy(o.box).expandByScalar(.2); box.max.y -= .7;
        for (const pt of pts) { ray.set(pt, dir); if (!box.containsPoint(pt) && ray.intersectsBox(box)) { hit = true; break; } }
      }
      const target = hit ? (o.kind === 'tree' ? .35 : .28) : 1;
      if (Math.abs(target - o.opacity) < .002) continue;
      o.opacity += (target - o.opacity) * Math.min(1, dt * 8);
      if (Math.abs(target - o.opacity) < .01) o.opacity = target;
      this._setOpacity(o, o.opacity);
    }
  }
  _setOpacity(o, v) {
    if (v >= .999) {
      if (o.faded) { o.group.traverse(m => { if (m.isMesh && m.userData.orig) { m.material.dispose(); m.material = m.userData.orig; m.userData.orig = null; } }); o.faded = false; }
      return;
    }
    if (!o.faded) {
      o.group.traverse(m => {
        if (!m.isMesh || m.userData.shadowProxy) return;
        m.userData.orig = m.material;
        const c = m.material.clone(); c.transparent = true; c.depthWrite = !m.material.transparent; c.userData.base = m.material.opacity ?? 1;
        m.material = c;
      });
      o.faded = true;
    }
    o.group.traverse(m => { if (m.isMesh && m.userData.orig) m.material.opacity = m.material.userData.base * v; });
  }
  _clearOcclusion() { for (const o of this.occluders || []) if (o.faded) this._setOpacity(o, 1); }
  _updateAnims(dt, now) {
    const caus = TEX.caustic(); caus.offset.x += dt * .03; caus.offset.y += dt * .017;
    for (const a of this.anims) {
      const o = a.obj; if (!o) continue;
      if (a.type === 'steam') {
        o.userData.base ||= o.position.clone();
        const t = ((now / 1000) * .45 + a.phase) % 1;
        o.position.set(o.userData.base.x + Math.sin(t * 6 + a.phase * 9) * .08, o.userData.base.y + t * 1.1, o.userData.base.z);
        o.scale.setScalar(.35 + t * .7); o.material.opacity = Math.sin(t * Math.PI) * .28;
      } else if (a.type === 'spin') {
        o.userData.base ||= o.position.clone();
        o.rotation.y += dt * 1.6; o.position.y = o.userData.base.y + Math.sin(now / 500) * .12;
      }
    }
  }

  update(now) {
    const dt = Math.max(0, Math.min(.05, (now - this.last) / 1000)); this.last = now;
    const p = this.players.get(this.localId);
    for (const pl of this.players.values()) if (pl.hero && pl !== p) { pl.controller.update(dt, IDLE_INPUT, this.camera); pl.hero.update(dt, pl.controller); this._groundDecals(pl); }
    if (p?.hero) {
      const c = p.controller, im = this.inputs, inp = this._input;
      inp.axis = im.axis; inp.run = im.run; inp.jump = im.consumeJump();
      c.update(dt, inp, this.camera);
      p.hero.update(dt, c);
      this._groundDecals(p);
      if (c.events.includes('outOfWorld')) this.teleport(p.id, p.spawn);
      if (c.inputStrength > .05) this.facing.copy(c.facing);
      const pos = p.mesh.position, ground = c.grounded ? pos.y : c.collider.groundAt(pos.x, pos.z);
      this.cameraCtl.update(dt, this._camGoal.set(pos.x, ground, pos.z), c.velocity);
      this._placeCamera();
      if (p.hp) this._worldTriggers(dt, now, p);
    } else if (p && p.hp) {
      // legacy capsule avatar (engine option hero: null)
      const forward = this.camera.getWorldDirection(new THREE.Vector3()); forward.y = 0; forward.normalize();
      const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
      const ax = this.inputs.axis, v = right.multiplyScalar(ax.x).addScaledVector(forward, -ax.y);
      if (v.lengthSq() > .002) {
        if (v.length() > 1) v.normalize();
        this.facing.copy(v).normalize();
        const pos = p.mesh.position, dx = v.x * 5 * dt, dz = v.z * 5 * dt;
        if (this.valid(pos.x + dx, pos.z)) pos.x += dx;
        if (this.valid(pos.x, pos.z + dz)) pos.z += dz;
        p.model.position.y = Math.abs(Math.sin(now / 90)) * .06;
      } else p.model.position.y *= .8;
      const targetYaw = Math.atan2(this.facing.x, this.facing.z);
      let dy = targetYaw - p.model.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      p.model.rotation.y += dy * Math.min(1, dt * 14);
      this.cameraCtl.update(dt, p.mesh.position);
      this._placeCamera();
      this._worldTriggers(dt, now, p);
    }
    this._updateLights(dt);
    this._updateAnims(dt, now);
    for (const e of this.effects) {
      const k = Math.max(0, (e.end - now) / e.dur);
      if (e.light) e.mesh.intensity = e.light * k; else { e.mesh.material.opacity = k * e.op; e.mesh.scale.setScalar(1 + (1 - k) * .15); }
    }
    this.effects = this.effects.filter(e => { if (now >= e.end) { e.mesh.removeFromParent(); e.mesh.geometry?.dispose(); e.mesh.material?.dispose?.(); e.mesh.dispose?.(); return false; } return true; });
    for (const pl of this.players.values()) {
      pl.barRoot.quaternion.copy(this.camera.quaternion);
      if (pl.hit && !pl.hero) { const k = Math.max(0, 1 - (now - pl.hit) / 250); pl.model.scale.setScalar(1 + k * .15); if (!k) pl.hit = 0; }
    }
    if (this.post) this.post.render(dt); else this.renderer.render(this.scene, this.camera);
    this._watchPerf(dt);
  }
  _watchPerf(dt) {
    if (!this.autoQuality || this.quality !== 'high') return;
    const s = this.frameStats; s.t += dt; s.n++;
    if (s.t > 3) { if (s.t / s.n > 1 / 28) s.slow++; else s.slow = 0; s.t = s.n = 0; if (s.slow >= 2) { s.slow = 0; this.setQuality('low'); this.autoQuality = true; this.quality = 'low'; } }
  }

  destroy() {
    this.renderer.setAnimationLoop(null); this.observer.disconnect();
    this.inputs.dispose(); this._unbindWheel();
    for (const p of this.players.values()) this._disposePlayer(p);
    disposeGeometries(this.worldGroup); this.post?.dispose(); this.renderer.dispose(); this.renderer.domElement.remove();
  }
}
