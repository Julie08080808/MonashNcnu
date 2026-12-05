// 可以被打壞的大型東西（建築、路燈、紅綠燈、攤位…）：畫面端。
//   - 伺服器通知 building { id, hp, max }：被打到就震動＋冒灰塵；血量歸零就倒塌，留下碎石，原地變成可以走過去
//   - 這些東西是各自獨立繪製的（見 engine/asset-factory.js），所以倒塌用「把整個壓扁」的方式做
//   - hitTest()：揮道具時，判斷哪些東西在揮擊範圍內（由 PropSystem 呼叫，結果送給伺服器檢查）
//   - 地圖重新產生時（大廳的背景地圖 → 對戰用的正式地圖），會自動重新讀取，不會抓到舊地圖的位置
import * as THREE from 'three';
import { buildingRect, isDestructible, swingHitsRect } from '../game/buildingRules.js';

const DUST = new THREE.MeshBasicMaterial({ color: 0xcfc4b6, transparent: true, opacity: .5, depthWrite: false });
const RUBBLE_COLORS = ['#6f675f', '#8a8077', '#5a544e', '#7d6a58'];

export class BuildingSystem {
  /** @param {{engine, session, signal: AbortSignal}} o */
  constructor({ engine, session, signal }) {
    this.E = engine; this.session = session;
    this.fx = []; this.extras = [];
    this.world = null; this.rects = new Map(); this.dead = new Set(); this.groups = new Map();
    this._sync();
    this.off = session.net?.on('building', d => this.apply(d));
    this.frame = (dt, now) => this.update(dt, now);
    engine.frameHooks.push(this.frame);
    engine.buildings = this;
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  /** 引擎載入了新地圖 → 重新讀取所有可打壞物件的位置和對應的畫面物件 */
  _sync() {
    const E = this.E; if (E.world === this.world && this.world) return;
    this._clearFx();
    this.world = E.world; this.rects = new Map(); this.dead = new Set(); this.groups = new Map();
    for (const o of E.world?.objects || []) if (isDestructible(o)) this.rects.set(o.id, buildingRect(o));
    for (const c of E.worldGroup?.children || []) { const id = c.userData?.id; if (id && this.rects.has(id)) this.groups.set(id, c); }
  }

  hitTest(origin, dir, range) {
    this._sync();
    const ids = [];
    for (const [id, r] of this.rects) if (!this.dead.has(id) && swingHitsRect(r, origin.x, origin.z, dir.x, dir.z, range)) ids.push(id);
    return ids;
  }

  apply({ id, hp }) {
    this._sync();
    if (!this.rects.has(id) || this.dead.has(id)) return;
    const g = this.groups.get(id), r = this.rects.get(id);
    this._dust(r, hp <= 0 ? 10 : 3);
    if (hp > 0) { if (g) this.fx.push({ kind: 'shake', g, t0: performance.now(), dur: 320 }); return; }
    this.dead.add(id);
    this.E.collision?.base?.destroy?.(id);                       // 碰撞：可以走過去了
    const cb = this.E.cameraCtl?.blockers; if (cb) this.E.cameraCtl.blockers = cb.filter(b => b.id !== id);
    this.E.anchors = (this.E.anchors || []).filter(a => !(a.p.x > r[0] - 1 && a.p.x < r[2] + 1 && a.p.z > r[1] - 1 && a.p.z < r[3] + 1)); // 招牌、路燈的燈一起熄掉
    const oc = (this.E.occluders || []).find(o => o.group === g);
    if (oc) { this.E.occluders = this.E.occluders.filter(o => o !== oc); if (oc.faded) this.E._setOpacity?.(oc, 1); }
    if (g) this.fx.push({ kind: 'collapse', g, r, t0: performance.now(), dur: 1300 });
    else this._rubble(r);
    this.session.ui?.toast?.('💥 倒塌了！');
  }

  _dust(r, n) {
    const cx = (r[0] + r[2]) / 2, cz = (r[1] + r[3]) / 2, w = r[2] - r[0], d = r[3] - r[1];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(.5, 8, 6), DUST.clone());
      m.position.set(cx + (Math.random() - .5) * w, .4 + Math.random() * 1.6, cz + (Math.random() - .5) * d);
      this.E.scene.add(m); this.extras.push(m);
      this.fx.push({ kind: 'dust', m, t0: performance.now(), dur: 900 + Math.random() * 500, vy: .6 + Math.random() * .8 });
    }
  }
  _rubble(r) {
    const w = r[2] - r[0], d = r[3] - r[1], n = Math.max(3, Math.min(24, Math.round(w * d / 3)));
    for (let i = 0; i < n; i++) {
      const s = .25 + Math.random() * .6;
      const m = new THREE.Mesh(new THREE.BoxGeometry(s, s * (.4 + Math.random() * .6), s), new THREE.MeshStandardMaterial({ color: RUBBLE_COLORS[i % 4], roughness: .95 }));
      m.position.set(r[0] + Math.random() * w, s * .2, r[1] + Math.random() * d);
      m.rotation.set(Math.random() * .6, Math.random() * 3, Math.random() * .6);
      m.castShadow = true; this.E.scene.add(m); this.extras.push(m);
    }
  }

  update(dt, now) {
    this._sync();
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i], k = Math.min(1, (now - f.t0) / f.dur);
      if (f.kind === 'shake') {
        const a = (1 - k) * .14; f.g.position.set((Math.random() - .5) * a, 0, (Math.random() - .5) * a);
        if (k >= 1) { f.g.position.set(0, 0, 0); this.fx.splice(i, 1); }
      } else if (f.kind === 'collapse') {
        const a = (1 - k) * .25;
        f.g.position.set((Math.random() - .5) * a, 0, (Math.random() - .5) * a);
        f.g.scale.y = Math.max(.04, 1 - k * k * .96);            // 整個往下壓扁
        if (k >= 1) { f.g.visible = false; f.g.position.set(0, 0, 0); this._rubble(f.r); this.fx.splice(i, 1); }
      } else if (f.kind === 'dust') {
        f.m.position.y += f.vy * dt; f.m.scale.setScalar(1 + k * 2.2); f.m.material.opacity = .5 * (1 - k);
        if (k >= 1) { this._free(f.m); this.extras = this.extras.filter(x => x !== f.m); this.fx.splice(i, 1); }
      }
    }
  }

  _free(m) { m.removeFromParent(); m.geometry?.dispose(); m.material?.dispose(); }
  _clearFx() { for (const m of this.extras) this._free(m); this.extras = []; this.fx = []; }
  dispose() {
    this.off?.();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
    this._clearFx();
    if (this.E.buildings === this) this.E.buildings = null;
  }
}
