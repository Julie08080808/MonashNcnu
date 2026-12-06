// Base class for every playable / AI character.
//   root   (Group)  world position; y = feet height. Moved by CharacterController.
//   model  (Group)  yaw rotation (facing).
//   visual (Group)  the actual mesh hierarchy — procedural rig or a loaded GLB, swappable at runtime.
// Subclasses implement buildProcedural() (and optionally createWeapon()).
import * as THREE from 'three';
import { STATES } from '../config/characterConfig.js';
import { CharacterAnimator, ProceduralDriver, ClipDriver } from './CharacterAnimator.js';
import { applyOutfit } from './Outfit.js';

let gltfLoader;
const getLoader = () => (gltfLoader ||= import('three/addons/loaders/GLTFLoader.js').then(m => new m.GLTFLoader()));

const animCache = new Map();   // 動作檔網址 → 動作清單（6 個角色共用同一份，只下載、解析一次）
const loadClips = (loader, url) => { if (!animCache.has(url)) animCache.set(url, loader.loadAsync(url).then(g => g.animations).catch(err => { animCache.delete(url); throw err; })); return animCache.get(url); };

function disposeTree(obj) {
  obj.traverse(o => {
    if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) if (!m.userData?.shared) { m.map?.dispose?.(); m.dispose(); }
  });
}

export class BaseCharacter {
  constructor(config, { onEvent = () => {} } = {}) {
    this.config = config;
    this.onEvent = onEvent;
    this.root = new THREE.Group(); this.root.name = `${config.id}:root`;
    this.model = new THREE.Group(); this.model.name = `${config.id}:model`;
    this.visual = new THREE.Group(); this.visual.scale.setScalar(config.model.scale ?? 1);
    this.root.add(this.model); this.model.add(this.visual);
    this.hp = config.hp ?? 100; this.maxHp = this.hp; this.alive = true;
    this.element = config.element;
    this.weapon = null; this.animator = null; this.active = null; // active = installed model bundle
  }

  /** Build the procedural model synchronously, then (optionally) try to upgrade to the configured GLB. */
  init() {
    try { this._install(this.buildProcedural(), 'procedural'); }
    catch (err) { console.error('[character] procedural build failed', err); this._install(this._emergencyModel(), 'emergency'); }
    // 外部模型載入前先藏起臨時的程式小人，不然會看到小人閃一下再換成真正的角色（殘影）
    if (this.config.model.glb) this.visual.visible = false;
    this.glbReady = this.config.model.glb ? this.loadGLB(this.config.model.glb).finally(() => { this.visual.visible = true; }) : Promise.resolve(false);   // 外部模型載入完成（失敗也會 resolve）
    return this;
  }

  /** @abstract → { object, rig?, clips?, sockets:{ handR }, update?(dt,ctx,controller), dispose?() } */
  buildProcedural() { throw Error('buildProcedural() not implemented'); }
  /** @abstract (optional) → weapon instance with { object, update(dt,ctx), dispose(), grip? } */
  createWeapon() { return null; }

  _install(bundle, kind) {
    if (this.active) { this.active.object.removeFromParent(); this.active.dispose?.(); this.animator?.dispose(); }
    this.active = { ...bundle, kind };
    this.visual.add(bundle.object);
    bundle.object.traverse(o => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = !o.userData.noShadow; o.receiveShadow = false; } });
    const driver = bundle.driver || (bundle.rig ? new ProceduralDriver(bundle.rig, bundle.clips, this.config.crossfade) : null);
    this.animator = driver ? new CharacterAnimator(this.config, driver) : null;
    if (this.animator && bundle.additive) this.animator.ctx.additive = bundle.additive;
    // (re)attach the weapon to the new hand socket — the weapon object survives model swaps
    if (!this.weapon && !this.config.model.hideWeapon) this.weapon = this.createWeapon(); // hideWeapon：手上不拿法杖／拳套等
    if (this.weapon) {
      const sk = bundle.sockets || {};
      if (this.weapon.mount) this.weapon.mount(sk);
      else if (sk.handR) sk.handR.add(this.weapon.object);
    }
  }

  async loadGLB(url) {
    this.onEvent({ type: 'characterLoad', phase: 'loading', progress: 0, url });
    try {
      const loader = await getLoader();
      const gltf = await loader.loadAsync(url, e => { if (e.total) this.onEvent({ type: 'characterLoad', phase: 'progress', progress: e.loaded / e.total, url }); });
      if (!this.root.parent && !this._standalone) return false;
      const scene = gltf.scene;
      scene.rotation.y = this.config.model.yawOffset || 0;
      if (this.config.model.outfit) applyOutfit(scene, this.config.model.outfit);
      const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3());
      const s = (this.config.model.height || 1.7) / Math.max(size.y, 1e-3);
      const holder = new THREE.Group(); holder.add(scene); scene.scale.setScalar(s);
      const b2 = new THREE.Box3().setFromObject(holder); scene.position.y -= b2.min.y;
      const hand = scene.getObjectByName(this.config.model.handBone) || null;
      let clips = gltf.animations;
      for (const extra of this.config.model.animGlbs || []) {   // 角色檔本身沒有動作時，從同骨架的動作檔借用
        try { clips = clips.concat(await loadClips(loader, extra)); } catch (err) { console.warn('[character] 動作檔載入失敗', extra, err); }
      }
      if (!clips.length) throw Error('GLB has no animation clips');
      const driver = new ClipDriver(scene, clips, this.config.animations, this.config.crossfade);
      this._install({ object: holder, driver, sockets: { handR: hand }, dispose: () => { driver.dispose(); disposeTree(holder); } }, 'glb');
      if (!hand && this.weapon) this.weapon.unmount?.() ?? this.weapon.object.removeFromParent();
      this.onEvent({ type: 'characterLoad', phase: 'ready', progress: 1, url });
      return true;
    } catch (err) {
      console.warn(`[character] GLB "${url}" failed — keeping procedural model.`, err);
      this.onEvent({ type: 'characterLoad', phase: 'fallback', error: String(err?.message || err), url });
      return false;
    }
  }

  _emergencyModel() {
    const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: '#2a6f68' });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(.3, .7, 4, 12), m); body.position.y = .65; g.add(body);
    return { object: g, sockets: {} };
  }

  get state() { return this.animator?.state || STATES.IDLE; }
  play(state) { return this.animator?.trigger(state) ?? false; }

  takeDamage(amount) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) { this.alive = false; this.animator?.trigger(STATES.DEATH); }
    else this.animator?.trigger(STATES.HIT);
  }
  revive(hp = this.maxHp) { this.hp = hp; this.alive = true; this.animator?.revive(); }

  update(dt, controller) {
    this.animator?.update(dt, controller);
    this.active?.update?.(dt, this.animator?.ctx, controller);
    this.weapon?.update?.(dt, this.animator?.ctx, this);
  }

  dispose() {
    this.root.removeFromParent();
    this.animator?.dispose();
    this.active?.dispose?.();
    this.weapon?.dispose?.();
    disposeTree(this.root);
  }
}
