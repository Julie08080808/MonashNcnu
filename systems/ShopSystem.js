// 路邊店家：走到店門口按 R（或螢幕上的鈕）進店 → 輪盤決定吃到什麼（結果由伺服器抽、動畫播完才生效）。
// 規則在 net/LocalServer.js，資料在 game/shops.js。
import * as THREE from 'three';
import { SHOP_KINDS, SHOP_RANGE } from '../game/shops.js';

const COLORS = ['#e8452c', '#f2c230', '#2fb36b', '#2f86f0', '#9b5de5', '#ff8a2b'];

export class ShopSystem {
  /** @param {{engine, session, container: HTMLElement, signal: AbortSignal}} o */
  constructor({ engine, session, container, signal }) {
    this.E = engine; this.session = session; this.container = container; this.shops = []; this.signs = new Map(); this.open = null; this.on = false;
    this.btn = document.createElement('button'); this.btn.type = 'button';
    this.btn.style.cssText = 'position:absolute;right:16px;top:32%;z-index:60;display:none;padding:12px 18px;border-radius:14px;border:2px solid #ffd166;background:rgba(40,28,8,.82);color:#fff;font:600 15px system-ui;touch-action:manipulation';
    container.appendChild(this.btn);
    this.btn.addEventListener('pointerdown', e => { e.preventDefault(); this.interact(); }, { signal });
    window.addEventListener('keydown', e => { if (e.repeat || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName)) return; if (e.key.toLowerCase() === 'r') this.interact(); }, { signal });
    const net = session.net;
    this.offShops = net?.on('shops', d => this.setShops(d.shops || []));
    this.offResult = net?.on('shopResult', d => this.spin(d));
    this.offEnd = net?.on('matchEnd', () => this.clear());
    this.frame = () => this.update();
    engine.frameHooks.push(this.frame);
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  setShops(list) {
    this.clear(); this.on = true; this.shops = list;
    for (const sh of list) {
      const k = SHOP_KINDS[sh.kind]; if (!k) continue;
      const c = document.createElement('canvas'); c.width = 256; c.height = 80; const x = c.getContext('2d');
      x.fillStyle = 'rgba(30,20,6,.82)'; x.beginPath(); x.roundRect(4, 4, 248, 72, 16); x.fill(); x.strokeStyle = '#ffd166'; x.lineWidth = 3; x.stroke();
      x.fillStyle = '#fff'; x.font = '600 34px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(`${k.icon} ${k.name}`, 128, 42);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
      sp.scale.set(2.6, .82, 1); sp.position.set(sh.door[0], 3.4, sh.door[1]); sp.renderOrder = 998; this.E.scene.add(sp); this.signs.set(sh.id, sp);
    }
  }
  _mine() { return this.E.localPlayer?.mesh.position || null; }
  _nearest() {
    const p = this._mine(); if (!p) return null; let best = null, bd = SHOP_RANGE;
    for (const sh of this.shops) { const d = Math.hypot(sh.door[0] - p.x, sh.door[1] - p.z); if (d < bd) { bd = d; best = sh; } }
    return best;
  }
  update() {
    const s = this.session, p = this._mine(), E = this.E;
    const canUse = this.on && s.phase === 'match' && s.alive && !E.driving && !this.open;
    for (const [id, sp] of this.signs) { const sh = this.shops.find(x => x.id === id); sp.visible = !!p && Math.hypot(sh.door[0] - p.x, sh.door[1] - p.z) < 26; }
    const near = canUse ? this._nearest() : null;
    this.btn.style.display = near ? 'block' : 'none';
    if (near) this.btn.textContent = `${SHOP_KINDS[near.kind].icon} 進入${SHOP_KINDS[near.kind].name} ［R］`;
  }
  interact() {
    const s = this.session; if (!this.on || s.phase !== 'match' || !s.alive || this.E.driving || this.open) return;
    const sh = this._nearest(); if (!sh) return;
    this._openWheel(sh);
  }

  /* ---------------------------------------------------------------- 輪盤畫面 */
  _openWheel(sh) {
    const k = SHOP_KINDS[sh.kind], n = k.slices.length;
    const el = document.createElement('div'); el.style.cssText = 'position:absolute;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);font-family:system-ui';
    el.innerHTML = `<style>
      .shop-card{position:relative;box-sizing:border-box;width:min(92vw,360px);max-height:96%;padding:12px;border-radius:18px;background:#2a1c0a;border:2px solid #ffd166;color:#fff;text-align:center;display:flex;flex-direction:column;align-items:center;gap:6px}
      .shop-wheel{position:relative;width:min(56vw,60vh,280px);aspect-ratio:1;flex:none}
      .shop-wheel canvas{width:100%;height:100%;display:block}
      .shop-side{display:flex;flex-direction:column;align-items:center;gap:6px}
      @media (orientation:landscape),(max-height:520px){
        .shop-card{width:auto;max-width:96vw;flex-direction:row;gap:14px;padding:8px 14px}
        .shop-wheel{width:min(78vh,44vw,300px)}
        .shop-side{width:min(36vw,230px)}
      }</style>
    <div class="shop-card">
      <div class="shop-wheel"><canvas width="560" height="560"></canvas>
        <div style="position:absolute;left:50%;top:-6px;transform:translateX(-50%);width:0;height:0;border-left:10px solid transparent;border-right:10px solid transparent;border-top:20px solid #fff;filter:drop-shadow(0 2px 2px #000)"></div></div>
      <div class="shop-side">
        <b style="font-size:17px">${k.icon} ${k.name}</b><div style="font-size:12px;opacity:.8">轉輪盤決定今天吃什麼！</div>
        <div class="shop-msg" style="min-height:44px;font-size:14px;line-height:1.35"></div>
        <div style="display:flex;gap:8px"><button class="shop-spin" type="button" style="padding:9px 22px;border-radius:12px;border:0;background:#ffd166;color:#2a1c0a;font:700 16px system-ui">轉！</button>
        <button class="shop-close" type="button" style="padding:9px 14px;border-radius:12px;border:1px solid #888;background:transparent;color:#fff;font:600 14px system-ui">離開</button></div>
      </div></div>`;
    this.container.appendChild(el);
    const cv = el.querySelector('canvas'), msg = el.querySelector('.shop-msg'), spinBtn = el.querySelector('.shop-spin'), closeBtn = el.querySelector('.shop-close');
    this.open = { sh, el, cv, msg, spinBtn, closeBtn, n, rot: 0, spinning: false };
    this.E.inputs.setEnabled(false); this._draw();
    spinBtn.addEventListener('pointerdown', e => { e.preventDefault(); if (this.open.spinning) return; this.open.spinning = true; spinBtn.disabled = true; msg.textContent = '轉轉轉…';
      this.session.send('shopSpin', { id: sh.id }); clearTimeout(this._unlock); this._unlock = setTimeout(() => { if (this.open && !this.open.result) { this.open.spinning = false; spinBtn.disabled = false; msg.textContent = ''; } }, 3500); });
    closeBtn.addEventListener('pointerdown', e => { e.preventDefault(); this._close(); });
  }
  _draw() {
    const o = this.open; if (!o) return; const k = SHOP_KINDS[o.sh.kind], n = o.n, ctx = o.cv.getContext('2d'), R = 280, a = Math.PI * 2 / n;
    ctx.clearRect(0, 0, 560, 560); ctx.save(); ctx.translate(R, R); ctx.rotate(o.rot);
    for (let i = 0; i < n; i++) {
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R - 6, -Math.PI / 2 + i * a, -Math.PI / 2 + (i + 1) * a); ctx.closePath();
      ctx.fillStyle = COLORS[i % COLORS.length]; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.stroke();
      ctx.save(); ctx.rotate(-Math.PI / 2 + (i + .5) * a); ctx.fillStyle = '#fff'; ctx.font = '700 34px system-ui'; ctx.textAlign = 'right'; ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
      ctx.fillText(k.slices[i].name, R - 30, 12); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, 34, 0, 7); ctx.fillStyle = '#2a1c0a'; ctx.fill(); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 6; ctx.stroke(); ctx.restore();
  }
  spin(d) {
    const o = this.open; if (!o || o.sh.id !== d.id) return;
    o.result = d; o.spinning = true; o.spinBtn.disabled = true; clearTimeout(this._unlock);
    const a = Math.PI * 2 / o.n, start = o.rot, target = start + Math.PI * 2 * 5 + ((-(d.idx + .5) * a - start) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2), t0 = performance.now();
    const step = now => {
      if (this.open !== o) return;
      const k = Math.min(1, (now - t0) / d.ms), e = 1 - Math.pow(1 - k, 3); o.rot = start + (target - start) * e; this._draw();
      if (k < 1) requestAnimationFrame(step); else { o.msg.innerHTML = `🎉 <b>${d.name}</b><br><small>${d.text}</small>`; o.spinBtn.textContent = '今天吃過了'; }
    };
    requestAnimationFrame(step);
  }
  _close() { const o = this.open; if (!o) return; this.open = null; o.el.remove(); this.E.inputs.setEnabled(true); }
  clear() { this._close(); for (const sp of this.signs.values()) { sp.removeFromParent(); sp.material.map?.dispose(); sp.material.dispose(); } this.signs.clear(); this.shops = []; this.on = false; this.btn.style.display = 'none'; }
  dispose() {
    this.clear(); this.btn.remove(); this.offShops?.(); this.offResult?.(); this.offEnd?.();
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
  }
}
