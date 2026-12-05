// 可以被打壞的大型建築：畫面端。
//   - 伺服器通知 building { id, hp, max }：被打到就震動＋冒灰塵；血量歸零就倒塌，留下碎石，原地變成可以走過去
//   - 建築是被「合併」畫出來的（見 engine/batcher.js），所以倒塌用「把整棟壓扁」的方式做，而不是拆零件
//   - hitTest()：揮道具時，判斷哪些建築在揮擊範圍內（由 PropSystem 呼叫，結果送給伺服器檢查）
import * as THREE from 'three';
import { buildingRect, isBuilding, swingHitsRect } from '../game/buildingRules.js';

const DUST = new THREE.MeshBasicMaterial({ color: 0xcfc4b6, transparent: true, opacity: .5, depthWrite: false });
const RUBBLE_COLORS = ['#6f675f', '#8a8077', '#5a544e', '#7d6a58'];

export class BuildingSystem {
  /** @param {{engine, session, signal: AbortSignal}} o */
  constructor({ engine, session, signal }) {
    this.E = engine; this.session = session;
    this.hp = new Map();        // id → 目前血量
    this.fx = [];               // 進行中的動畫：{ kind:'shake'|'collapse'|'dust', ... }
    this.extras = [];           // 碎石、灰塵（結束時要清掉）
    this.dead = new Set();
    this.rects = new Map();
    for (const o of engine.world?.objects || []) if (isBuilding(o)) this.rects.set(o.id, buildingRect(o));
    this.entries = new Map();   // id → engine.occluders 裡的項目（有 group 可以動）
    for (const e of engine.occluders || []) if (e.kind === 'building' && e.group?.userData?.id) this.entries.set(e.group.userData.id, e);

    this.off = session.net?.on('building', d => this.apply(d));
    this.frame = (dt, now) => this.update(dt, now);
    engine.frameHooks.push(this.frame);
    engine.buildings = this;
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  /** 從 (origin) 朝 (dir) 揮 range 公尺，打得到哪些還沒倒的建築 id */
  hitTest(origin, dir, range) {
    const ids = [];
    for (const [id, r] of this.rects) if (!this.dead.has(id) && swingHitsRect(r, origin.x, origin.z, dir.x, dir.z, range)) ids.push(id);
    return ids;
  }

  apply({ id, hp }) {
    if (!this.rects.has(id) || this.dead.has(id)) return;
    this.hp.set(id, hp);
    const e = this.entries.get(id), r = this.rects.get(id);
    this._dust(r, hp <= 0 ? 10 : 3);
    if (hp > 0) { if (e) this.fx.push({ kind: 'shake', e, t0: performance.now(), dur: 320 }); return; }
    this.dead.add(id);
    this.E.collision?.base?.destroy?.(id);
    const cb = this.E.cameraCtl?.blockers; if (cb) this.E.cameraCtl.blockers = cb.filter(b => b.id !== id); // 倒塌後不再擋鏡頭                       // 碰撞：可以走過去了
    this.E.anchors = (this.E.anchors || []).filter(a => !(a.p.x > r[0] - 1 && a.p.x < r[2] + 1 && a.p.z > r[1] - 1 && a.p.z < r[3] + 1)); // 招牌的燈一起熄掉
    if (e) {
      this.E.occluders = this.E.occluders.filter(o => o !== e);  // 不再參與「擋住鏡頭就變透明」
      if (e.faded) this.E._setOpacity?.(e, 1);
      this.fx.push({ kind: 'collapse', e, r, t0: performance.now(), dur: 1300 });
    } else this._rubble(r);
    this.session.ui?.toast?.('💥 建築倒塌了！');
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
    const w = r[2] - r[0], d = r[3] - r[1], n = Math.min(24, Math.round(w * d / 3));
    for (let i = 0; i < n; i++) {
      const s = .3 + Math.random() * .7;
      const m = new THREE.Mesh(new THREE.BoxGeometry(s, s * (.4 + Math.random() * .6), s), new THREE.MeshStandardMaterial({ color: RUBBLE_COLORS[i % 4], roughness: .95 }));
      m.position.set(r[0] + Math.random() * w, s * .2, r[1] + Math.random() * d);
      m.rotation.set(Math.random() * .6, Math.random() * 3, Math.random() * .6);
      m.castShadow = true; this.E.scene.add(m); this.extras.push(m);
    }
  }

  update(dt, now) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i], k = Math.min(1, (now - f.t0) / f.dur);
      if (f.kind === 'shake') {
        const a = (1 - k) * .14; f.e.group.position.set((Math.random() - .5) * a, 0, (Math.random() - .5) * a);
        if (k >= 1) { f.e.group.position.set(0, 0, 0); this.fx.splice(i, 1); }
      } else if (f.kind === 'collapse') {
        const g = f.e.group, a = (1 - k) * .25;
        g.position.set((Math.random() - .5) * a, 0, (Math.random() - .5) * a);
        g.scale.y = Math.max(.04, 1 - k * k * .96);            // 整棟往下壓扁
        if (k >= 1) { g.visible = false; g.position.set(0, 0, 0); this._rubble(f.r); this.fx.splice(i, 1); }
      } else if (f.kind === 'dust') {
        f.m.position.y += f.vy * dt; f.m.scale.setScalar(1 + k * 2.2); f.m.material.opacity = .5 * (1 - k);
        if (k >= 1) { f.m.removeFromParent(); f.m.material.dispose(); f.m.geometry.dispose(); this.extras = this.extras.filter(x => x !== f.m); this.fx.splice(i, 1); }
      }
    }
  }

  dispose() {
    this.off?.();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
    for (const m of this.extras) { m.removeFromParent(); m.geometry?.dispose(); m.material?.dispose(); }
    this.extras = []; this.fx = [];
    if (this.E.buildings === this) this.E.buildings = null;
  }
}
