// 車子：地圖上有幾輛車，走近按 F（或螢幕上的「上車」鈕）就坐上去，角色移動變成車速，再按一次下車。
// 規則在 net/LocalServer.js（撞人傷害、車子血量、被打爆重生）；這裡只管畫車、上下車按鈕、讓本機角色用車速移動。
import * as THREE from 'three';

const COLORS = ['#e8452c', '#2f86f0', '#f2c230', '#2fb36b', '#9b5de5', '#f4f4f4'];
const ENTER_RANGE = 4;            // 要在車旁這個距離內才能上車（伺服器收 4.5）
const SPEED_MUL = 1.4;            // 開車時的速度倍率（疊在奔跑速度上）
const CAR_RADIUS = 1.05;          // 車子的碰撞半徑（比人大很多，碰到牆、建築、樹、物件都會被擋住）

export class CarSystem {
  /** @param {{engine, session, container: HTMLElement, signal: AbortSignal}} o */
  constructor({ engine, session, container, signal }) {
    this.E = engine; this.session = session; this.cars = new Map();   // id → { data, group, parent }
    this.on = false; this.boost = null;
    this.geo = { body: new THREE.BoxGeometry(1.9, .62, 4.1), cabin: new THREE.BoxGeometry(1.6, .55, 2), wheel: new THREE.CylinderGeometry(.42, .42, .3, 14), lamp: new THREE.BoxGeometry(.4, .16, .08) };
    this.geo.wheel.rotateZ(Math.PI / 2);
    this.mat = { glass: new THREE.MeshStandardMaterial({ color: '#16222e', roughness: .15, metalness: .6 }), tire: new THREE.MeshStandardMaterial({ color: '#15161a', roughness: .9 }), lamp: new THREE.MeshBasicMaterial({ color: '#fff3b0' }), tail: new THREE.MeshBasicMaterial({ color: '#ff3b3b' }) };
    this.paint = COLORS.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: .35, metalness: .45 }));
    this.btn = document.createElement('button'); this.btn.type = 'button';
    this.btn.style.cssText = 'position:absolute;right:16px;top:42%;z-index:60;display:none;padding:12px 18px;border-radius:14px;border:2px solid #6ec6ff;background:rgba(10,24,40,.8);color:#fff;font:600 15px system-ui;touch-action:manipulation';
    container.appendChild(this.btn);
    this.btn.addEventListener('pointerdown', e => { e.preventDefault(); this.toggle(); }, { signal });
    window.addEventListener('keydown', e => { if (e.repeat || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName)) return; if (e.key.toLowerCase() === 'f') this.toggle(); }, { signal });
    const net = session.net;
    this.offCars = net?.on('cars', d => this.setCars(d.cars || []));
    this.offWreck = net?.on('carWreck', d => this.onWreck(d));
    this.offEnd = net?.on('matchEnd', () => this.clear());
    this.frame = (dt, now) => this.update(dt, now);
    engine.frameHooks.push(this.frame);
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  _build(i) {
    const g = new THREE.Group(), paint = this.paint[i % this.paint.length];
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    add(this.geo.body, paint, 0, .72, 0); add(this.geo.cabin, this.mat.glass, 0, 1.28, -.2);
    for (const [x, z] of [[-.95, 1.3], [.95, 1.3], [-.95, -1.3], [.95, -1.3]]) add(this.geo.wheel, this.mat.tire, x, .42, z);
    for (const x of [-.6, .6]) { add(this.geo.lamp, this.mat.lamp, x, .8, 2.06); add(this.geo.lamp, this.mat.tail, x, .8, -2.06); }
    return g;
  }

  setCars(list) {
    this.on = true;
    const ids = new Set(list.map(c => c.id));
    for (const [id, c] of this.cars) if (!ids.has(id)) { this._detach(c); c.group.removeFromParent(); this.cars.delete(id); }
    list.forEach((data, i) => {
      let c = this.cars.get(data.id);
      if (!c) { c = { data, group: this._build(+data.id.replace(/\D/g, '') || i), driver: null }; this.cars.set(data.id, c); this.E.scene.add(c.group); c.placed = false; }
      if (c.data.d !== data.d) c.placed = false;
      c.data = data;
    });
    this._refresh();
  }
  /** 車上沒人：停在原地；有人：車掛在駕駛身上（車身朝向跟著角色），並把駕駛的人形藏起來 */
  update() {
    const E = this.E, me = E.localPlayer, myId = this.session.me;
    for (const c of this.cars.values()) {
      const d = c.data, drv = d.d ? E.players.get(d.d) : null;
      if (drv) {
        if (c.driver !== drv) { this._detach(c); c.driver = drv; drv.model.add(c.group); c.group.position.set(0, 0, 0); c.group.rotation.set(0, 0, 0); }
        if (drv.hero?.visual) drv.hero.visual.visible = false;
      } else {
        if (c.driver) this._detach(c);
        if (!c.placed) { c.group.position.set(d.pos[0], d.pos[1], d.pos[2]); c.group.rotation.set(0, d.yaw || 0, 0); c.placed = true; }
      }
    }
    // 本機玩家的駕駛狀態
    const mine = [...this.cars.values()].find(c => c.data.d === myId);
    if (mine && !E.driving) { E.driving = true; this.boost = { kind: 'speedBoost', value: SPEED_MUL, until: Infinity }; E.statuses.push(this.boost); this.session.ui.hud.toast('開車！靠近敵人可以撞他（再按 F 下車）', true); }
    else if (!mine && E.driving) { E.driving = false; this._collide(me, false); E.statuses = E.statuses.filter(s => s !== this.boost); this.boost = null; }
    this._collide(me, !!mine);
    this._button(me, mine);
  }
  /** 開車時把碰撞半徑放大成車子的大小；如果上車的位置太窄放不下，先維持人的大小，開出去有空間再放大 */
  _collide(me, driving) {
    const col = me?.controller?.collider; if (!col) return;
    this._baseR ??= col.radius;
    if (!driving) { col.radius = this._baseR; return; }
    const p = me.mesh.position;
    if (col.radius !== CAR_RADIUS && col.world?.isFree(p.x, p.z, CAR_RADIUS)) col.radius = CAR_RADIUS;
  }
  _detach(c) {
    if (!c.driver) return;
    if (c.driver.hero?.visual) c.driver.hero.visual.visible = true;
    const p = c.driver.mesh.position; c.group.removeFromParent(); this.E.scene.add(c.group);
    c.group.position.set(p.x, c.data.pos?.[1] ?? p.y, p.z); c.group.rotation.set(0, c.driver.model.rotation.y, 0); c.driver = null; c.placed = true;
  }
  _refresh() { this._button(this.E.localPlayer, [...this.cars.values()].find(c => c.data.d === this.session.me)); }
  _nearest(me) {
    if (!me) return null; let best = null, bd = ENTER_RANGE;
    for (const c of this.cars.values()) { if (c.data.d) continue; const d = Math.hypot(c.group.position.x - me.mesh.position.x, c.group.position.z - me.mesh.position.z); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  _button(me, mine) {
    const alive = this.on && this.session.phase === 'match' && this.session.alive;
    if (!alive) { this.btn.style.display = 'none'; return; }
    if (mine) { this.btn.style.display = 'block'; this.btn.textContent = `下車 ［F］ · 車況 ${Math.max(0, Math.round(mine.data.hp))}/${mine.data.max}`; return; }
    const near = this._nearest(me);
    this.btn.style.display = near ? 'block' : 'none'; if (near) this.btn.textContent = '上車 ［F］';
  }
  toggle() {
    const s = this.session; if (s.phase !== 'match' || !s.alive) return;
    if (this.E.driving) return s.send('exitCar', {});
    const near = this._nearest(this.E.localPlayer); if (near) s.send('enterCar', { id: near.data.id });
  }
  onWreck(d) {
    const E = this.E, at = new THREE.Vector3(d.pos[0], (d.pos[1] || 0) + 1, d.pos[2]), col = new THREE.Color('#ff8a2b');
    E._burst(col, at, new THREE.Vector3(0, 0, 1), { count: 40, speed: 8, spread: 6 }); E._flash(col, at, 40, 400);
    const me = E.localPlayer; if (me && me.mesh.position.distanceTo(at) < 14) E._shake(.7);   // 爆炸才震動
    if (d.d === this.session.me) this.session.ui.hud.toast('車子被打爆了！', true);
  }
  clear() { for (const c of this.cars.values()) { this._detach(c); c.group.removeFromParent(); } this.cars.clear(); this.on = false; this.btn.style.display = 'none'; if (this.E.driving) { this.E.driving = false; this._collide(this.E.localPlayer, false); this.E.statuses = this.E.statuses.filter(s => s !== this.boost); } }
  dispose() {
    this.clear(); this.btn.remove(); this.offCars?.(); this.offWreck?.(); this.offEnd?.();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
    for (const g of Object.values(this.geo)) g.dispose(); for (const m of [...Object.values(this.mat), ...this.paint]) m.dispose();
  }
}
