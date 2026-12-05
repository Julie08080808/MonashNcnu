// 可撿起的場景道具（椅子、木箱、鐵桶、路標桿）：畫面端。
//   - 地上的道具：畫出來、慢慢旋轉、腳下有綠色光圈
//   - 走近後出現「撿起」按鈕（電腦按 G）；撿起後道具舉在頭上，按攻擊就變成「揮道具」，傷害較高，揮幾次後壞掉
//   - 誰撿了、剩幾次、壞了沒，都以伺服器（房主）的通知為準（訊息 props）
// 傷害判定沿用引擎原本的 attack()：只是透過 engine.attackHook 換成較高的傷害和較大的範圍。
import * as THREE from 'three';
import { PROP_TYPES, PICKUP_RANGE } from '../game/propTypes.js';

const mat = (color, rough = .7) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: .05 });
const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; return o; };
const cyl = (r, h, m, x = 0, y = 0, z = 0, seg = 16) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); o.position.set(x, y, z); o.castShadow = true; return o; };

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
};

export class PropSystem {
  /** @param {{engine, session, container: HTMLElement, signal: AbortSignal}} o */
  constructor({ engine, session, container, signal }) {
    this.E = engine; this.session = session; this.container = container;
    this.items = new Map();     // id → { data, group, ring, held:boolean }
    this.swings = new Map();    // holderId → 揮擊動畫開始時間
    this.lastSwing = -Infinity;
    this.matchOn = false;

    const g = document.createElement('div');
    g.className = 'prop-box'; g.style.cssText = 'position:absolute;right:16px;bottom:96px;z-index:60;display:none';
    this.btn = document.createElement('button'); this.btn.type = 'button';
    this.btn.style.cssText = 'padding:12px 18px;border-radius:14px;border:2px solid #7dffb0;background:rgba(10,30,20,.75);color:#fff;font:600 15px system-ui,sans-serif;touch-action:manipulation;cursor:pointer';
    g.appendChild(this.btn); container.appendChild(g); this.box = g;
    this.btn.addEventListener('click', () => this.toggle(), { signal });
    window.addEventListener('keydown', e => {
      if (e.repeat || e.key.toLowerCase() !== 'g' || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName)) return;
      this.toggle();
    }, { signal });

    this.offProps = session.net?.on('props', d => this.setProps(d.props || []));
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
        const group = BUILDERS[data.kind]?.(); if (!group) continue;
        const ring = new THREE.Mesh(new THREE.RingGeometry(.55, .68, 32), new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2; ring.position.y = .05;
        it = { data, group, ring, mount: null }; this.items.set(data.id, it);
      }
      it.data = data;
    }
  }
  clear() { this.matchOn = false; for (const it of this.items.values()) this._remove(it); this.items.clear(); this.box.style.display = 'none'; }
  _remove(it) { it.group.removeFromParent(); it.ring.removeFromParent(); }

  /* -------------------------------------------------------------- 操作 */
  get mine() { return [...this.items.values()].find(it => it.data.held === this.session.me); }
  nearest() {
    const me = this.E.players.get(this.E.localId); if (!me) return null;
    let best = null, bd = PICKUP_RANGE;
    for (const it of this.items.values()) {
      if (it.data.held) continue;
      const d = Math.hypot(it.data.pos[0] - me.mesh.position.x, it.data.pos[2] - me.mesh.position.z);
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }
  toggle() {
    const s = this.session; if (s.phase !== 'match' || !s.alive) return;
    if (this.mine) s.send('drop'); else { const n = this.nearest(); if (n) s.send('pickup', { id: n.data.id }); }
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
        it.ring.removeFromParent();
        if (it.group.parent !== holder.model) { holder.model.add(it.group); }
        const base = it.group.userData.heldRotZ || 0;
        const k = this.swings.has(d.held) ? (now - this.swings.get(d.held)) / 320 : 2;
        it.group.position.set(0, 1.9, .12); it.group.scale.setScalar(1);
        it.group.rotation.set(k < 1 ? Math.sin(k * Math.PI) * 1.25 : 0, 0, base);
        if (k >= 1) this.swings.delete(d.held);
      } else {
        if (it.group.parent !== this.E.scene) this.E.scene.add(it.group);
        if (it.ring.parent !== this.E.scene) this.E.scene.add(it.ring);
        it.group.position.set(d.pos[0], d.pos[1] + .02, d.pos[2]); it.group.rotation.set(0, t * .8 + d.pos[0], 0);
        it.ring.position.set(d.pos[0], d.pos[1] + .06, d.pos[2]); it.ring.scale.setScalar(1 + Math.sin(t * 3) * .08);
      }
    }
    // 提示按鈕
    const s = this.session, mine = this.mine, near = !mine && s.alive && s.phase === 'match' ? this.nearest() : null;
    if (mine) { this.btn.textContent = `放下 ${PROP_TYPES[mine.data.kind].name}（剩 ${mine.data.dur} 次）［G］`; this.box.style.display = 'block'; }
    else if (near) { this.btn.textContent = `撿起 ${PROP_TYPES[near.data.kind].name} ［G］`; this.box.style.display = 'block'; }
    else this.box.style.display = 'none';
  }

  dispose() {
    this.clear(); this.offProps?.(); this.offEnd?.();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
    if (this.E.attackHook) this.E.attackHook = null;
    this.box.remove();
  }
}
