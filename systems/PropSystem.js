// 可撿起的場景道具（椅子、木箱、鐵桶、路標桿、拍照物品）：畫面端。
//   - 地上的道具：畫出來、慢慢旋轉、腳下有綠色光圈（拍照物品頭上會顯示名稱）
//   - 走近後出現「撿起」按鈕（電腦按 G）；撿起後道具舉在頭上，按攻擊就變成「揮道具」，傷害較高，揮幾次後壞掉
//   - 手上有道具時還有「丟出去」（電腦按 K）：道具飛出去，打到人或建築造成傷害，落地就消失
//   - 誰撿了、剩幾次、飛到哪、壞了沒，都以伺服器（房主）的通知為準（訊息 props）
// 傷害判定沿用引擎原本的 attack()：只是透過 engine.attackHook 換成較高的傷害和較大的範圍。
import * as THREE from 'three';
import { PROP_TYPES, PICKUP_RANGE, ELEMENT_INFO } from '../game/propTypes.js';
import { drawSketch } from '../game/sketch.js';

const mat = (color, rough = .7) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: .05 });
const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; return o; };
const cyl = (r, h, m, x = 0, y = 0, z = 0, seg = 16, r2 = r) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, seg), m); o.position.set(x, y, z); o.castShadow = true; return o; };

/** 拍照物品的外形：依 AI 認出的名稱挑一個簡單造型，顏色用照片裡物品的主色 */
const SHAPES = [['cup', /杯|馬克|碗/], ['bottle', /瓶|壺|罐|保溫|水|飲料|液/], ['plant', /植|葉|花|草|盆栽|樹|竹/], ['rock', /石|磚|陶|土|沙|泥|岩/]];
const shapeOf = label => (SHAPES.find(([, re]) => re.test(label || '')) || ['box'])[0];

function labelSprite(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d'); x.font = '600 30px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.roundRect?.(8, 8, 240, 48, 14); x.fill();
  x.fillStyle = '#fff'; x.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(1.2, .3, 1); return s;
}

/** 原點在腳下（底部）。heldRotZ：舉在頭上時要不要橫放。 */
const BUILDERS = {
  chair() {
    const g = new THREE.Group(), w = mat('#9b6b3f');
    g.add(box(.5, .06, .5, w, 0, .45, 0), box(.5, .5, .06, w, 0, .75, -.22));
    for (const [x, z] of [[-.21, -.21], [.21, -.21], [-.21, .21], [.21, .21]]) g.add(box(.05, .45, .05, w, x, .225, z));
    return g;
  },
  crate() {
    const g = new THREE.Group(), w = mat('#b98a4a'), d = mat('#6e4d24');
    g.add(box(.6, .6, .6, w, 0, .3, 0));
    for (const y of [.08, .52]) g.add(box(.64, .08, .64, d, 0, y, 0));
    return g;
  },
  barrel() {
    const g = new THREE.Group(), b = mat('#4f6a98', .5), r = mat('#2c313d', .4);
    g.add(cyl(.3, .8, b, 0, .4, 0, 20));
    for (const y of [.15, .65]) g.add(cyl(.315, .06, r, 0, y, 0, 20));
    return g;
  },
  signpost() {
    const g = new THREE.Group();
    g.add(cyl(.04, 1.6, mat('#7a7f88', .4), 0, .8, 0, 8), box(.5, .35, .03, mat('#d94a3a', .5), 0, 1.45, .04));
    g.userData.heldRotZ = Math.PI / 2;
    return g;
  },
  photo(data, parts) {
    const g = new THREE.Group(), m = mat(data.color || '#c9b458', .5), shape = shapeOf(data.label);
    if (parts) { // AI 畫的圖（OpenAI 寫實圖或向量圖）：用兩片交叉的立牌，從哪個方向看都看得到
      const c = document.createElement('canvas'); c.width = c.height = 256;
      if (parts.img) { const im = new Image(); im.onload = () => { c.getContext('2d').drawImage(im, 0, 0, 256, 256); tex.needsUpdate = true; }; im.src = parts.img; } else drawSketch(c.getContext('2d'), parts, 256);
      var tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const pm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: .35, side: THREE.DoubleSide });
      for (const ry of [0, Math.PI / 2]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), pm); p.position.y = .58; p.rotation.y = ry; g.add(p); }
    } else if (shape === 'cup') { g.add(cyl(.17, .32, m, 0, .16, 0, 20)); const h = new THREE.Mesh(new THREE.TorusGeometry(.1, .03, 8, 16), m); h.position.set(.2, .17, 0); g.add(h); }
    else if (shape === 'bottle') { g.add(cyl(.14, .55, m, 0, .28, 0, 20), cyl(.06, .2, m, 0, .65, 0, 12)); }
    else if (shape === 'plant') { g.add(cyl(.17, .22, mat('#8a5a3a'), 0, .11, 0, 14)); for (const [x, z, h] of [[0, 0, .6], [.1, .06, .45], [-.1, -.05, .5]]) g.add(cyl(.0, h, m, x, .22 + h / 2, z, 8, .12)); }
    else if (shape === 'rock') { const r = new THREE.Mesh(new THREE.IcosahedronGeometry(.3, 0), m); r.position.y = .25; r.scale.set(1, .8, .9); r.castShadow = true; g.add(r); }
    else g.add(box(.42, .42, .42, m, 0, .21, 0));
    const tag = labelSprite((data.label || '物品') + (data.el ? `（${data.el}）` : '')); tag.position.y = 1.35; g.add(tag); g.userData.tag = tag;
    // 遠方也看得到的光柱（拍照道具掉在地上時才亮），顏色用照片主色
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, 16, 8, 1, true), new THREE.MeshBasicMaterial({ color: data.color || '#c9b458', transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    beam.position.y = 8; g.add(beam); g.userData.beam = beam;
    return g;
  },
};
const nameOf = data => (data.kind === 'photo' ? data.label + (data.el ? `（${data.el}）` : '') : PROP_TYPES[data.kind]?.name) || '道具';

export class PropSystem {
  /** @param {{engine, session, container: HTMLElement, signal: AbortSignal}} o */
  constructor({ engine, session, container, signal }) {
    this.E = engine; this.session = session; this.container = container;
    this.items = new Map();     // id → { data, group, ring }
    this.swings = new Map();    // holderId → 揮擊動畫開始時間
    this.matchOn = false;
    this.art = new Map();       // 道具 id → AI 畫的向量圖
    this.radar = document.createElement('div');   // 最近的拍照道具在哪個方向、多遠
    this.radar.className = 'prop-radar'; this.radar.style.cssText = 'position:absolute;left:50%;top:56px;transform:translateX(-50%);z-index:55;display:none;align-items:center;gap:8px;padding:4px 12px;border-radius:20px;background:rgba(0,0,0,.55);color:#fff;font:600 14px system-ui,sans-serif;pointer-events:none';
    this.radarArrow = document.createElement('span'); this.radarArrow.textContent = '▲'; this.radarArrow.style.cssText = 'display:inline-block;color:#7dffb0;font-size:18px';
    this.radarText = document.createElement('span'); this.radar.append(this.radarArrow, this.radarText); container.appendChild(this.radar);

    const g = document.createElement('div');
    g.className = 'prop-box'; g.style.cssText = 'position:absolute;right:16px;bottom:96px;z-index:60;display:none;gap:8px;flex-direction:column;align-items:flex-end';
    const mk = () => { const b = document.createElement('button'); b.type = 'button'; b.style.cssText = 'padding:12px 18px;border-radius:14px;border:2px solid #7dffb0;background:rgba(10,30,20,.75);color:#fff;font:600 15px system-ui,sans-serif;touch-action:manipulation;cursor:pointer'; g.appendChild(b); return b; };
    this.btn = mk(); this.useBtn = mk(); this.useBtn.style.borderColor = '#ffe066'; this.throwBtn = mk(); this.throwBtn.style.borderColor = '#ffb86b'; this.throwBtn.textContent = '丟出去 ［K］';
    container.appendChild(g); this.box = g;
    this.btn.addEventListener('pointerdown', e => { e.preventDefault(); this.toggle(); }, { signal });
    this.throwBtn.addEventListener('pointerdown', e => { e.preventDefault(); this.throw(); }, { signal });
    this.useBtn.addEventListener('pointerdown', e => { e.preventDefault(); this.useProp(); }, { signal });
    this.dark = document.createElement('div');   // 暗屬性：視野變暗
    this.dark.style.cssText = 'position:absolute;inset:0;z-index:50;pointer-events:none;opacity:0;transition:opacity .4s;background:radial-gradient(circle at 50% 50%,rgba(0,0,0,.35) 8%,rgba(0,0,0,.97) 55%)';
    container.appendChild(this.dark);
    this.revealUntil = 0; this.marks = new Map();   // 光屬性：敵人頭上的標記
    const net = session.net;
    this.offUse = net?.on('propUsed', d => this.onUsed(d));
    this.offFresh = net?.on('propsRefreshed', d => session.ui.hud.toast(`新道具刷新了（${d.n} 個）！看雷達找找`, true));
    this.offReveal = net?.on('reveal', d => { if (d.by === session.me) this.revealUntil = performance.now() + (d.ms || 8000); });
    this.offBlind = net?.on('blind', d => { this.dark.style.opacity = '1'; clearTimeout(this._darkT); this._darkT = setTimeout(() => { this.dark.style.opacity = '0'; }, d.ms || 5000); session.ui.hud.toast('視野被遮住了！', true); });
    window.addEventListener('keydown', e => {
      if (e.repeat || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName)) return;
      const k = e.key.toLowerCase(); if (k === 'g') this.toggle(); else if (k === 'k') this.throw(); else if (k === 'e') this.useProp();
    }, { signal });

    this.offProps = session.net?.on('props', d => this.setProps(d.props || []));
    this.offArt = session.net?.on('propArt', d => { for (const [id, parts] of Object.entries(d.art || {})) { this.art.set(id, parts); const it = this.items.get(id); if (it) this._rebuild(it); } });
    this.offEnd = session.net?.on('matchEnd', () => this.clear());
    this.frame = (dt, now) => this.update(dt, now);
    engine.frameHooks.push(this.frame);
    engine.attackHook = opts => this.attackHook(opts);
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  /* -------------------------------------------------------------- 伺服器通知 */
  setProps(list) {
    this.matchOn = true;
    const ids = new Set(list.map(p => p.id));
    for (const [id, it] of this.items) if (!ids.has(id)) { this._remove(it); this.items.delete(id); }
    for (const data of list) {
      let it = this.items.get(data.id);
      if (!it) {
        const group = BUILDERS[data.kind]?.(data, this.art.get(data.id)); if (!group) continue;
        const ring = new THREE.Mesh(new THREE.RingGeometry(.55, .68, 32), new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2;
        it = { data, group, ring, placed: false }; this.items.set(data.id, it);
      }
      it.data = data;
    }
  }
  /** 圖案晚到了：把這個道具換成畫好的圖 */
  _rebuild(it) {
    const old = it.group; it.group = BUILDERS[it.data.kind](it.data, this.art.get(it.data.id));
    it.group.position.copy(old.position); it.group.rotation.copy(old.rotation); old.parent?.add(it.group); this._dispose(old);
  }
  clear() { this.matchOn = false; for (const it of this.items.values()) this._remove(it); this.items.clear(); this.art.clear(); this.box.style.display = 'none'; this.radar.style.display = 'none'; }
  _remove(it) { this._dispose(it.group); it.ring.removeFromParent(); }
  _dispose(group) { group.removeFromParent(); group.traverse(o => { if (o.isSprite || o.isMesh) { o.material?.map?.dispose?.(); if (o.material && !Array.isArray(o.material)) o.material.dispose(); if (o.isMesh) o.geometry?.dispose(); } }); }

  /* -------------------------------------------------------------- 操作 */
  get mine() { return [...this.items.values()].find(it => it.data.held === this.session.me); }
  nearest() {
    const me = this.E.players.get(this.E.localId); if (!me) return null;
    let best = null, bd = PICKUP_RANGE;
    for (const it of this.items.values()) {
      if (it.data.held || it.data.fly) continue;
      const d = Math.hypot(it.data.pos[0] - me.mesh.position.x, it.data.pos[2] - me.mesh.position.z);
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }
  toggle() {
    const s = this.session; if (s.phase !== 'match' || !s.alive) return;
    if (this.mine) s.send('drop'); else { const n = this.nearest(); if (n) s.send('pickup', { id: n.data.id }); }
  }
  useProp() {
    const s = this.session; if (s.phase !== 'match' || !s.alive || !this.mine || this.mine.data.kind !== 'photo') return;
    s.send('useProp');
  }
  /** 有人使用了拍照道具：特效（每個人都看得到）＋ 自己的提示 */
  onUsed(d) {
    const E = this.E, p = E.players.get(d.id), tgt = d.target ? E.players.get(d.target) : null, info = ELEMENT_INFO[d.el] || ELEMENT_INFO['通用'];
    const col = new THREE.Color(info.color), dir = new THREE.Vector3(0, 0, 1);
    if (p) { const at = p.mesh.position.clone(); E._shockwave(col, at, 2.6, 700); E._burst(col, at.clone().setY(1), dir, { count: 30, speed: 5, spread: 6 }); E._flash(col, at.clone().setY(1.4), 26, 400); }
    if (tgt) { const at = tgt.mesh.position.clone(); E._shockwave(col, at, 2.2, 600); E._burst(col, at.clone().setY(1.2), dir, { count: 26, speed: 6, spread: 6 }); E._flash(col, at.clone().setY(1.5), 30, 300); if (d.el === '雷') { const bolt = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, 14, 6), E._glowMat(col, .95)); bolt.position.copy(at).setY(7); E._fx(bolt, 260, { op: .95 }); if (d.target === this.session.me) E._shake(.8); } }
    if (d.name === '炸彈') E._shake(.9);   // 只有炸彈才震動畫面
    if (d.id === this.session.me) this.session.ui.hud.toast(`使用 ${d.name}：${d.text}`, true);
    else if (d.target === this.session.me) this.session.ui.hud.toast(`被 ${d.name} 影響了（${d.el}）`, true);
  }
  _updateMarks(now) {
    const on = now < this.revealUntil;
    for (const [id, pl] of this.E.players) {
      if (id === this.E.localId) continue;
      let m = this.marks.get(id);
      if (on && pl.hp > 0) {
        if (!m) { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#fff6a0'; x.strokeStyle = '#000'; x.lineWidth = 5; x.beginPath(); x.moveTo(8, 10); x.lineTo(56, 10); x.lineTo(32, 56); x.closePath(); x.stroke(); x.fill();
          m = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true })); m.scale.set(1.1, 1.1, 1); m.renderOrder = 999; m.position.y = 3.2; pl.mesh.add(m); this.marks.set(id, m); }
        m.visible = true;
      } else if (m) m.visible = false;
    }
  }
  throw() {
    const s = this.session; if (s.phase !== 'match' || !s.alive || !this.mine) return;
    const f = this.E.facing; s.send('throw', { dir: [f.x, 0, f.z] });
  }
  /** 引擎的攻擊前置處理：拿著道具時，普攻換成揮道具（元素攻擊不變）。 */
  attackHook(opts = {}) {
    const E = this.E, now = performance.now();
    if (opts.visualOnly) { if (opts.actor && [...this.items.values()].some(it => it.data.held === opts.actor)) this.swings.set(opts.actor, now); return opts; }
    const it = this.mine; if (!it || opts.element || this.session.phase !== 'match') return opts;
    const cfg = E.players.get(E.localId)?.config, type = PROP_TYPES[it.data.kind];
    if (!cfg) return opts;
    // 冷卻 700ms：引擎自己也用同一個冷卻擋掉太快的第二下，所以只有真的揮出去時才通知伺服器扣耐久
    if (now - E.lastAttack >= 700) {
      this.swings.set(this.session.me, now);
      const me = E.players.get(E.localId);
      const b = me && E.buildings ? E.buildings.hitTest(me.mesh.position, E.facing, type.range) : []; // 打得到哪些建築（伺服器會再檢查一次）
      this.session.send('propSwing', { b });
    }
    return { ...opts, damage: Math.round((cfg.combat?.damage ?? 20) * type.damageMul), range: type.range, angle: 130, cooldown: 700 };
  }

  /* -------------------------------------------------------------- 每一幀 */
  update(dt, now) {
    if (!this.matchOn) return;
    const t = now / 1000;
    for (const it of this.items.values()) {
      const d = it.data, holder = d.held ? this.E.players.get(d.held) : null;
      if (holder) {
        it.ring.removeFromParent(); it.placed = false; if (it.group.userData.beam) it.group.userData.beam.visible = false;
        if (it.group.parent !== holder.model) holder.model.add(it.group);
        const base = it.group.userData.heldRotZ || 0;
        const k = this.swings.has(d.held) ? (now - this.swings.get(d.held)) / 320 : 2;
        it.group.position.set(0, 1.9, .12); it.group.scale.setScalar(1);
        it.group.rotation.set(k < 1 ? Math.sin(k * Math.PI) * 1.25 : 0, 0, base);
        if (k >= 1) this.swings.delete(d.held);
      } else if (d.fly) {   // 飛行中：跟著伺服器給的位置（平滑一下），一邊翻滾
        it.ring.removeFromParent(); if (it.group.userData.beam) it.group.userData.beam.visible = false;
        if (it.group.parent !== this.E.scene) this.E.scene.add(it.group);
        // 伺服器只在丟出時通知一次（起點＋速度），飛行軌跡在每台手機上自己算，才不會一格一格卡
        if (!it.sim || it.sim.src !== d.v) it.sim = { src: d.v, v: [...(d.v || [0, 0, 0])] }, it.group.position.set(d.pos[0], d.pos[1], d.pos[2]);
        const p = it.group.position, sv = it.sim.v; sv[1] -= 9.8 * dt;
        p.set(p.x + sv[0] * dt, Math.max(.2, p.y + sv[1] * dt), p.z + sv[2] * dt); it.placed = true;
        it.group.rotation.x += dt * 14; it.group.rotation.z = 0;
      } else {
        if (it.group.parent !== this.E.scene) { this.E.scene.add(it.group); it.placed = false; }
        if (it.ring.parent !== this.E.scene) this.E.scene.add(it.ring);
        if (it.group.userData.beam) it.group.userData.beam.visible = this._dist(d) > 7;   // 靠近了就不用光柱（免得擋住畫面）
        it.group.position.set(d.pos[0], d.pos[1] + .02, d.pos[2]); it.group.rotation.set(0, t * .8 + d.pos[0], 0);
        it.ring.position.set(d.pos[0], d.pos[1] + .06, d.pos[2]); it.ring.scale.setScalar(1 + Math.sin(t * 3) * .08);
      }
    }
    this._updateRadar(); this._updateMarks(now);
    // 提示按鈕
    const s = this.session, mine = this.mine, near = !mine && s.alive && s.phase === 'match' ? this.nearest() : null;
    if (mine) {
      this.btn.textContent = `放下 ${nameOf(mine.data)}（剩 ${mine.data.dur} 次）［G］`; this.throwBtn.style.display = ''; this.box.style.display = 'flex';
      const ph = mine.data.kind === 'photo'; this.useBtn.style.display = ph ? '' : 'none';
      if (ph) this.useBtn.textContent = `使用 ${(ELEMENT_INFO[mine.data.el] || ELEMENT_INFO['通用']).name}［E］`;
    }
    else if (near) { this.btn.textContent = `撿起 ${nameOf(near.data)} ［G］`; this.throwBtn.style.display = 'none'; this.useBtn.style.display = 'none'; this.box.style.display = 'flex'; }
    else this.box.style.display = 'none';
  }

  _dist(d) { const me = this.E.players.get(this.E.localId); return me ? Math.hypot(d.pos[0] - me.mesh.position.x, d.pos[2] - me.mesh.position.z) : 99; }

  /** 畫面上方：最近的拍照道具在哪個方向、多遠（掉在地圖隨機位置，不指路很難找） */
  _updateRadar() {
    const tn = performance.now(); if (tn - (this._radarT || 0) < 90) return; this._radarT = tn;   // 一秒約 11 次就夠，不用每一幀都改畫面
    const me = this.E.players.get(this.E.localId), s = this.session;
    let best = null, bd = Infinity;
    if (me && !this.mine && s.alive && s.phase === 'match') for (const it of this.items.values()) {
      if (it.data.kind !== 'photo' || it.data.held || it.data.fly) continue;
      const d = Math.hypot(it.data.pos[0] - me.mesh.position.x, it.data.pos[2] - me.mesh.position.z);
      if (d < bd) { bd = d; best = it; }
    }
    if (!best) { this.radar.style.display = 'none'; return; }
    const f = this.E.camera.getWorldDirection(this._fwd ||= new THREE.Vector3()), fl = Math.hypot(f.x, f.z) || 1, fx = f.x / fl, fz = f.z / fl;
    const dx = best.data.pos[0] - me.mesh.position.x, dz = best.data.pos[2] - me.mesh.position.z;
    const ang = Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz);   // 目標在鏡頭的哪一側（0＝正前方，順時針為正）
    this.radarArrow.style.transform = `rotate(${ang}rad)`;
    const txt = `${best.data.label || '物品'}　${Math.round(bd)} m`; if (txt !== this._radarTxt) this.radarText.textContent = this._radarTxt = txt;
    this.radar.style.display = 'flex';
  }

  dispose() {
    this.clear(); this.offProps?.(); this.offArt?.(); this.offEnd?.(); this.offUse?.(); this.offFresh?.(); this.offReveal?.(); this.offBlind?.(); this.radar.remove(); this.dark.remove(); clearTimeout(this._darkT);
    for (const m of this.marks.values()) m.removeFromParent();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
    if (this.E.attackHook) this.E.attackHook = null;
    this.box.remove();
  }
}
