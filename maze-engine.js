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
import { ThirdPersonCamera } from './systems/ThirdPersonCamera.js';
import { WorldCollision, CharacterCollider } from './characters/core/CharacterCollider.js';
import { CharacterController } from './characters/core/CharacterController.js';
import { getCharacterConfig, STATES, DEFAULT_CHARACTER } from './characters/config/characterConfig.js';
import { HERO_BUILDERS } from './characters/heroes/ChibiHero.js';

export { generateWorld, normalizeSceneSpec, checkConnectivity, DEFAULT_TEMPLATES };

// 鏡頭開關：true＝第三人稱透視鏡頭＋黃昏海岸城市（城市佈滿畫面）；false＝原本的斜上方俯視小方塊。
const THIRD_PERSON = true;
// 原創的黃昏海岸城市配色：粉橘紫的天空、暖色陽光（只在第三人稱模式、且沒有自訂配色時使用）
const SUNSET_THEME = {
  skyTop: '#3a2a78', skyBottom: '#ff9566',
  hemiSky: '#ffb88f', hemiGround: '#3b2a52', hemiIntensity: .85,
  moonColor: '#ffd1a1', moonIntensity: 1.6, moonDir: [-.7, .6, .4],
  envIntensity: .45, exposure: 1.08, fogNear: 45, fogFar: 170,
};

const ELEMENTS = { metal: 0xdde6ef, wood: 0x65e28b, water: 0x49bbff, fire: 0xff7540, earth: 0xe9b64e };
const COUNTERS = { metal: 'wood', wood: 'earth', earth: 'water', water: 'fire', fire: 'metal' };
export function calculateDamage(base, attack, defense) {
  return Math.round(Math.max(0, base) * (COUNTERS[attack] === defense ? 1.5 : COUNTERS[defense] === attack ? 0.7 : 1));
}

export const QUALITY = {
  high: { pixelRatio: 2, shadow: 4096, bloom: true, lights: 12, label: '高畫質' },
  low: { pixelRatio: 1, shadow: 1024, bloom: false, lights: 5, label: '省電模式' },
  mobile: { pixelRatio: 1.5, shadow: 1024, bloom: false, lights: 4, label: '手機畫質', fx: .6 },
  potato: { pixelRatio: .75, shadow: 0, bloom: false, lights: 2, label: '極省（自動）', fx: .3 },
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

/** Fake controller for a network-driven character: eases toward the server pose and exposes speed for the animator. */
class RemoteMotion {
  constructor() { this.velocity = new THREE.Vector3(); this.grounded = true; this.events = []; this.landImpact = 0; this.yaw = 0; this._prev = new THREE.Vector3(); }
  get horizontalSpeed() { return Math.hypot(this.velocity.x, this.velocity.z); }
  step(dt, pl) {
    const pos = pl.mesh.position, k = 1 - Math.exp(-dt * 12);
    this._prev.copy(pos); pos.lerp(pl.net.pos, k);
    if (dt > 0) { const vx = (pos.x - this._prev.x) / dt, vy = (pos.y - this._prev.y) / dt, vz = (pos.z - this._prev.z) / dt; this.velocity.set(this.velocity.x * .6 + vx * .4, vy, this.velocity.z * .6 + vz * .4); }
    let d = pl.net.yaw - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * Math.min(1, dt * 14);
    pl.model.rotation.y = this.yaw;
  }
}
/** Small billboard with a player's name above the HP bar. */
function nameTag(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d'); g.font = 'bold 30px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = '#0b121acc'; g.strokeText(text, 128, 34); g.fillStyle = color; g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  sp.scale.set(1.6, .4, 1); sp.renderOrder = 10; sp.userData.noShadow = true;
  return sp;
}

export class MazeEngine {
  constructor(container, { onEvent = () => {}, demoCombat = true, theme = {}, quality = 'auto', hero = DEFAULT_CHARACTER, heroOverrides = {}, authority = 'local' } = {}) {
    this.container = container; this.onEvent = onEvent; this.demoCombat = demoCombat;
    // authority 'local' = single-player demo (this client applies damage); 'server' = multiplayer: hits are
    // only reported (netHits / netEffect events) and HP changes arrive from the server via setHP().
    this.authority = authority; this.statuses = []; this.spectateId = null;
    this.heroId = hero; this.heroOverrides = heroOverrides; // hero = null → legacy capsule avatar
    this.frameHooks = []; this.attackHook = null; // 外掛功能用：每幀呼叫、攻擊前改參數（見 systems/PropSystem.js）
    this.scene = new THREE.Scene();
    this.thirdPerson = THIRD_PERSON;
    if (this.thirdPerson) {
      this.camera = new THREE.PerspectiveCamera(65, 1, .1, 600);
      this.cameraCtl = new ThirdPersonCamera(this.camera);
    } else {
      this.camera = new THREE.OrthographicCamera(-6, 6, 8, -8, .1, 220);
      this.cameraCtl = new CameraController(this.camera, { zoom: 6.4, minZoom: 4.4, maxZoom: 10 });
    }
    this.cameraCtl.onZoom = () => this._updateProjection();
    this.offset = this.cameraCtl.offset;
    this.follow = this.cameraCtl.follow;
    try {
      const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(r.domElement);

      const pm = new THREE.PMREMGenerator(r);
      const roomEnvironment = new RoomEnvironment();
      try {
        this.environmentTarget = pm.fromScene(roomEnvironment, .04);
        this.scene.environment = this.environmentTarget.texture;
      } finally {
        roomEnvironment.dispose();
        pm.dispose();
      }
      this.lights = new THREE.Group(); this.scene.add(this.lights);
      const { theme: t, moon } = applyTheme(this.scene, this.thirdPerson ? { ...SUNSET_THEME, ...theme } : theme, this.lights);
      // 遠方霧氣：讓城市一路延伸到地平線、邊緣淡入天空顏色（第三人稱才需要）
      if (this.thirdPerson) this.scene.fog = new THREE.Fog(new THREE.Color(t.skyBottom), t.fogNear ?? 45, t.fogFar ?? 170);
      this.theme = t; this.moon = moon;
      this.scene.environmentIntensity = t.envIntensity;
      r.toneMappingExposure = t.exposure;
      this.moonDir = new THREE.Vector3(...t.moonDir).normalize();

      this.worldGroup = new THREE.Group(); this.scene.add(this.worldGroup);
      this.players = new Map(); this.effects = []; this.facing = new THREE.Vector3(1, 0, 0);
      this.lastAttack = -Infinity; this.lastSkill = -Infinity; this.timers = []; this.last = performance.now();
      this.anchors = []; this.anims = []; this.occluders = []; this.pool = []; this.collision = null;
      this.frameStats = { t: 0, n: 0, slow: 0 };
      this._input = { axis: null, run: false, jump: false }; this._camGoal = new THREE.Vector3();
      this.setQuality(quality);
      this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(container); this.resize();
      this.inputs = new InputManager(window);
      this._unbindWheel = this.cameraCtl.bindWheel(container);
      r.setAnimationLoop(t2 => this.update(t2));
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  /* ---------------------------------------------------------------- quality / sizing */
  setQuality(q = 'auto') {
    this.autoQuality = q === 'auto';
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const name = q === 'auto' ? (coarse ? 'mobile' : detectQuality()) : (QUALITY[q] ? q : 'high');
    this.quality = name; const Q = QUALITY[name];
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.pixelRatio));
    if (this.moon) { this.moon.castShadow = Q.shadow > 0; if (Q.shadow) this.moon.shadow.mapSize.set(Q.shadow, Q.shadow); this.moon.shadow.map?.dispose(); this.moon.shadow.map = null; }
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
    const a = w / h;
    if (this.thirdPerson) { this.camera.aspect = a; this.camera.fov = a < .8 ? 78 : 65; this.camera.updateProjectionMatrix(); return; }
    const vh = this.cameraCtl.zoom * (a < .8 ? 1.22 : a > 1.6 ? .92 : 1);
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
    for (const e of this.effects) disposeGeometries(e.mesh); this.effects = []; this.timers = []; this.lastAttack = this.lastSkill = -Infinity;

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
    // 第三人稱：高牆會擋住鏡頭時，鏡頭往主角靠近（不再把建築變透明）
    if (this.cameraCtl.blockers) this.cameraCtl.blockers = (world.objects || []).filter(o => o.type === 'building' && o.solid).map(o => { const w = o.size[0] || 0, d = o.size[2] || 0; return { id: o.id, r: [o.position[0] - w / 2, o.position[2] - d / 2, o.position[0] + w / 2, o.position[2] + d / 2] }; });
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
  addPlayer({ id, position, hp = 100, color: col, element = 'fire', local = false, hero, remote = false, name = '', kind }) {
    if (this.players.has(id)) this.removePlayer(id);
    const heroId = hero !== undefined ? hero : local ? this.heroId : null;
    if (heroId) {
      try { return this._addHero({ id, position, hp, local, heroId, remote, name }); }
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
    const p = { id, mesh: g, model, hp, bar, barRoot, element, spawn: [...position], hit: 0, kind: kind || (local ? 'player' : 'capsule') };
    this.players.set(id, p); this.setHP(p, hp);
    if (!local) model.rotation.y = Math.random() * Math.PI * 2;
    if (local) { this.localId = id; this.follow.copy(g.position); this._placeCamera(); }
    return p;
  }
  /* Playable character: model (BaseCharacter subclass) + shared controller / collider. */
  _addHero({ id, position, hp, local, heroId, remote = false, name = '' }) {
    const config = getCharacterConfig(heroId, local ? this.heroOverrides : {});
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
    if (name) { const tag = nameTag(name, local ? '#6dffb0' : config.color); tag.position.y = .26; barRoot.add(tag); own.push(tag.material, tag.material.map); }
    for (const m of [ring, halo, shadow, bg, bar]) m.userData.noShadow = true;
    const spawn = this.collision ? this.collision.findSafeSpawn(position, config.collision.radius) : [...position];
    this.scene.add(g);
    controller.teleport(...spawn);
    const p = { id, mesh: g, model: hero.model, hero, controller, decals, shadow, own, hp, bar, barRoot, element: config.element, spawn, hit: 0, config, kind: 'player', name, remote };
    if (remote) p.net = { pos: g.position.clone(), yaw: 0, motion: new RemoteMotion() };
    this.players.set(id, p); this.setHP(p, hp);
    if (local) { this.localId = id; this.cameraCtl.snap(g.position); this._placeCamera(); }
    else controller.setYaw(remote ? 0 : Math.random() * Math.PI * 2);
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
    const max = p.maxHp || 100;
    p.hp = Math.max(0, Math.min(max, hp)); p.bar.scale.x = Math.max(.001, p.hp / max); p.bar.position.x = (p.hp / max - 1) / 2;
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
  /** Network: latest authoritative pose of a remote player ({ p:[x,y,z], yaw, g:grounded }). Interpolated per frame. */
  setRemoteState(id, s) {
    const p = this.players.get(id); if (!p?.net || !s?.p) return;
    p.net.pos.set(s.p[0], s.p[1], s.p[2]); p.net.yaw = s.yaw ?? p.net.yaw; p.net.motion.grounded = s.g ?? true;
    if (p.mesh.position.distanceToSquared(p.net.pos) > 16) p.mesh.position.copy(p.net.pos); // teleports / respawns snap
  }
  /** Local pose for sending to the server. */
  localState() {
    const p = this.players.get(this.localId); if (!p) return null;
    const pos = p.mesh.position;
    return { p: [+pos.x.toFixed(2), +pos.y.toFixed(2), +pos.z.toFixed(2)], yaw: +(p.controller?.yaw ?? 0).toFixed(3), g: p.controller?.grounded ?? true, s: p.hero?.state };
  }
  /** Timed status on the local player: { kind:'slow'|'speedBoost', value, ms }. */
  applyStatus({ kind, value, ms }) { this.statuses.push({ kind, value, until: performance.now() + ms }); }
  /** Follow another player with the camera (after being eliminated). null = back to the local player. */
  spectate(id) { this.spectateId = id; }
  reset() { const p = this.players.get(this.localId); if (p) { this.teleport(p.id, p.spawn); this.setHP(p, 100); } for (const e of this.players.values()) this.setHP(e, 100); }
  syncPlayers(states) { for (const s of states) { let p = this.players.get(s.id); if (!p) p = this.addPlayer(s); if (s.position) p.mesh.position.set(...s.position); if (s.hp != null) this.setHP(p, s.hp); if (s.element) p.element = s.element; } }

  /* ---------------------------------------------------------------- combat */
  /** Switch the local player's character (keeps position, restores full HP). */
  setHero(id) {
    this.heroId = id;
    const p = this.players.get(this.localId);
    if (!p || !this.world) return null;
    const pos = p.mesh.position.toArray(), yaw = p.controller?.yaw ?? 0, spawn = p.spawn;
    this.removePlayer(p.id);
    const np = this.addPlayer({ id: p.id, position: pos, local: true });
    np.spawn = spawn; np.controller?.setYaw(yaw);
    this.lastAttack = this.lastSkill = -Infinity; this.timers = []; // pending skill hits belonged to the old hero
    for (const fx of this.effects) if (fx.follow === p) fx.end = 0;
    this.onEvent({ type: 'hero', id, config: np.config });
    return np;
  }
  get localConfig() { return this.players.get(this.localId)?.config || null; }

  /* ---------------------------------------------------------------- combat */
  _fx(mesh, dur, { op = .5, grow = .15, follow = null, light = 0 } = {}) {
    const now = performance.now();
    this.scene.add(mesh); this.effects.push({ mesh, end: now + dur, dur, op, grow, follow, light });
    return mesh;
  }
  /** 重一點的打擊特效：火花四濺、地面衝擊波、拖尾刀光、閃光、鏡頭震動 */
  _burst(color, pos, dir, { count = 22, speed = 7, spread = 1, life = 520, size = .09 } = {}) {
    this._sparkGeo ||= new THREE.OctahedronGeometry(1, 0); this._sparkGeo.userData.shared = true;
    count = Math.max(4, Math.round(count * (QUALITY[this.quality]?.fx ?? 1)));
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this._sparkGeo, this._glowMat(color, .95)); m.scale.setScalar(size * (.6 + Math.random() * 1.2));
      m.position.copy(pos);
      const a = (Math.random() - .5) * Math.PI * spread, v = new THREE.Vector3(Math.cos(a) * dir.x - Math.sin(a) * dir.z, 0, Math.sin(a) * dir.x + Math.cos(a) * dir.z).multiplyScalar(speed * (.4 + Math.random()));
      v.y = 1.5 + Math.random() * 4;
      const fx = this._fx(m, life * (.6 + Math.random() * .6), { op: .95 }); this.effects[this.effects.length - 1].vel = v;
    }
  }
  _shockwave(color, pos, r = 3, dur = 420) {
    const m = new THREE.Mesh(new THREE.RingGeometry(.35, .5, 40), this._glowMat(color, .85)); m.rotation.x = -Math.PI / 2; m.position.copy(pos); m.position.y = .12;
    this._fx(m, dur, { op: .85, grow: r * 2.2 });
  }
  _shake(power = .25) { this.shakePower = Math.max(this.shakePower || 0, power); }
  _flash(color, pos, intensity = 12, dur = 220) { const l = new THREE.PointLight(color, intensity, 6, 2); l.position.copy(pos); this._fx(l, dur, { light: intensity }); }
  _glowMat(color, op = .5) { return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.8), transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }); }
  /** Damage every living enemy for which test(e, delta, dist) is true (line of sight checked). */
  _hitEnemies(p, origin, test, damage, element) {
    const hits = [];
    if (!this.demoCombat && this.authority === 'local') return hits;
    for (const e of this.players.values()) {
      if (e === p || !e.hp) continue;
      const delta = e.mesh.position.clone().sub(origin); delta.y = 0;
      const dist = delta.length();
      if (!test(e, delta, dist)) continue;
      let blocked = false;
      for (let t = .15; t < dist; t += .15 / Math.max(1, dist)) if (!this.valid(origin.x + delta.x * t, origin.z + delta.z * t, .01)) { blocked = true; break; }
      if (blocked) continue;
      const raw = calculateDamage(damage, element, e.element);
      e.hit = performance.now();
      if (this.authority === 'server') hits.push({ id: e.id, raw, element, damage: raw });
      else { const amount = this.damagePlayer(e.id, raw); hits.push({ id: e.id, damage: amount, hp: e.hp }); }
    }
    if (this.authority === 'server' && hits.length && p.id === this.localId) this.onEvent({ type: 'netHits', source: p.id, hits });
    return hits;
  }
  /** Apply damage to a player, honouring the character's defense and any active shield. Returns damage dealt. */
  damagePlayer(id, amount) {
    const e = this.players.get(id); if (!e || !e.hp) return 0;
    let k = e.config?.combat?.damageTakenMultiplier ?? 1;
    if (e.shieldUntil && performance.now() < e.shieldUntil) k *= e.shieldFactor ?? .5;
    const dmg = Math.max(1, Math.round(amount * k));
    this.setHP(e, e.hp - dmg);
    return dmg;
  }

  /**
   * Normal attack. With no arguments the local character's own attack is used (弧形刃光, 紫色雷箭…);
   * the 五行 buttons pass an element and keep the character's damage / range.
   */
  attack(opts = {}) {
    if (this.attackHook) opts = this.attackHook(opts) || opts;
    const visual = !!opts.visualOnly, p = this.players.get(opts.actor ?? this.localId), now = performance.now();
    const cfg = p?.config, na = cfg?.normalAttack || {};
    const element = opts.element || cfg?.element || 'fire';
    const damage = opts.damage ?? cfg?.combat?.damage ?? 20;
    const range = opts.range ?? cfg?.combat?.range ?? 3;
    const angle = opts.angle ?? na.angle ?? 100;
    const shapeKind = opts.shape || na.shape || 'arc';
    const cooldown = opts.cooldown ?? cfg?.combat?.attackCooldown ?? 650;
    if (!p || !p.hp || (!visual && now - this.lastAttack < cooldown)) return false;
    if (!visual) this.lastAttack = now;
    p.element = element;
    p.hero?.play(STATES.ATTACK);
    const origin = p.mesh.position.clone(), dir = opts.dir ? new THREE.Vector3(opts.dir[0], 0, opts.dir[2]).normalize() : this.facing.clone();
    if (opts.dir && p.controller) p.controller.setYaw(Math.atan2(dir.x, dir.z));
    const color = new THREE.Color(opts.element ? (ELEMENTS[element] || 0xffffff) : (cfg?.color || ELEMENTS[element] || 0xffffff));
    let hits;
    if (shapeKind === 'line') { // projectile-style beam (雷箭 / 種子彈 / 能量彈)
      const width = na.width ?? .6;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(range, width * .6), this._glowMat(color, .6));
      m.rotation.order = 'YXZ'; m.rotation.x = -Math.PI / 2; m.rotation.y = -Math.atan2(dir.z, dir.x);
      m.position.copy(origin).addScaledVector(dir, range / 2 + .3); m.position.y = .9;
      this._fx(m, 260, { op: .7, grow: .05 });
      const head = new THREE.Mesh(new THREE.SphereGeometry(.18, 12, 8), this._glowMat(color, .9));
      head.position.copy(origin).addScaledVector(dir, range + .3); head.position.y = .9;
      this._fx(head, 300, { op: .9, grow: 1.2 });
      hits = visual ? [] : this._hitEnemies(p, origin, (e, d) => { const along = d.dot(dir), perp = Math.abs(d.x * dir.z - d.z * dir.x); return along > 0 && along < range + .4 && perp < width / 2 + .35; }, damage, element);
    } else {
      const shape = new THREE.Shape(); shape.moveTo(0, 0);
      for (let i = 0; i <= 40; i++) { const a = -angle * Math.PI / 360 + i * angle * Math.PI / 180 / 40; shape.lineTo(Math.cos(a) * range, -Math.sin(a) * range); }
      shape.closePath();
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), this._glowMat(color, .5));
      m.rotation.order = 'YXZ'; m.rotation.x = -Math.PI / 2; m.rotation.y = -Math.atan2(dir.z, dir.x);
      m.position.copy(origin); m.position.y = .1;
      this._fx(m, 380, { op: .5 });
      hits = visual ? [] : this._hitEnemies(p, origin, (e, d, dist) => dist <= range && dist > .001 && d.clone().normalize().dot(dir) >= Math.cos(angle * Math.PI / 360), damage, element);
    }
    this._flash(color, origin.clone().add(new THREE.Vector3(0, 1, 0)).addScaledVector(dir, 1.2), 22, 280);
    const tip = origin.clone().addScaledVector(dir, Math.min(range, 4)); tip.y = .9;
    this._burst(color, origin.clone().addScaledVector(dir, 1).setY(1), dir, { count: 26, speed: 8, spread: shapeKind === 'line' ? .35 : 1.4 });
    this._shockwave(color, tip, 1.6);
    this._shockwave(color, origin, 1.1, 300);
    for (const h of hits || []) { const t = this.players.get(h.id)?.mesh?.position; if (t) { this._burst(0xffffff, t.clone().setY(1.1), dir, { count: 18, speed: 6, spread: 6, size: .08 }); this._shockwave(color, t, 1.8, 360); this._flash(0xffffff, t.clone().setY(1.2), 30, 160); } }
    if (!opts.visualOnly || opts.actor === this.localId) this._shake(hits?.length ? .55 : .3);
    if (!visual) this.onEvent({ type: 'attack', element: opts.element || null, name: opts.element ? null : na.name, hits, origin: origin.toArray(), direction: dir.toArray() });
    return true;
  }

  /** The character's exclusive skill (專屬技能). Returns false while on cooldown. */
  skill(opts = {}) {
    const visual = !!opts.visualOnly, p = this.players.get(opts.actor ?? this.localId), now = performance.now(), cfg = p?.config;
    if (!p || !p.hp || !cfg?.skill) return false;
    const cd = cfg.skill.cooldown ?? 6000, net = this.authority === 'server';
    if (!visual && now - this.lastSkill < cd) { this.onEvent({ type: 'skill', ready: false, remaining: cd - (now - this.lastSkill), name: cfg.skill.name }); return false; }
    if (!visual) this.lastSkill = now;
    p.hero?.play(STATES.SKILL);
    const origin = p.mesh.position.clone(), dir = opts.dir ? new THREE.Vector3(opts.dir[0], 0, opts.dir[2]).normalize() : this.facing.clone(), color = new THREE.Color(cfg.color);
    if (opts.dir && p.controller) p.controller.setYaw(Math.atan2(dir.x, dir.z));
    const hitsOf = (...a) => visual ? [] : this._hitEnemies(p, ...a);
    const dmg = cfg.combat.damage, ctl = cfg.combat.controlPower, el = cfg.element;
    let hits = [], note = '';
    const ring = (r, y, dur, op = .7, at = origin) => { const m = new THREE.Mesh(new THREE.RingGeometry(r * .82, r, 48), this._glowMat(color, op)); m.rotation.x = -Math.PI / 2; m.position.copy(at); m.position.y = y; return this._fx(m, dur, { op, grow: .35 }); };
    const disc = (r, dur, op = .35, at = origin) => { const m = new THREE.Mesh(new THREE.CircleGeometry(r, 48), this._glowMat(color, op)); m.rotation.x = -Math.PI / 2; m.position.copy(at); m.position.y = .08; return this._fx(m, dur, { op, grow: .1 }); };
    switch (cfg.skill.id) {
      case 'spirit_slash': { // 靈光斬 — line AoE
        const len = cfg.combat.range + 3, w = 1.3;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w), this._glowMat(color, .65));
        m.rotation.order = 'YXZ'; m.rotation.x = -Math.PI / 2; m.rotation.y = -Math.atan2(dir.z, dir.x);
        m.position.copy(origin).addScaledVector(dir, len / 2); m.position.y = .12; this._fx(m, 450, { op: .65, grow: .05 });
        hits = hitsOf(origin, (e, d) => { const a = d.dot(dir), perp = Math.abs(d.x * dir.z - d.z * dir.x); return a > 0 && a < len && perp < w / 2 + .35; }, Math.round(dmg * 1.6), el);
        break;
      }
      case 'ice_wall': { // 冰壁守護 — shield & damage reduction
        const dur = 3000 + ctl * 3000;
        p.shieldUntil = now + dur; p.shieldFactor = .5;
        if (net && !visual) this.onEvent({ type: 'netEffect', kind: 'shield', value: .5, ms: dur });
        const dome = new THREE.Mesh(new THREE.SphereGeometry(1.1, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#9fdcff', emissive: '#3fa9ff', emissiveIntensity: .6, transparent: true, opacity: .28, depthWrite: false, side: THREE.DoubleSide }));
        this._fx(dome, dur, { op: .28, grow: 0, follow: p });
        ring(1.15, .08, dur, .5);
        note = `減傷 50% · ${(dur / 1000).toFixed(1)} 秒`;
        break;
      }
      case 'thunder_arrow': { // 落雷箭 — arrow then delayed lightning strike
        const at = origin.clone().addScaledVector(dir, cfg.combat.range); at.y = 0;
        const beam = new THREE.Mesh(new THREE.PlaneGeometry(cfg.combat.range, .25), this._glowMat(color, .8));
        beam.rotation.order = 'YXZ'; beam.rotation.x = -Math.PI / 2; beam.rotation.y = -Math.atan2(dir.z, dir.x);
        beam.position.copy(origin).addScaledVector(dir, cfg.combat.range / 2); beam.position.y = .9; this._fx(beam, 200, { op: .8 });
        ring(1.8, .1, 400, .6, at);
        this.timers.push({ at: now + 350, fn: () => {
          const bolt = new THREE.Mesh(new THREE.CylinderGeometry(.12, .3, 9, 8, 1, true), this._glowMat('#e6c8ff', .9));
          bolt.position.copy(at); bolt.position.y = 4.5; this._fx(bolt, 260, { op: .9, grow: .3 });
          disc(1.8, 500, .5, at); this._flash(color, at.clone().setY(2), 30, 300);
          const h = hitsOf(at, (e, d, dist) => dist < 1.8, Math.round(dmg * 1.5), el);
          if (h.length) this.onEvent({ type: 'skill', name: cfg.skill.name, hits: h, note: '雷擊命中' });
        } });
        break;
      }
      case 'blaze_smash': { // 爆炎重擊 — close-range explosion
        const r = 2.6;
        this.timers.push({ at: now + 420, fn: () => {
          disc(r, 450, .6); ring(r, .12, 500, .8); this._flash(color, origin.clone().setY(1), 35, 350);
          const h = hitsOf(origin, (e, d, dist) => dist < r, Math.round(dmg * 1.8), el);
          if (!visual) this.onEvent({ type: 'skill', name: cfg.skill.name, hits: h });
        } });
        break;
      }
      case 'life_bloom': { // 生命綻放 — heal + slow enemies around
        const heal = Math.round(18 + ctl * 12), r = 3.5;
        disc(r, 1200, .3); ring(r, .1, 1200, .6);
        const slowMs = 1500 + ctl * 2500, slowedIds = [];
        if (!visual) for (const e of this.players.values()) if (e !== p && e.hp && e.mesh.position.distanceTo(origin) < r) { e.slowUntil = now + slowMs; slowedIds.push(e.id); }
        const slowed = slowedIds.length;
        if (net) { if (!visual) { this.onEvent({ type: 'netEffect', kind: 'heal', value: heal }); if (slowed) this.onEvent({ type: 'netEffect', kind: 'slow', targets: slowedIds, value: .55, ms: slowMs }); } }
        else this.setHP(p, p.hp + heal);
        note = `回復 ${heal} HP · 減速 ${slowed} 名敵人`;
        break;
      }
      case 'void_seal': { // 虛空封印 — remove one unused enemy item
        const sig = new THREE.Mesh(new THREE.RingGeometry(1.3, 1.5, 4), this._glowMat('#d9d2ff', .8));
        sig.rotation.x = -Math.PI / 2; sig.rotation.z = Math.PI / 4; sig.position.copy(origin); sig.position.y = .1; this._fx(sig, 900, { op: .8, grow: .4 });
        ring(1.7, .12, 900, .5);
        const target = [...this.players.values()].filter(e => e !== p && e.hp).sort((a, b) => a.mesh.position.distanceTo(origin) - b.mesh.position.distanceTo(origin))[0];
        const items = target?.items;
        if (visual) break;
        if (net) { note = target ? `對 ${target.name || target.id} 施放封印` : '附近沒有敵人'; if (target) this.onEvent({ type: 'netEffect', kind: 'seal', target: target.id }); }
        else if (items?.length) { const removed = items.splice(Math.floor(Math.random() * items.length), 1)[0]; note = `封印了 ${target.id} 的道具：${removed?.name || removed}`; }
        else note = '附近敵人沒有可封印的道具（道具系統尚未實作）';
        this.onEvent({ type: 'seal', target: target?.id || null });
        break;
      }
    }
    this._flash(color, origin.clone().setY(1.2), 18, 300);
    if (visual) return true;
    this.onEvent({ type: 'skill', ready: true, name: cfg.skill.name, id: cfg.skill.id, hits, note, cooldown: cd });
    return true;
  }
  /** 0 → ready, otherwise remaining cooldown fraction (for UI). */
  skillCooldown() {
    const cfg = this.localConfig; if (!cfg?.skill) return 0;
    return Math.max(0, 1 - (performance.now() - this.lastSkill) / cfg.skill.cooldown);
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
    if (!this.thirdPerson) this._updateOcclusion(dt, p); // 第三人稱不做「擋住就變透明」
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
    for (const pl of this.players.values()) {
      if (!pl.hero || pl === p) continue;
      if (pl.net) { pl.net.motion.step(dt, pl); pl.hero.update(dt, pl.net.motion); }
      else { pl.controller.update(dt, IDLE_INPUT, this.camera); pl.hero.update(dt, pl.controller); }
      this._groundDecals(pl);
    }
    if (p?.hero) {
      const c = p.controller, im = this.inputs, inp = this._input;
      if (this.statuses.length) this.statuses = this.statuses.filter(s => now < s.until);
      c.speedMul = this.statuses.reduce((k, s) => s.kind === 'slow' || s.kind === 'speedBoost' ? k * s.value : k, 1);
      inp.axis = im.axis; inp.run = im.run; inp.jump = im.consumeJump();
      c.update(dt, inp, this.camera);
      p.hero.update(dt, c);
      this._groundDecals(p);
      if (c.events.includes('outOfWorld')) this.teleport(p.id, p.spawn);
      if (c.inputStrength > .05) this.facing.copy(c.facing);
      const spec = !p.hp && this.spectateId ? this.players.get(this.spectateId) : null;
      const pos = spec ? spec.mesh.position : p.mesh.position, ground = spec ? pos.y : c.grounded ? pos.y : c.collider.groundAt(pos.x, pos.z);
      this.cameraCtl.update(dt, this._camGoal.set(pos.x, ground, pos.z), spec ? undefined : c.velocity);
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
    for (const h of this.frameHooks) h(dt, now);
    if (this.timers.length) this.timers = this.timers.filter(t => { if (now >= t.at) { t.fn(); return false; } return true; });
    for (const e of this.effects) {
      const k = Math.max(0, (e.end - now) / e.dur);
      if (e.follow) e.mesh.position.set(e.follow.mesh.position.x, e.follow.mesh.position.y, e.follow.mesh.position.z);
      if (e.vel) { e.mesh.position.addScaledVector(e.vel, dt); e.vel.y -= (e.grav ?? 9) * dt; e.vel.multiplyScalar(1 - Math.min(1, dt * 1.5)); }
      if (e.light) e.mesh.intensity = e.light * k;
      else { e.mesh.material.opacity = (e.follow ? Math.min(1, k * 6) : k) * e.op; if (e.grow) e.mesh.scale.setScalar(1 + (1 - k) * e.grow); }
    }
    this.effects = this.effects.filter(e => { if (now >= e.end) { e.mesh.removeFromParent(); if (!e.mesh.geometry?.userData.shared) e.mesh.geometry?.dispose(); e.mesh.material?.dispose?.(); e.mesh.dispose?.(); return false; } return true; });
    for (const pl of this.players.values()) {
      pl.barRoot.quaternion.copy(this.camera.quaternion);
      if (pl.hit && !pl.hero) { const k = Math.max(0, 1 - (now - pl.hit) / 250); pl.model.scale.setScalar(1 + k * .15); if (!k) pl.hit = 0; }
    }
    let shook = 0;
    if (this.shakePower > .01) { shook = this.shakePower; this.camera.position.x += (Math.random() - .5) * shook * .35; this.camera.position.y += (Math.random() - .5) * shook * .35; this.shakePower *= Math.max(0, 1 - dt * 9); }
    if (this.post) this.post.render(dt); else this.renderer.render(this.scene, this.camera);
    this._watchPerf(dt);
  }
  _watchPerf(dt) {
    const NEXT = { high: 'low', mobile: 'low', low: 'potato' };   // 太卡就一階一階自動降畫質
    if (!this.autoQuality || !NEXT[this.quality]) return;
    const s = this.frameStats; s.t += dt; s.n++;
    if (s.t > 3) { if (s.t / s.n > 1 / 28) s.slow++; else s.slow = 0; s.t = s.n = 0; if (s.slow >= 2) { s.slow = 0; const next = NEXT[this.quality]; this.setQuality(next); this.autoQuality = true; this.quality = next; } }
  }

  destroy() {
    this.renderer?.setAnimationLoop(null);
    this.observer?.disconnect();
    this.inputs?.dispose();
    this._unbindWheel?.();
    for (const p of this.players?.values() ?? []) this._disposePlayer(p);
    this.players?.clear();
    for (const effect of this.effects ?? []) {
      effect.mesh.removeFromParent();
      effect.mesh.geometry?.dispose();
      effect.mesh.material?.dispose?.();
      effect.mesh.dispose?.();
    }
    this.effects = [];
    this.timers = [];
    disposeGeometries(this.worldGroup);
    disposeGeometries(this.apron);
    this.post?.dispose();
    this.environmentTarget?.dispose();
    this.moon?.shadow.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer?.domElement.remove();
  }
}
