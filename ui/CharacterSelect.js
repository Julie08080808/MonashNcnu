// 角色選擇畫面 — card grid, live 3D turntable preview, five-stat bars + pentagon radar chart, and the
// character's weapon / normal attack / skill info, all read from characters/config/characterConfig.js.
// Usage:
//   const select = new CharacterSelect({ current: 'aero', onConfirm: id => engine.setHero(id) });
//   select.open({ closable: false });   // first pick (no close button)
import * as THREE from 'three';
import { ROSTER, CHARACTERS, STAT_KEYS, STAT_LABELS, STATES, getCharacterConfig } from '../characters/config/characterConfig.js';
import { HERO_BUILDERS } from '../characters/heroes/ChibiHero.js';

const STILL = Object.freeze({ yaw: 0, horizontalSpeed: 0, velocity: new THREE.Vector3(), grounded: true, events: [], landImpact: 0, inputStrength: 0 });
const thumbs = new Map(); // id → dataURL, rendered once per page load
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------------------------------------------------------------- radar chart */
function radarSVG(selectedId, size = 220) {
  const c = size / 2, R = size / 2 - 34, n = STAT_KEYS.length;
  const pt = (i, v) => { const a = -Math.PI / 2 + i / n * Math.PI * 2; return [c + Math.cos(a) * R * v, c + Math.sin(a) * R * v]; };
  const poly = (vals) => vals.map((v, i) => pt(i, v).map(x => x.toFixed(1)).join(',')).join(' ');
  let s = `<svg viewBox="0 0 ${size} ${size}" class="radar" role="img" aria-label="能力雷達圖">`;
  for (const k of [.25, .5, .75, 1]) s += `<polygon points="${poly(STAT_KEYS.map(() => k))}" class="grid"/>`;
  STAT_KEYS.forEach((_, i) => { const [x, y] = pt(i, 1); s += `<line x1="${c}" y1="${c}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="axis"/>`; });
  for (const ch of ROSTER) if (ch.id !== selectedId) s += `<polygon points="${poly(STAT_KEYS.map(k => ch.stats[k] / 100))}" fill="none" stroke="${ch.color}" stroke-opacity=".28" stroke-width="1"/>`;
  const sel = CHARACTERS[selectedId];
  const vals = STAT_KEYS.map(k => sel.stats[k] / 100);
  s += `<polygon points="${poly(vals)}" fill="${sel.color}" fill-opacity=".32" stroke="${sel.color}" stroke-width="2.2" stroke-linejoin="round" class="sel"/>`;
  vals.forEach((v, i) => { const [x, y] = pt(i, v); s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="${sel.color}"/>`; });
  STAT_KEYS.forEach((k, i) => {
    const [x, y] = pt(i, 1.2);
    s += `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle">${STAT_LABELS[k]}<tspan class="v" x="${x.toFixed(1)}" dy="13">${sel.stats[k]}</tspan></text>`;
  });
  return s + '</svg>';
}

/* ---------------------------------------------------------------- 3D preview stage */
class PreviewStage {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, .1, 50);
    this.scene.add(new THREE.HemisphereLight('#dfefff', '#26324a', 1.6));
    const key = new THREE.DirectionalLight('#ffffff', 2.4); key.position.set(2.5, 4, 3.5); this.scene.add(key);
    this.rim = new THREE.DirectionalLight('#ffffff', 2.2); this.rim.position.set(-3, 2.5, -3); this.scene.add(this.rim);
    this.ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: .9, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.discMat = new THREE.MeshBasicMaterial({ color: '#0b1622', transparent: true, opacity: .85 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(.62, .7, 48), this.ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = .005;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(.66, 48), this.discMat); disc.rotation.x = -Math.PI / 2;
    this.scene.add(disc, ring);
    this.pivot = new THREE.Group(); this.scene.add(this.pivot);
    this.hero = null; this.heroId = null; this.yaw = -.5; this.spin = .45; this.clock = new THREE.Clock();
  }
  frame(w, h, dist = 5.6, lookY = .95) {
    const pr = this.renderer.getPixelRatio(), el = this.renderer.domElement;
    if (el.width !== Math.floor(w * pr) || el.height !== Math.floor(h * pr)) this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.camera.position.set(0, 1.35, dist); this.camera.lookAt(0, lookY, 0);
  }
  show(id) {
    if (this.heroId === id) return this.hero;
    this.hero?.dispose(); this.hero = null;
    const cfg = getCharacterConfig(id);
    cfg.weapon.particles = 18;
    const H = HERO_BUILDERS[cfg.model.builder];
    this.hero = new H(cfg).init();
    this.pivot.add(this.hero.root); this.heroId = id;
    const col = new THREE.Color(cfg.color);
    this.ringMat.color.copy(col).multiplyScalar(1.6); this.rim.color.copy(col).lerp(new THREE.Color('#ffffff'), .35);
    for (let i = 0; i < 4; i++) this.hero.update(1 / 30, STILL); // settle the pose
    return this.hero;
  }
  tick(dt) {
    if (!this.hero) return;
    this.yaw += this.spin * dt;
    this.hero.model.rotation.y = this.yaw;
    this.hero.update(Math.min(dt, 1 / 20), STILL);
    this.renderer.render(this.scene, this.camera);
  }
  async snapshot(id, w, h) {
    this.show(id);
    await Promise.race([this.hero.glbReady, new Promise(r => setTimeout(r, 8000))]);   // 等外部模型載入，縮圖才不會拍到載入前的臨時小人
    if (this.heroId !== id) return null;
    for (let i = 0; i < 4; i++) this.hero.update(1 / 30, STILL); this.hero.model.rotation.y = -.35; this.hero.update(1 / 60, STILL);
    this.frame(w, h, 4.4, .95);
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
  dispose() {
    this.hero?.dispose(); this.hero = null; this.heroId = null;
    this.scene.traverse(o => { o.geometry?.dispose(); });
    this.ringMat.dispose(); this.discMat.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss?.();
  }
}

/* ---------------------------------------------------------------- overlay */
export class CharacterSelect {
  constructor({ current = ROSTER[0].id, onConfirm = () => {}, onOpen = () => {}, onClose = () => {}, parent = document.body } = {}) {
    this.current = CHARACTERS[current] ? current : ROSTER[0].id;
    this.selected = this.current;
    this.onConfirm = onConfirm; this.onOpen = onOpen; this.onClose = onClose;
    this.el = document.createElement('div');
    this.el.className = 'char-select'; this.el.hidden = true;
    this.el.setAttribute('role', 'dialog'); this.el.setAttribute('aria-modal', 'true'); this.el.setAttribute('aria-label', '選擇角色');
    this.el.innerHTML = `
      <div class="cs-panel">
        <div class="cs-head">
          <div><small>GLITCH ARENA · 六大角色</small><h2>選擇角色</h2></div>
          <button class="cs-close" aria-label="關閉" title="關閉 (Esc)">✕</button>
        </div>
        <div class="cs-body">
          <div class="cs-grid" role="listbox" aria-label="角色列表">
            ${ROSTER.map((c, i) => `
              <button class="cs-card" role="option" data-id="${c.id}" style="--c:${c.color}" title="${esc(c.name)} ${esc(c.englishName)}（${i + 1}）">
                <span class="cs-thumb"><img alt="" draggable="false"></span>
                <b>${esc(c.name)}</b><small>${esc(c.englishName)} · ${esc(c.roleLabel)}</small>
              </button>`).join('')}
          </div>
          <div class="cs-stage">
            <canvas aria-label="角色 3D 預覽（可拖曳旋轉）"></canvas>
            <div class="cs-try">
              <button data-try="ATTACK">普攻示範</button><button data-try="SKILL">技能示範</button>
            </div>
          </div>
          <div class="cs-info"></div>
        </div>
        <div class="cs-foot">
          <small>← → / 1–6 切換 · Enter 確認 · 拖曳預覽可旋轉</small>
          <button class="cs-confirm">確認出戰</button>
        </div>
      </div>`;
    parent.appendChild(this.el);
    this.$ = s => this.el.querySelector(s);
    this.canvas = this.$('.cs-stage canvas');
    this.info = this.$('.cs-info');

    this.el.addEventListener('click', e => {
      const card = e.target.closest('.cs-card'); if (card) return this.select(card.dataset.id);
      const t = e.target.closest('[data-try]'); if (t && this.stage?.hero) { this.stage.hero.play(STATES[t.dataset.try]); this.stage.spin = .15; }
      if (e.target.closest('.cs-confirm')) this.confirm();
      if (e.target.closest('.cs-close') || e.target === this.el) { if (this.closable) this.close(); }
    });
    this._key = e => {
      if (this.el.hidden) return;
      const i = ROSTER.findIndex(c => c.id === this.selected);
      let handled = true;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') this.select(ROSTER[(i + 1) % ROSTER.length].id);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') this.select(ROSTER[(i + ROSTER.length - 1) % ROSTER.length].id);
      else if (/^[1-6]$/.test(e.key)) this.select(ROSTER[+e.key - 1].id);
      else if (e.key === 'Enter') this.confirm();
      else if (e.key === 'Escape') { if (this.closable) this.close(); }
      else if (e.key !== 'Tab') handled = false;
      if (handled) { if (e.key !== 'Tab') e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', this._key, true);
    // drag to rotate the preview
    let drag = null;
    this.canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, yaw: this.stage?.yaw ?? 0 }; this.canvas.setPointerCapture(e.pointerId); if (this.stage) this.stage.spin = 0; });
    this.canvas.addEventListener('pointermove', e => { if (drag && this.stage) this.stage.yaw = drag.yaw + (e.clientX - drag.x) * .012; });
    for (const t of ['pointerup', 'pointercancel']) this.canvas.addEventListener(t, () => { drag = null; if (this.stage) this.stage.spin = .45; });
    this._resize = () => this._fit();
  }

  get isOpen() { return !this.el.hidden; }

  open({ closable = true } = {}) {
    this.closable = closable;
    this.$('.cs-close').hidden = !closable;
    this.selected = this.current;
    this.el.hidden = false;
    try {
      this.stage = new PreviewStage(this.canvas);
      this._renderThumbs();
    } catch (err) { console.warn('[select] 3D preview unavailable', err); this.stage = null; this.el.classList.add('no3d'); }
    this.select(this.selected, true);
    window.addEventListener('resize', this._resize);
    this._ro = typeof ResizeObserver === 'function' ? new ResizeObserver(this._resize) : null; this._ro?.observe(this.canvas);
    this._fit();
    let last = performance.now();
    const loop = now => { if (this.el.hidden) return; this._raf = requestAnimationFrame(loop); const dt = (now - last) / 1000; last = now; this.stage?.tick(Math.min(dt, .1)); };
    this._raf = requestAnimationFrame(loop);
    this.onOpen();
    this.$('.cs-confirm').focus({ preventScroll: true });
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._resize); this._ro?.disconnect(); this._ro = null;
    this.stage?.dispose(); this.stage = null; // free the second WebGL context while playing
    this.onClose();
  }

  confirm() {
    const changed = this.selected !== this.current;
    this.current = this.selected;
    try { localStorage.setItem('ga-hero', this.current); } catch {}
    this.close();
    this.onConfirm(this.current, changed);
  }

  select(id, force = false) {
    if (!CHARACTERS[id] || (id === this.selected && !force && this._shown === id)) return;
    this.selected = id; this._shown = id;
    const c = CHARACTERS[id], cfg = getCharacterConfig(id);
    this.el.style.setProperty('--c', c.color);
    for (const b of this.el.querySelectorAll('.cs-card')) { const on = b.dataset.id === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); b.classList.toggle('current', b.dataset.id === this.current); }
    if (this.stage) { this.stage.show(id); this.stage.yaw = -.5; this._fit(); }
    const g = cfg.combat, mv = cfg.movement;
    this.info.innerHTML = `
      <div class="cs-title"><h3>${esc(c.name)} <span>${esc(c.englishName)}</span></h3><em>${esc(c.roleLabel)}</em></div>
      <dl class="cs-kit">
        <div><dt>武器</dt><dd>${esc(c.weapon.name)}</dd></div>
        <div><dt>普攻</dt><dd>${esc(c.normalAttack.name)} <small>${c.normalAttack.shape === 'line' ? '直線' : '扇形'} · ${g.range} m · ${g.damage} 傷害</small></dd></div>
        <div><dt>技能</dt><dd>${esc(c.skill.name)} <small>${esc(c.skill.desc)} · 冷卻 ${(c.skill.cooldown / 1000).toFixed(0)} 秒</small></dd></div>
        <div><dt>優點</dt><dd>${esc(c.strengths)}</dd></div>
        <div><dt>弱點</dt><dd>${esc(c.weakness)}</dd></div>
      </dl>
      <div class="cs-stats">
        <div class="cs-bars">${STAT_KEYS.map(k => `<div class="bar"><span>${STAT_LABELS[k]}</span><i><b style="width:${c.stats[k]}%"></b></i><em>${c.stats[k]}</em></div>`).join('')}</div>
        ${radarSVG(id)}
      </div>
      <small class="cs-derived">移速 ${mv.walkSpeed}–${mv.runSpeed} m/s · 承受傷害 ${Math.round(g.damageTakenMultiplier * 100)}% · 控制強度 ${Math.round(g.controlPower * 100)}%</small>`;
    this.$('.cs-confirm').textContent = id === this.current ? `以 ${c.name} 出戰` : `確認選擇 ${c.name}`;
  }

  async _renderThumbs() {
    const imgs = this.el.querySelectorAll('.cs-card img');
    if (!this.stage) return;
    const stage = this.stage;
    // 縮圖用另一個看不見的舞台來拍，主舞台不會閃過其他角色（殘影）
    let ts = null;
    try {
      for (const [i, c] of ROSTER.entries()) {
        if (this.stage !== stage) return;   // 中途關掉了
        if (!thumbs.has(c.id)) {
          try {
            ts ||= new PreviewStage(document.createElement('canvas'));
            for (let t = 0; t < 2 && !thumbs.has(c.id); t++) { const url = await ts.snapshot(c.id, 160, 180); if (url) thumbs.set(c.id, url); }
          } catch (err) { console.warn('[select] thumbnail failed', c.id, err); }
        }
        if (thumbs.has(c.id)) imgs[i].src = thumbs.get(c.id);
      }
    } finally { ts?.dispose(); }
    if (this.stage === stage && stage.heroId !== this.selected) stage.show(this.selected);
  }

  _fit() {
    if (!this.stage) return;
    const r = this.canvas.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) this.stage.frame(r.width, r.height);
  }

  dispose() { this.close(); window.removeEventListener('keydown', this._key, true); this.el.remove(); }
}
