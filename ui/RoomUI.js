// 多人流程的畫面：主選單、各階段面板（大廳 / 場景照片 / 等待選角 / 道具照片 / 倒數 / 結算）與對戰 HUD。
// 只負責顯示和收集操作，邏輯在 game/GameSession.js。
import { CHARACTERS } from '../characters/config/characterConfig.js';
import { PHASE_LABELS } from '../net/protocol.js';
import { drawSketch } from '../game/sketch.js';
import { ELEMENT_INFO, colorToElement } from '../game/propTypes.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = ms => { const s = Math.max(0, Math.ceil((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const heroTag = id => { const c = CHARACTERS[id]; return c ? `<span class="hero-tag" style="--c:${c.color}">${esc(c.name)}</span>` : '<span class="hero-tag muted">未選</span>'; };
const KEY_ICON = [[/水壺|水瓶|瓶|bottle/i, '🍼'], [/杯|cup|mug/i, '☕'], [/植|花|草|plant/i, '🪴'], [/石|rock/i, '🪨'], [/書|book/i, '📕'], [/鍵盤|keyboard/i, '⌨️'], [/手機|phone/i, '📱'], [/包|bag/i, '🎒'], [/鞋|shoe/i, '👟'], [/椅|chair/i, '🪑']];
const itemIcon = it => { const t = `${it.name || ''}`; for (const [re, ic] of KEY_ICON) if (re.test(t)) return ic; return '📦'; };
const SCENE_LABEL = { night_market: '霓虹夜市', city: '霓虹都市', park: '幻光公園' };

export class RoomUI {
  /** embedded：嵌在 index.html（B 的大廳之後）時給 { code }，大廳階段只顯示「連線中、自動開始」，不顯示 Bot 與分頁提示 */
  constructor({ stage, onZone = () => {}, embedded = null }) {
    this.onZone = onZone; this.embedded = embedded;
    this.el = document.createElement('div'); this.el.className = 'room-overlay'; this.el.hidden = true;
    document.body.appendChild(this.el);
    this.hud = new MatchHUD(stage);
    this._clock = setInterval(() => { const d = this.el.querySelector('[data-deadline]'); if (d) d.textContent = fmt(+d.dataset.deadline - Date.now()); }, 250);
  }
  setZone(types) { this.onZone(types.map(t => SCENE_LABEL[t] || t).join(' × ')); }
  hideOverlay() { this.el.hidden = true; }
  dispose() { clearInterval(this._clock); this.el.remove(); this.hud.el.remove(); }
  toast(msg) { this.hud.toast(msg, true); }
  _show(html, wide = false) { this.el.hidden = false; this.el.innerHTML = `<div class="ro-panel ${wide ? 'wide' : ''}">${html}</div>`; return this.el; }

  /* ------------------------------------------------------------ main menu */
  showMenu({ onHost, onJoin, onSolo, onSandbox }) {
    const name = localStorage.getItem('ga-name') || `玩家${Math.floor(Math.random() * 90 + 10)}`;
    const el = this._show(`
      <small>GLITCH ARENA · 多人對戰（本機測試版）</small><h2>開始遊戲</h2>
      <label class="ro-field">你的名字<input id="roName" maxlength="12" value="${esc(name)}"></label>
      <div class="ro-actions col">
        <button class="primary" data-a="host">建立房間</button>
        <div class="ro-join"><input id="roCode" inputmode="numeric" maxlength="4" placeholder="房號"><button data-a="join">加入房間</button></div>
        <button data-a="solo">單人測試（自動加 2 個 Bot）</button>
        <button class="ghost" data-a="sandbox">自由練習（不連線）</button>
      </div>
      <small class="ro-hint">多人測試：同一台電腦另開分頁 → 輸入房號加入（房主分頁要保持開啟）。<br>目前連的是「假伺服器」，等 C 的後端完成後換掉即可。</small>
      <p class="ro-error" hidden></p>`);
    const err = el.querySelector('.ro-error');
    const run = async fn => {
      const n = el.querySelector('#roName').value.trim() || '玩家'; localStorage.setItem('ga-name', n);
      err.hidden = true; el.querySelectorAll('button').forEach(b => b.disabled = true);
      try { await fn(n); } catch (e) { err.textContent = e.message; err.hidden = false; el.querySelectorAll('button').forEach(b => b.disabled = false); }
    };
    el.onclick = e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'host') run(n => onHost(n));
      if (a === 'join') run(n => onJoin(el.querySelector('#roCode').value, n));
      if (a === 'solo') run(n => onSolo(n));
      if (a === 'sandbox') { this.hideOverlay(); onSandbox(); }
    };
    el.querySelector('#roCode').onkeydown = e => { if (e.key === 'Enter') run(n => onJoin(e.target.value, n)); };
  }

  /* ------------------------------------------------------------ phases */
  renderPhase(s) {
    const r = s.room; if (!r) return;
    if (r.phase === 'match') return this.hideOverlay();
    if (r.phase === 'heroSelect' && !s.picked) return this.hideOverlay(); // CharacterSelect is open
    const me = s.mePlayer, players = r.players;
    const head = `<div class="ro-head"><div><small>房號 <b class="code">${esc(this.embedded?.code ?? r.roomId)}</b> · ${players.length} 人</small><h2>${PHASE_LABELS[r.phase]}</h2></div>${r.deadline && r.phase !== 'countdown' ? `<span class="ro-timer" data-deadline="${r.deadline}">${fmt(r.deadline - Date.now())}</span>` : ''}</div>`;
    const list = (fn) => `<ul class="ro-players">${players.map(p => `<li class="${p.id === s.me ? 'me' : ''}"><span>${esc(p.name)}${p.bot ? ' <em>BOT</em>' : ''}${p.id === r.hostId ? ' <em class="host">房主</em>' : ''}</span>${fn(p)}</li>`).join('')}</ul>`;
    let body = '';
    switch (r.phase) {
      case 'lobby':
        if (this.embedded) {
          body = list(() => '<b class="ok">已連線</b>') + '<p class="ro-wait">等待所有玩家連線，會自動開始…</p>'
            + (s.isHost ? `<div class="ro-actions"><button class="primary" data-a="start" ${players.length < 2 ? 'disabled' : ''}>直接開始（${players.length} 人）</button></div>` : '');
          break;
        }
        body = list(() => '') + (s.isHost
          ? `<div class="ro-actions"><button data-a="addBot" ${players.length >= 6 ? 'disabled' : ''}>＋ Bot</button><button data-a="removeBot" ${players.some(p => p.bot) ? '' : 'disabled'}>－ Bot</button><button class="primary" data-a="start" ${players.length < 2 ? 'disabled' : ''}>開始遊戲（${players.length}/2–6）</button></div>`
          : '<p class="ro-wait">等待房主開始…</p>') + `<small class="ro-hint">其他玩家：開新分頁 → 加入房間 → 輸入房號 <b>${esc(r.roomId)}</b></small>`;
        break;
      case 'scenePhoto':
        body = (me?.sceneDone
          ? '<p class="ro-wait">已上傳 ✓ 等待其他玩家…</p>'
          : `<p>上傳一張照片，畫面中至少要有<b>兩種以上的元素</b>（物件 / 顏色）。所有人的照片會融合成對戰場景。</p>
             <div class="ro-actions"><label class="upload primary">📷 拍照 / 選擇圖片<input type="file" accept="image/*" data-a="scene"></label></div>
             <div class="ro-preview"></div>
             <small class="ro-hint">測試用：<button class="mini" data-tpl="night_market">夜市</button><button class="mini" data-tpl="city">都市</button><button class="mini" data-tpl="park">公園</button>（直接使用預設模板）</small>`)
          + list(p => p.sceneDone ? '<b class="ok">已上傳</b>' : '<span class="muted">等待中</span>');
        break;
      case 'heroSelect':
        body = '<p class="ro-wait">已選好角色 ✓ 等待其他玩家…</p>' + list(p => heroTag(p.heroId));
        break;
      case 'itemPhoto': if (!s.isHost) {   // 只有房主拍道具，其他人等
        body = `<p class="ro-wait">房主正在拍道具（最多 ${s.rules.maxItems} 個），拍好就開始對戰…</p>` + list(p => `${heroTag(p.heroId)} <span class="muted">${p.id === r.hostId ? p.items.length + ' 道具' : ''}</span>`);
        break;
      } else {
        const items = me?.items || [], max = s.rules.maxItems;
        body = `<p>拍攝最多 <b>${max}</b> 個物品（AI 會認出是什麼）。AI 會看<b>照片的主色</b>決定屬性（黃金／綠木／藍水／紅火／棕土／紫雷／白光／黑暗）。對戰開始後，拍的東西會<b>隨機掉在地圖上</b>，撿起來可以<b>使用屬性效果</b>、揮擊或丟出去。</p>
          <div class="ro-items">${[...Array(max)].map((_, i) => items[i]
            ? `<div class="item-card">${items[i].photo?.img ? `<img class="ic-art" src="${items[i].photo.img}" alt="">` : items[i].photo?.parts?.length ? `<canvas class="ic-art" width="120" height="120" data-art="${i}"></canvas>` : `<span class="ic">${itemIcon(items[i])}</span>`}<b>${esc(items[i].name)}</b>${(() => { const el = colorToElement(items[i].photo?.color), inf = ELEMENT_INFO[el]; return inf ? `<small style="color:${inf.color}">${el}屬性 · ${esc(inf.name)}</small><small>${esc(inf.text)}</small>` : ''; })()}${me.ready ? '' : `<button class="x" data-rm="${i}" title="移除">✕</button>`}</div>`
            : `<label class="item-card empty ${me?.ready ? 'disabled' : ''}">＋<small>拍道具 ${i + 1}</small>${me?.ready ? '' : '<input type="file" accept="image/*" data-a="item">'}</label>`).join('')}</div>
          <div class="ro-actions">${me?.ready ? '<button data-a="unready">取消準備</button>' : `<button class="mini" data-a="randomItem" ${items.length >= max ? 'disabled' : ''}>隨機道具（測試）</button><button class="primary" data-a="ready">準備好了</button>`}</div>`
          + list(p => `${heroTag(p.heroId)} <span class="muted">${p.items.length} 道具</span> ${p.ready ? '<b class="ok">準備</b>' : '<span class="muted">未準備</span>'}`);
        break;
      }
      case 'countdown':
        body = `<div class="ro-count" data-deadline="${r.deadline}">${fmt(r.deadline - Date.now())}</div><p class="ro-wait">即將開始！每個人會出生在不同角落</p>` + list(p => heroTag(p.heroId));
        break;
      case 'result': {
        const res = s.result;
        const reason = { lastStanding: '其他人都離開了', timeUp: '時間到，依擊倒數排名', allOut: '全員離開' }[res?.reason] || '';
        body = !res ? '<p class="ro-wait">結算中…</p>' : `
          <p class="ro-winner">🏆 ${esc(res.ranking[0]?.name)} 獲勝 <small>${reason}</small></p>
          <table class="ro-rank"><tr><th>#</th><th>玩家</th><th>角色</th><th>擊倒</th><th>死亡</th><th>傷害</th></tr>
          ${res.ranking.map(p => `<tr class="${p.id === s.me ? 'me' : ''}"><td>${p.rank}</td><td>${esc(p.name)}</td><td>${heroTag(p.heroId)}</td><td>${p.kills}</td><td>${p.deaths ?? 0}</td><td>${p.damageDealt}</td></tr>`).join('')}</table>`;
        body += `<div class="ro-actions">${s.isHost ? '<button class="primary" data-a="again">再來一局</button>' : '<span class="muted">等待房主開新局…</span>'}<button data-a="leave">離開</button></div>`;
        break;
      }
    }
    const el = this._show(head + body, r.phase === 'result' || r.phase === 'itemPhoto');
    el.firstElementChild.classList.toggle('fit', r.phase === 'itemPhoto');
    el.querySelectorAll('canvas[data-art]').forEach(c => { try { drawSketch(c.getContext('2d'), (me?.items || [])[+c.dataset.art]?.photo?.parts, 120); } catch {} });
    el.onclick = e => {
      const a = e.target.closest('[data-a]')?.dataset.a, tpl = e.target.closest('[data-tpl]')?.dataset.tpl, rm = e.target.closest('[data-rm]')?.dataset.rm;
      if (tpl) s.useTemplateScene(tpl);
      if (rm != null) s.send('removeItem', { index: +rm });
      if (a === 'addBot' || a === 'removeBot' || a === 'start') s.send(a);
      if (a === 'ready') s.send('ready', { ready: true });
      if (a === 'unready') s.send('ready', { ready: false });
      if (a === 'randomItem') s.randomItem();
      if (a === 'again') { s.result = null; s.send('backToLobby'); }
      if (a === 'leave') s.leave();
    };
    // file inputs keep their own handler: a re-render while the picker dialog is open detaches them
    const onFile = async e => {
      const input = e.target, kind = input.dataset.a, f = input.files?.[0]; if (!f) return;
      const box = this.el.querySelector('.ro-preview');
      if (kind === 'scene') {
        if (box) box.innerHTML = '<small>分析中…</small>';
        const res = await s.submitScenePhoto(f);
        if (!res.ok && box) box.innerHTML = `<img src="${URL.createObjectURL(f)}" alt=""><p class="ro-error">${esc(res.reason)}</p>`;
      } else if (kind === 'item') {
        this.toast('辨識中…（AI 在畫你拍的東西，最多約 30 秒）');
        const res = await s.submitItemPhoto(f);
        if (!res.ok) this.toast(res.reason || '辨識不到，請重拍');
      }
      input.value = '';
    };
    el.querySelectorAll('input[type=file]').forEach(i => i.onchange = onFile);
  }
}

/* ---------------------------------------------------------------- in-match HUD */
class MatchHUD {
  constructor(stage) {
    this.el = document.createElement('div'); this.el.className = 'hud'; this.el.hidden = true;
    this.el.innerHTML = `
      <div class="hud-top"><span class="hud-timer">5:00</span><span class="hud-alive"></span></div>
      <div class="hud-feed"></div>
      <div class="hud-center" hidden></div>
      <div class="hud-toast" hidden></div>
      <div class="hud-spec" hidden></div>
      <div class="hud-items"></div>
      <div class="hud-flash"></div>`;
    stage.appendChild(this.el);
    this.$ = s => this.el.querySelector(s);
    this.keys = ['Q', 'R', 'F'];
  }
  show({ items = [], hp = 100 } = {}) { this.el.hidden = false; this.$('.hud-feed').innerHTML = ''; this.$('.hud-spec').hidden = true; this.setItems(items); this.setHp(hp); }
  hide() { this.el.hidden = true; }
  setTimer(ms) { const t = this.$('.hud-timer'); t.textContent = fmt(ms); t.classList.toggle('low', ms < 30000); }
  setAlive(n, total) { this.$('.hud-alive').textContent = `存活 ${n} / ${total}`; }
  setHp(hp) { const h = document.getElementById('hp'); if (h) h.textContent = `HP ${Math.round(hp)}`; }
  setItems(items) {
    this.$('.hud-items').innerHTML = this.keys.map((k, i) => { const it = items[i]; return `<div class="slot ${it ? '' : 'empty'}" title="${esc(it?.desc || '')}"><kbd>${k}</kbd>${it ? `<span>${esc(it.icon || '◆')}</span><small>${esc(it.name)}${it.usesLeft > 1 ? ` ×${it.usesLeft}` : ''}</small>` : '<small>—</small>'}</div>`; }).join('');
  }
  feed(text) {
    const f = this.$('.hud-feed'), d = document.createElement('div'); d.textContent = text; f.prepend(d);
    while (f.children.length > 5) f.lastChild.remove();
    setTimeout(() => d.remove(), 6000);
  }
  center(text, ms = 1500) { const c = this.$('.hud-center'); c.textContent = text; c.hidden = false; clearTimeout(this._ct); this._ct = setTimeout(() => c.hidden = true, ms); }
  toast(text, global = false) {
    const t = this.$('.hud-toast');
    if (global && this.el.hidden) { const g = document.createElement('div'); g.className = 'global-toast'; g.textContent = text; document.body.appendChild(g); setTimeout(() => g.remove(), 2600); return; }
    t.textContent = text; t.hidden = false; clearTimeout(this._tt); this._tt = setTimeout(() => t.hidden = true, 1800);
  }
  setSpectate(name) { const s = this.$('.hud-spec'); s.hidden = !name; s.textContent = name ? `觀戰中：${name}` : ''; }
  flash() { const f = this.$('.hud-flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }
  hitMarker(dmg) { const t = this.$('.hud-toast'); t.textContent = `命中 −${dmg}`; t.hidden = false; clearTimeout(this._tt); this._tt = setTimeout(() => t.hidden = true, 700); }
}
