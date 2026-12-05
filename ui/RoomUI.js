// 多人流程的畫面：主選單、各階段面板（大廳 / 場景照片 / 等待選角 / 道具照片 / 倒數 / 結算）與對戰 HUD。
// 只負責顯示和收集操作，邏輯在 game/GameSession.js。
import { CHARACTERS } from '../characters/config/characterConfig.js';
import { PHASE_LABELS } from '../net/protocol.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = ms => { const s = Math.max(0, Math.ceil((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const heroTag = id => { const c = CHARACTERS[id]; return c ? `<span class="hero-tag" style="--c:${c.color}">${esc(c.name)}</span>` : '<span class="hero-tag muted">未選</span>'; };
const SCENE_LABEL = { night_market: '霓虹夜市', city: '霓虹都市', park: '幻光公園' };
const TYPE_ZH = { tree: '樹', bush: '草叢', flowerbed: '花圃', hedge: '圍籬', planter: '盆栽', rock: '石頭', pond: '池塘', fountain: '噴水池', gazebo: '涼亭', bench: '長椅', stone_lantern: '石燈', lantern_string: '燈串', lantern: '燈籠', street_lamp: '路燈', traffic_light: '紅綠燈', utility_pole: '電線桿', bus_stop: '公車站', van: '車', scooter: '機車', traffic_cone: '三角錐', trash_bin: '垃圾桶', vending_machine: '販賣機', stall: '攤位', food_cart: '餐車', table_set: '桌椅', signboard: '招牌', a_frame: '立牌', goods_rack: '貨架', crate_stack: '箱子', power_box: '電箱', building: '建築' };
/** 場地道具設定：房主勾選哪些道具會散落在場上、同時幾個；其他人只看得到結果 */
function fieldPanel(s) {
  const f = s.room?.field; if (!f) return '';
  const all = s.itemTable.items, max = s.rules.fieldItems?.maxCount ?? 16;
  if (!s.isHost) {
    const names = all.filter(it => f.ids.includes(it.id)).map(it => `${it.icon}${it.name}`);
    return `<div class="ro-field-items"><b>場地道具</b> <small class="muted">${f.count && names.length ? `場上同時 ${f.count} 個：${esc(names.join('、'))}` : '房主關閉了場地道具'}</small></div>`;
  }
  return `<div class="ro-field-items"><b>場地道具（房主設定）</b> <small class="muted">勾選會隨機散落在場上的道具，走過去就能撿</small>
    <div class="fi-list">${all.map(it => `<label class="fi" style="--c:${esc(it.color)}"><input type="checkbox" data-fi="${esc(it.id)}" ${f.ids.includes(it.id) ? 'checked' : ''}>${esc(it.icon)} ${esc(it.name)}</label>`).join('')}</div>
    <label class="fi-count">場上同時 <select data-fcount>${[0, 2, 4, 6, 8, 10, 12, 16].filter(n => n <= max).map(n => `<option ${n === f.count ? 'selected' : ''}>${n}</option>`).join('')}</select> 個 <button class="mini" data-fall="1">全選</button><button class="mini" data-fall="0">全不選</button></label></div>`;
}
/** 場景照片的辨識結果：照片裡認出什麼 → 場上放了什麼 */
function sceneSummary(r) {
  if (!r?.ok) return '';
  const base = `<small class="ro-hint">場景風格：<b>${esc(SCENE_LABEL[r.templateType || r.spec?.sceneType] || '')}</b>${r.sceneType ? `（AI：${esc(r.sceneType)}）` : ''}${r.source === 'local' ? '（AI 沒回應，用照片顏色判斷）' : ''}</small>`;
  if (!r.placed?.length) return base + (r.colors?.length ? `<small class="ro-hint">照片裡有：${esc(r.colors.join('、'))}（沒有對應的 3D 物件，只套用顏色）</small>` : '');
  return base + `<ul class="ro-placed">${r.placed.map(p => `<li>${esc(p.name)} → ${esc(TYPE_ZH[p.type] || p.type)}${p.type === 'building' ? '' : ` ×${p.n}`}</li>`).join('')}</ul>`;
}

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
    const head = `<div class="ro-head"><div><small>房號 <b class="code">${esc(this.embedded?.code ?? r.roomId)}</b> · ${players.length} 人</small><h2>${PHASE_LABELS[r.phase]}</h2></div>${r.deadline ? `<span class="ro-timer" data-deadline="${r.deadline}">${fmt(r.deadline - Date.now())}</span>` : ''}</div>`;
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
          ? `<p class="ro-wait">已上傳 ✓ 等待其他玩家…</p>${sceneSummary(s.sceneResult)}`
          : `<p>上傳一張照片，畫面中至少要有<b>兩種以上的元素</b>（物件 / 顏色）。所有人的照片會融合成對戰場景。</p>
             <div class="ro-actions"><label class="upload primary">📷 拍照 / 選擇圖片<input type="file" accept="image/*" data-a="scene"></label></div>
             <div class="ro-preview"></div>
             <small class="ro-hint">照片會交給 AI 辨識（最多約 25 秒），連不上時改用照片顏色判斷。</small>
             <small class="ro-hint">測試用：<button class="mini" data-tpl="night_market">夜市</button><button class="mini" data-tpl="city">都市</button><button class="mini" data-tpl="park">公園</button>（直接使用預設模板）</small>`)
          + list(p => p.sceneDone ? '<b class="ok">已上傳</b>' : '<span class="muted">等待中</span>');
        break;
      case 'heroSelect':
        body = '<p class="ro-wait">已選好角色 ✓ 等待其他玩家…</p>' + list(p => heroTag(p.heroId));
        break;
      case 'itemPhoto': {
        const items = me?.items || [], max = me?.maxItems ?? s.rules.maxItems, passives = me?.passives || [];
        const seen = it => it.source?.objectLabel ? `${it.source.objectLabel} → ${it.elementZh || ''}` : (it.source?.colors?.length ? it.source.colors.join('、') : '');
        body = `<p>拍攝最多 <b>${max}</b> 個道具（可以連拍，會自動排隊辨識）。AI 會依照物品的<b>主色</b>判斷元素（金黃・木綠・水藍・火紅・土棕・雷紫・光白・暗黑），換成對應道具。對戰中也能隨時按 📷 補拍。</p>
          ${passives.length ? `<p class="ro-wait">${passives.map(it => `${esc(it.icon)} ${esc(it.name)}`).join('、')}：道具欄 +${passives.length}</p>` : ''}
          <div class="ro-items">${[...Array(max)].map((_, i) => i >= items.length && s.pendingItems[i - items.length]
            ? `<div class="item-card pending"><img src="${s.pendingItems[i - items.length].url}" alt=""><small>${esc(s.pendingItems[i - items.length].text)}</small></div>`
            : items[i]
            ? `<div class="item-card" style="--c:${esc(items[i].color || '#2fe0c4')}"><span class="ic">${esc(items[i].icon || '◆')}</span><b>${esc(items[i].name)}</b><small>${esc(items[i].desc || '')}</small>${seen(items[i]) ? `<small class="muted">辨識：${esc(seen(items[i]))}</small>` : ''}${me.ready ? '' : `<button class="x" data-rm="${i}" title="移除">✕</button>`}</div>`
            : `<label class="item-card empty ${me?.ready ? 'disabled' : ''}">＋<small>拍道具 ${i + 1}</small>${me?.ready ? '' : '<input type="file" accept="image/*" data-a="item">'}</label>`).join('')}</div>
          ${fieldPanel(s)}
          <div class="ro-actions">${me?.ready ? '<button data-a="unready">取消準備</button>' : `<button class="mini" data-a="randomItem" ${items.length >= max ? 'disabled' : ''}>隨機道具（測試）</button><button class="primary" data-a="ready">準備好了</button>`}</div>`
          + list(p => `${heroTag(p.heroId)} <span class="muted">${p.items.length}/${p.maxItems ?? max} 道具</span> ${p.ready ? '<b class="ok">準備</b>' : '<span class="muted">未準備</span>'}`);
        break;
      }
      case 'countdown':
        body = `<div class="ro-count" data-deadline="${r.deadline}">${fmt(r.deadline - Date.now())}</div><p class="ro-wait">即將開始！每個人會出生在不同角落</p>` + list(p => heroTag(p.heroId));
        break;
      case 'result': {
        const res = s.result;
        const reason = { lastStanding: '其他玩家都離開了', timeUp: '時間到 · 依擊倒數排名（同分比倒下次數、傷害）', allOut: '所有玩家都離開了' }[res?.reason] || '';
        body = !res ? '<p class="ro-wait">結算中…</p>' : `
          <p class="ro-winner">🏆 ${esc(res.ranking[0]?.name)} 獲勝 <small>${reason}</small></p>
          <table class="ro-rank"><tr><th>#</th><th>玩家</th><th>角色</th><th>擊倒</th><th>倒下</th><th>傷害</th></tr>
          ${res.ranking.map(p => `<tr class="${p.id === s.me ? 'me' : ''}"><td>${p.rank}</td><td>${esc(p.name)}${p.alive ? '' : ' <span class="muted">（離開）</span>'}</td><td>${heroTag(p.heroId)}</td><td>${p.kills}</td><td>${p.deaths ?? 0}</td><td>${p.damageDealt}</td></tr>`).join('')}</table>`;
        body += this.embedded
          ? '<p class="ro-wait">正在進入結算畫面…</p>' // index.html：結算畫面和「回到主畫面」由 js/game-app.js 負責
          : `<div class="ro-actions">${s.isHost ? '<button class="primary" data-a="again">再來一局</button>' : '<span class="muted">等待房主開新局…</span>'}<button data-a="leave">離開</button></div>`;
        break;
      }
    }
    const el = this._show(head + body, r.phase === 'result' || r.phase === 'itemPhoto');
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
      const f = e.target.files?.[0]; if (!f) return;
      const box = this.el.querySelector('.ro-preview');
      if (e.target.dataset.a === 'scene') {
        if (box) box.innerHTML = '<small>分析中…</small>';
        const res = await s.submitScenePhoto(f);
        if (res.ok) this.toast(res.placed?.length ? `照片放進場景：${res.placed.map(p => `${p.name}${p.type === 'building' ? '' : '×' + p.n}`).join('、')}` : `場景風格：${SCENE_LABEL[res.templateType || res.spec?.sceneType] || ''}`);
        if (!res.ok && box) box.innerHTML = `<img src="${URL.createObjectURL(f)}" alt=""><p class="ro-error">${esc(res.reason)}</p>`;
      } else if (e.target.dataset.a === 'item') {
        e.target.value = '';
        const res = await s.submitItemPhoto(f);
        if (!res.ok) this.toast(res.reason || '辨識不到顏色，請重拍');
        return;
      }
      e.target.value = '';
    };
    el.querySelectorAll('input[type=file]').forEach(i => i.onchange = onFile);
    const sendField = (ids, count) => s.send('fieldItems', { ids, count });
    el.querySelectorAll('[data-fi]').forEach(c => c.onchange = () => sendField([...el.querySelectorAll('[data-fi]:checked')].map(x => x.dataset.fi), r.field.count || 6));
    const fc = el.querySelector('[data-fcount]'); if (fc) fc.onchange = () => sendField(r.field.ids, +fc.value);
    el.querySelectorAll('[data-fall]').forEach(b => b.onclick = () => sendField(b.dataset.fall === '1' ? s.itemTable.items.map(it => it.id) : [], r.field.count || 6));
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
      <div class="hud-bar"><div class="hud-items"></div><label class="hud-cam" title="拍照新增道具">📷<span>拍道具</span><input type="file" accept="image/*" capture="environment"></label></div>
      <div class="hud-pending" hidden></div>
      <div class="hud-flash"></div>`;
    stage.appendChild(this.el);
    this.$ = s => this.el.querySelector(s);
    this.keys = ['Q', 'R', 'F', 'G', 'V']; // 基本 3 格，光明寶盒最多再加 2 格
    this.onPhoto = null;
    const cam = this.$('.hud-cam input');
    cam.onchange = () => { const f = cam.files?.[0]; cam.value = ''; if (f) this.onPhoto?.(f); };
  }
  /** 對戰中拍的照片還在辨識：顯示縮圖和狀態 */
  setPending(list) {
    const el = this.$('.hud-pending'); el.hidden = !list.length;
    el.innerHTML = list.map(j => `<div><img src="${j.url}" alt=""><small>${esc(j.text)}</small></div>`).join('');
  }
  show({ items = [], hp = 100 } = {}) { this.el.hidden = false; this.setPending([]); this.$('.hud-feed').innerHTML = ''; this.$('.hud-spec').hidden = true; this.setItems(items); this.setHp(hp); }
  hide() { this.el.hidden = true; }
  setTimer(ms) { const t = this.$('.hud-timer'); t.textContent = fmt(ms); t.classList.toggle('low', ms < 30000); }
  setAlive(n, total) { this.$('.hud-alive').textContent = `存活 ${n} / ${total}`; }
  setScore(kills, deaths) { this.$('.hud-alive').textContent = `擊倒 ${kills} · 倒下 ${deaths}`; }
  setHp(hp) { const h = document.getElementById('hp'); if (h) h.textContent = `HP ${Math.round(hp)}`; }
  setItems(items) {
    const n = Math.max(3, Math.min(this.keys.length, items.length));
    this.$('.hud-items').innerHTML = this.keys.slice(0, n).map((k, i) => { const it = items[i]; return `<div class="slot ${it ? '' : 'empty'}" title="${esc(it?.desc || '')}"><kbd>${k}</kbd>${it ? `<span>${esc(it.icon || '◆')}</span><small>${esc(it.name)}${it.usesLeft > 1 ? ` ×${it.usesLeft}` : ''}</small>` : '<small>—</small>'}</div>`; }).join('');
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
