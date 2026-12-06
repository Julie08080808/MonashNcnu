// 後室：推開洗衣店的門就被傳進黃色迷宮（地圖外很遠的地方）。畫面把真正的城市藏起來、碰撞換成迷宮；
// 找到綠色出口門就逃出去（有獎勵），超時被送回，被怪物追到會受重傷。迷宮和怪物規則在 net/LocalServer.js。
import * as THREE from 'three';
import { BACK, generateBackrooms } from '../game/backrooms.js';

function tex(draw, size = 256) { const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; }

export class BackroomsSystem {
  /** @param {{engine, session, container: HTMLElement, signal: AbortSignal}} o */
  constructor({ engine, session, container, signal }) {
    this.E = engine; this.session = session; this.container = container; this.active = false; this.mons = new Map(); this.monData = [];
    this.hud = document.createElement('div');
    this.hud.style.cssText = 'position:absolute;inset:0;z-index:55;pointer-events:none;display:none;background:radial-gradient(circle at 50% 50%,rgba(0,0,0,0) 40%,rgba(30,20,0,.72) 100%)';
    this.label = document.createElement('div');
    this.label.style.cssText = 'position:absolute;top:96px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:10px;background:rgba(30,22,0,.75);border:1px solid #d8c15a;color:#ffeaa0;font:700 15px system-ui;white-space:nowrap';
    this.hud.appendChild(this.label); container.appendChild(this.hud);
    const net = session.net;
    this.offs = [net?.on('backEnter', d => this.enter(d)), net?.on('backExit', d => this.leave(d)), net?.on('state', d => { this.monData = d.mons || []; }), net?.on('matchEnd', () => this.leave({ why: 'end' }))];
    this.frame = (dt, now) => this.update(dt, now);
    engine.frameHooks.push(this.frame);
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  enter(d) {
    if (this.active) return; const E = this.E; if (!E.collision || !E.localPlayer) return;
    const L = this.L = generateBackrooms(d.seed), [ox, oz] = BACK.ORIGIN, root = this.root = new THREE.Group();
    const wall = tex((x, s) => { x.fillStyle = '#c9b458'; x.fillRect(0, 0, s, s); for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#bfa94e' : '#d3bf66'; x.fillRect(i * s / 8, 0, s / 16, s); } for (let i = 0; i < 700; i++) { x.fillStyle = `rgba(90,70,10,${Math.random() * .08})`; x.fillRect(Math.random() * s, Math.random() * s, 2, 2); } });
    const carpet = tex((x, s) => { x.fillStyle = '#8c7a3a'; x.fillRect(0, 0, s, s); for (let i = 0; i < 3000; i++) { x.fillStyle = `rgba(${Math.random() < .5 ? '60,45,10' : '170,150,80'},${Math.random() * .25})`; x.fillRect(Math.random() * s, Math.random() * s, 2, 2); } });
    carpet.repeat.set(L.size / 3, L.size / 3);
    this.mats = { wall: new THREE.MeshStandardMaterial({ map: wall, roughness: .95 }), floor: new THREE.MeshStandardMaterial({ map: carpet, roughness: 1 }), ceil: new THREE.MeshStandardMaterial({ color: '#d9d0a0', roughness: 1 }), panel: new THREE.MeshBasicMaterial({ color: '#fffbe0' }), exit: new THREE.MeshBasicMaterial({ color: '#4dff7a' }) };
    this.geos = [];
    const geo = g => { this.geos.push(g); return g; };
    for (const w of L.walls) { const m = new THREE.Mesh(geo(new THREE.BoxGeometry(w.w, 3, w.d)), this.mats.wall); m.position.set(w.x, 1.5, w.z); root.add(m); }
    const fl = new THREE.Mesh(geo(new THREE.PlaneGeometry(L.size, L.size)), this.mats.floor); fl.rotation.x = -Math.PI / 2; fl.position.set(ox + L.size / 2, 0, oz + L.size / 2); root.add(fl);
    const ce = new THREE.Mesh(geo(new THREE.PlaneGeometry(L.size, L.size)), this.mats.ceil); ce.rotation.x = Math.PI / 2; ce.position.set(ox + L.size / 2, 3, oz + L.size / 2); root.add(ce);
    this.panels = []; const pg = geo(new THREE.BoxGeometry(1.5, .06, 1.5));
    for (let i = 0; i < BACK.N; i++) for (let j = 0; j < BACK.N; j++) { const c = L.center(i, j), m = new THREE.Mesh(pg, this.mats.panel.clone()); m.position.set(c[0], 2.96, c[1]); root.add(m); this.panels.push(m); }
    const ex = new THREE.Mesh(geo(new THREE.BoxGeometry(1.8, 2.6, .2)), this.mats.exit); ex.position.set(L.exit[0], 1.3, L.exit[1]); root.add(ex);   // 綠色出口門
    const el = new THREE.PointLight('#4dff7a', 6, 9, 2); el.position.set(L.exit[0], 1.6, L.exit[1]); root.add(el);
    this.me = new THREE.PointLight('#fff2b0', 7, 15, 1.6); root.add(this.me);
    E.scene.add(root);
    // 保存並換掉：碰撞、霧、背景、亮度、鏡頭距離、真正的城市
    this.saved = { base: E.collision.base, bounds: E.collision.bounds, fog: E.scene.fog, bg: E.scene.background, exp: E.renderer.toneMappingExposure, maxZoom: E.cameraCtl.maxZoom, zoom: E.cameraCtl.targetZoom, world: E.worldGroup?.visible, apron: E.apron?.visible };
    E.collision.base = L.valid; E.collision.bounds = L.bounds;
    E.scene.fog = new THREE.Fog('#4a3d12', 3, 20); E.scene.background = new THREE.Color('#4a3d12'); E.renderer.toneMappingExposure = .8;
    if (E.worldGroup) E.worldGroup.visible = false; if (E.apron) E.apron.visible = false;
    E.cameraCtl.maxZoom = 3; E.cameraCtl.setZoom(2.6);
    E.inBackrooms = true; this.active = true; this.until = performance.now() + (d.ms || BACK.MS);
    E.teleport(E.localId, d.spawn);
    this.hud.style.display = 'block'; this.session.ui.hud.toast('這裡不是洗衣店…找到綠色的出口門！別被怪物抓到', true);
  }

  update(dt, now) {
    if (!this.active) return; const E = this.E, p = E.localPlayer;
    if (p) this.me.position.set(p.mesh.position.x, 2.2, p.mesh.position.z);
    const left = Math.max(0, Math.ceil((this.until - now) / 1000)), L = this.L;
    const dEx = p ? Math.hypot(p.mesh.position.x - L.exit[0], p.mesh.position.z - L.exit[1]) : 0;
    this.label.textContent = `後室 · 剩 ${left} 秒 · 出口在 ${Math.round(dEx)} 公尺外`;
    if (Math.random() < .08) { const m = this.panels[Math.floor(Math.random() * this.panels.length)]; m.material.color.set(Math.random() < .5 ? '#7a7550' : '#fffbe0'); }   // 日光燈閃爍
    // 怪物：伺服器給位置，這裡畫出來（高高瘦瘦的黑影，眼睛是紅色）
    const seen = new Set();
    for (const [id, x, z, yaw] of this.monData) {
      seen.add(id); let m = this.mons.get(id);
      if (!m) { m = this._monster(); m.position.set(x, 0, z); this.root.add(m); this.mons.set(id, m); }
      m.position.x += (x - m.position.x) * Math.min(1, dt * 10); m.position.z += (z - m.position.z) * Math.min(1, dt * 10); m.rotation.y = yaw;
      m.children[0].position.y = 1.0 + Math.sin(now / 160 + x) * .04;
    }
    for (const [id, m] of this.mons) if (!seen.has(id)) { m.removeFromParent(); this.mons.delete(id); }
  }
  _monster() {
    const g = new THREE.Group(), dark = new THREE.MeshStandardMaterial({ color: '#0b0b0d', roughness: .9 }), pale = new THREE.MeshStandardMaterial({ color: '#cfcfc4', roughness: .8 }), red = new THREE.MeshBasicMaterial({ color: '#ff2020' });
    const body = new THREE.Group(); g.add(body);
    const add = (geo, mat, x, y, z, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); this.geos.push(geo); return m; };
    add(new THREE.BoxGeometry(.5, 1.5, .3), dark, 0, .2, 0); add(new THREE.SphereGeometry(.24, 12, 10), pale, 0, 1.2, .02);
    add(new THREE.BoxGeometry(.08, .08, .06), red, -.09, 1.24, .22); add(new THREE.BoxGeometry(.08, .08, .06), red, .09, 1.24, .22);
    add(new THREE.BoxGeometry(.1, 1.5, .1), dark, -.36, .15, .35).rotation.x = -.7; add(new THREE.BoxGeometry(.1, 1.5, .1), dark, .36, .15, .35).rotation.x = -.7;   // 長長的手伸向前面
    add(new THREE.BoxGeometry(.14, 1.2, .14), dark, -.14, -.55, 0); add(new THREE.BoxGeometry(.14, 1.2, .14), dark, .14, -.55, 0);
    const l = new THREE.PointLight('#ff2020', 1.2, 4, 2); l.position.set(0, 1.2, .3); g.add(l);
    return g;
  }

  leave(d = {}) {
    if (!this.active) return; const E = this.E, s = this.saved; this.active = false;
    E.collision.base = s.base; E.collision.bounds = s.bounds; E.scene.fog = s.fog; E.scene.background = s.bg; E.renderer.toneMappingExposure = s.exp;
    E.cameraCtl.maxZoom = s.maxZoom; E.cameraCtl.setZoom(s.zoom);
    if (E.worldGroup) E.worldGroup.visible = s.world ?? true; if (E.apron) E.apron.visible = s.apron ?? true;
    E.inBackrooms = false; this.hud.style.display = 'none';
    this.root.removeFromParent(); this.root.traverse(o => { if (o.isMesh && o.material !== this.mats.wall && o.material !== this.mats.floor && o.material !== this.mats.ceil && o.material !== this.mats.exit) o.material?.dispose?.(); });
    for (const g of this.geos) g.dispose(); for (const m of Object.values(this.mats)) { m.map?.dispose(); m.dispose(); }
    this.mons.clear(); this.monData = []; this.root = null;
    if (d.ret) E.teleport(E.localId, d.ret);
    const ui = this.session.ui.hud;
    if (d.why === 'exit') ui.toast(`逃出後室了！補滿血量，還拿到「${d.reward || '稀有道具'}」`, true);
    else if (d.why === 'timeout') ui.toast('時間到…你被送回洗衣店門口', true);
    else if (d.why === 'dead') ui.toast('你被後室的怪物吃掉了…', true);
  }
  dispose() {
    this.leave({ why: 'end' }); this.hud.remove(); for (const off of this.offs) off?.();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
  }
}
