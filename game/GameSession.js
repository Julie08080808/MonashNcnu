// 一場多人遊戲的流程控制：大廳 → 場景照片 → 選角 → 道具照片 → 倒數 → 對戰 → 結算。
// 把 NetClient（網路）、MazeEngine（畫面）、RoomUI（介面）、CharacterSelect（選角）串在一起。
// 換成 C 的正式後端時，只要把 LocalClient 換成 WebSocketClient，這個檔案不用改。
import { generateWorld, DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { CHARACTERS, getCharacterConfig } from '../characters/config/characterConfig.js';
import { CharacterSelect } from '../ui/CharacterSelect.js';
import { LocalClient, newRoomCode } from '../net/NetClient.js';
import { LocalServer } from '../net/LocalServer.js';
import { spawnSlots } from './rules.js';
import { analyzeScenePhoto, analyzeItemPhoto } from './recognition.js';

const ELEMENTS = ['metal', 'wood', 'water', 'fire', 'earth'];

export class GameSession {
  /**
   * @param preferredHero 選角階段預設選中的角色（沒給就用上次選的）
   * @param onMatchEnd    對戰結束時呼叫（拿到 ranking），index.html 用來通知資料庫
   * @param onLeave       按「離開」時呼叫；沒給就重新整理頁面（demo.html 的行為）
   * @param netFactory  (code) => NetClient。給了就連雲端伺服器（不在房主分頁開 LocalServer）；沒給就用 LocalServer + LocalClient
   */
  constructor({ engine, ui, rules, items, onStatus = () => {}, preferredHero = null, onMatchEnd = null, onLeave = null, netFactory = null }) {
    this.netFactory = netFactory;
    this.engine = engine; this.ui = ui; this.rules = rules; this.itemTable = items; this.onStatus = onStatus;
    this.preferredHero = preferredHero; this.onMatchEndCb = onMatchEnd; this.onLeave = onLeave;
    this.active = false; this.room = null; this.phase = null; this.me = null; this.names = new Map(); this.pendingItems = [];
    ui.hud.onPhoto = file => this.matchPhoto(file);
    this.picker = new CharacterSelect({
      current: this._heroDefault(),
      onConfirm: id => { this.net?.send('pickHero', { heroId: id }); this.picked = true; this._render(); },
    });
  }
  /** 對戰中按 📷 拍照：背景辨識，遊戲不中斷 */
  async matchPhoto(file) {
    if (this.phase !== 'match') return;
    if (!this.alive) return this.ui.hud.toast('倒下時不能拍道具');
    const r = await this.submitItemPhoto(file);
    if (!r.ok) this.ui.hud.toast(r.reason || '辨識失敗，請重拍');
  }
  _heroDefault() { return CHARACTERS[this.preferredHero] ? this.preferredHero : (localStorage.getItem('ga-hero') || 'aero'); }

  /* ------------------------------------------------------------ joining */
  async host(name, { bots = 0, code = newRoomCode() } = {}) {
    if (!this.netFactory) this.server = new LocalServer(code, { rules: this.rules, items: this.itemTable });
    await this._connect(code, name);
    for (let i = 0; i < bots; i++) this.net.send('addBot');
    return code;
  }
  /** retryMs > 0：房主可能還沒開好伺服器，持續重試到這個時間為止 */
  async join(code, name, { retryMs = 0 } = {}) {
    const until = Date.now() + retryMs;
    for (;;) {
      try { return await this._connect(String(code).trim(), name); }
      catch (err) { if (this.disposed || Date.now() > until || /已經開始|已滿/.test(err.message)) throw err; await new Promise(r => setTimeout(r, 800)); }
    }
  }
  async _connect(code, name) {
    const net = this.net = this.netFactory ? this.netFactory(code) : new LocalClient(code);
    const on = (t, fn) => net.on(t, fn.bind(this));
    on('room', this._onRoom); on('scene', this._onScene); on('matchStart', this._onMatchStart);
    on('state', this._onState); on('fx', this._onFx); on('hit', this._onHit); on('status', this._onStatus);
    on('eliminated', this._onEliminated); on('respawn', this._onRespawn); on('sealed', this._onSealed); on('itemUsed', this._onItemUsed);
    on('pickup', this._onPickup); on('pickupSpawn', this._onPickupSpawn);
    on('matchEnd', this._onMatchEnd); on('reject', d => this.ui.toast(d.reason));
    on('reconnecting', () => this.ui.toast('連線中斷，重新連線中…'));
    on('disconnected', () => this.ui.toast('和遊戲伺服器斷線了，請重新整理頁面'));
    try { const w = await net.join(name); this.me = w.id; }
    catch (err) { net.close(); this.net = null; this.server?.close(); this.server = null; throw err; }
    this.active = true; this.name = name;
    this.engine.inputs.setEnabled(false);
    this.engine.authority = 'server'; this.engine.demoCombat = false;
    this._clearPlayers();
  }
  leave() { if (this.onLeave) return this.onLeave(); this.dispose(); location.reload(); }
  dispose() {
    this.disposed = true; this.active = false;
    clearInterval(this._sendTimer); clearInterval(this._respawnTimer);
    this.net?.close(); this.server?.close(); this.net = this.server = null;
    this.picker.dispose();
  }

  /* ------------------------------------------------------------ actions from the UI */
  send(t, d) { this.net?.send(t, d); }
  async submitScenePhoto(file) {
    const r = await analyzeScenePhoto(file);
    if (r.ok) { this.sceneResult = r; this.send('scenePhoto', { spec: r.spec, colors: r.colors }); }
    return r;
  }
  useTemplateScene(name) { this.send('scenePhoto', { spec: structuredClone(DEFAULT_TEMPLATES[name] || DEFAULT_TEMPLATES.night_market), colors: [] }); }
  /** 拍道具：可以連拍，照片排隊辨識（冷卻中會自動倒數）。選角後的道具階段和對戰中都能用。 */
  async submitItemPhoto(file) {
    const me = this.mePlayer, cap = me?.maxItems ?? this.rules.maxItems;
    const have = (this.phase === 'match' ? this.myItems?.length : me?.items.length) || 0;
    if (have + this.pendingItems.length >= cap) return { ok: false, reason: `道具欄已滿（${cap} 格），先用掉或移除一個` };
    const job = { url: URL.createObjectURL(file), text: '辨識中…' };
    this.pendingItems.push(job); this._pendingChanged();
    try {
      const r = await analyzeItemPhoto(file, { onWait: sec => { job.text = sec ? `排隊中，${sec} 秒後辨識` : '辨識中…'; this._pendingChanged(); } });
      if (r.ok && this.active) {
        this.send('itemPhoto', { element: r.element, objectLabel: r.objectLabel, weaponName: r.weaponName, colors: r.colors });
        const it = this.itemTable.items.find(x => x.element === r.element);
        this.ui.toast(`${r.objectLabel || '物品'} → ${it ? `${it.icon} ${it.name}` : '道具'}`);
      }
      return r;
    } finally {
      this.pendingItems.splice(this.pendingItems.indexOf(job), 1); URL.revokeObjectURL(job.url); this._pendingChanged();
    }
  }
  _pendingChanged() { if (this.phase === 'match') this.ui.hud.setPending(this.pendingItems); else this._render(); }
  randomItem() {
    const it = this.itemTable.items[Math.floor(Math.random() * this.itemTable.items.length)];
    this.send('itemPhoto', { element: it.element, objectLabel: '測試道具', colors: [it.color] });
  }
  useItem(i) { if (this.phase === 'match' && this.alive) this.send('useItem', { index: i }); }
  get isHost() { return this.room?.hostId === this.me; }
  get mePlayer() { return this.room?.players.find(p => p.id === this.me); }

  /* ------------------------------------------------------------ engine events (local actions → server) */
  onEngineEvent(e) {
    if (!this.active || this.phase !== 'match' || !this.alive) return;
    if (e.type === 'netHits') this.send('hits', { hits: e.hits.map(h => ({ id: h.id, raw: h.raw, element: h.element })) });
    else if (e.type === 'netEffect') this.send('effect', e);
    else if (e.type === 'attack') this.send('attack', { kind: e.element ? 'element' : 'attack', element: e.element, dir: e.direction });
    else if (e.type === 'skill' && e.ready === true) this.send('attack', { kind: 'skill', dir: this.engine.facing.toArray() });
  }

  /* ------------------------------------------------------------ server messages */
  _onRoom(room) {
    const prev = this.phase;
    this.room = room; this.phase = room.phase;
    for (const p of room.players) this.names.set(p.id, p.name);
    if (prev !== room.phase) this._enterPhase(room.phase, prev);
    this._render();
  }
  _enterPhase(phase) {
    if (phase === 'lobby') { this.picked = false; this.ui.hud.hide(); this._clearPlayers(); }
    if (phase === 'heroSelect') { this.picked = false; this.picker.current = this._heroDefault(); this.picker.open({ closable: false }); }
    else if (this.picker.isOpen) this.picker.close();
    if (phase === 'itemPhoto') this.engine.inputs.setEnabled(false);
  }
  _render() { this.ui.renderPhase(this); }

  _onScene({ specs, seed }) {
    const world = this.world = generateWorld(specs, seed);
    this.engine.loadMap(world);
    this.slots = spawnSlots(world, (x, z, r) => this.engine.valid(x, z, r));
    this.server?.attachWorld({ world, valid: (x, z, r) => this.engine.valid(x, z, r), ground: (x, z) => this.engine.collision.heightAt(x, z), slots: this.slots });
    this.ui.setZone(world.regions.map(r => r.type));
  }

  _clearPlayers() { for (const id of [...this.engine.players.keys()]) this.engine.removePlayer(id); this.engine.localId = null; }

  _onMatchStart(m) {
    const E = this.engine;
    this._clearPlayers();
    E.statuses = []; E.spectate(null); E.lastAttack = E.lastSkill = -Infinity;
    this.alive = true; this.total = m.players.length; this.aliveIds = new Set(m.players.map(p => p.id));
    this.respawnCfg = m.respawn; this.score = new Map(m.players.map(p => [p.id, { kills: 0, deaths: 0 }]));
    for (const p of m.players) {
      const pos = this.slots?.[p.slot] || this.world.spawnPoints[0];
      if (p.id === this.me) { E.heroId = p.heroId; E.addPlayer({ id: p.id, position: pos, local: true, name: p.name }); }
      else E.addPlayer({ id: p.id, position: pos, hero: p.heroId, remote: true, name: p.name });
    }
    const spots = this.world.enemySpots?.length ? this.world.enemySpots : this.world.spawnPoints;
    for (const c of m.capsules) {
      const cp = E.addPlayer({ id: c.id, position: spots[c.spot % spots.length], local: false, hero: null, element: ELEMENTS[c.spot % 5], kind: 'capsule' });
      cp.maxHp = c.maxHp; E.setHP(cp, c.hp);
    }
    E.clearPickups();
    for (const k of m.pickups || []) E.addPickup(k);
    const me = m.players.find(p => p.id === this.me);
    this.myItems = me?.items || [];
    this.endAt = performance.now() + m.durationMs;
    E.inputs.setEnabled(true);
    this.ui.hideOverlay();
    this.ui.hud.show({ items: this.myItems, hp: 100, heroId: me?.heroId });
    this._showScore();
    this.ui.hud.center('開始！', 1200);
    if (m.invulnerableMs) this.ui.hud.toast(`出生保護 ${Math.round(m.invulnerableMs / 1000)} 秒`);
    this.onStatus({ type: 'hero', config: getCharacterConfig(me?.heroId || 'aero') });
    clearInterval(this._sendTimer);
    let lastInput = '', lastSent = 0;
    this._sendTimer = setInterval(() => {
      if (this.phase !== 'match' || !this.alive) return;
      const s = E.localState(); if (!s) return;
      const key = JSON.stringify(s), t = performance.now();
      if (key === lastInput && t - lastSent < 1000) return; // 站著不動就不用一直送（省流量，也避免超過 Supabase 的訊息上限）
      lastInput = key; lastSent = t; this.send('input', s);
    }, 1000 / (this.rules.netTickHz || 15));
  }

  _onState(s) {
    const E = this.engine;
    this.ui.hud.setTimer(s.remainingMs);
    for (const p of s.players) {
      const pl = E.players.get(p.id); if (!pl) continue;
      if (p.id !== this.me) E.setRemoteState(p.id, p);
      if (pl.hp !== p.hp) E.setHP(pl, p.hp);
    }
    for (const c of s.capsules) { const pl = E.players.get(c.id); if (pl && pl.hp !== c.hp) E.setHP(pl, c.hp); }
  }
  _onFx(d) {
    if (d.id === this.me) return;
    const E = this.engine;
    if (d.kind === 'skill') E.skill({ actor: d.id, visualOnly: true, dir: d.dir });
    else E.attack({ actor: d.id, visualOnly: true, dir: d.dir, element: d.kind === 'element' ? d.element : undefined });
  }
  _onHit(d) {
    if (d.kind === 'lightning') this.ui.hud.feed(`⚡ ${this.names.get(d.from) || '?'} 雷擊 ${this.names.get(d.to) || '?'} −${d.damage}`);
    const pl = this.engine.players.get(d.to); if (pl) this.engine.setHP(pl, d.hp);
    if (d.to === this.me) { this.ui.hud.setHp(d.hp); if (d.damage > 0) this.ui.hud.flash(); else if (d.damage < 0) this.ui.hud.toast(`回復 ${-d.damage} HP`); }
    if (d.from === this.me && d.to !== this.me && d.damage > 0) this.ui.hud.hitMarker(d.damage);
  }
  _onStatus(d) {
    this.engine.applyStatus(d);
    this.ui.hud.toast(d.kind === 'slow' ? `被減速 ${(d.ms / 1000).toFixed(1)} 秒` : `加速 ${(d.ms / 1000).toFixed(0)} 秒`);
  }
  _showScore() {
    if (!this.respawnCfg) return this.ui.hud.setAlive(this.aliveIds.size, this.total);
    const me = this.score?.get(this.me) || { kills: 0, deaths: 0 };
    this.ui.hud.setScore(me.kills, me.deaths);
  }
  _onEliminated(d) {
    const who = this.names.get(d.id) || d.id, by = d.by ? (this.names.get(d.by) || d.by) : null;
    if (d.respawnInMs) { // 倒下，之後會復活
      const sc = id => { if (!this.score.has(id)) this.score.set(id, { kills: 0, deaths: 0 }); return this.score.get(id); };
      sc(d.id).deaths = d.deaths ?? sc(d.id).deaths + 1;
      if (d.by && d.by !== d.id) sc(d.by).kills = d.kills ?? sc(d.by).kills + 1;
      this._showScore();
      this.ui.hud.feed(by ? `${by} 擊倒了 ${who}` : `${who} 倒下了`);
      if (d.id === this.me) {
        this.alive = false; this.engine.inputs.setEnabled(false);
        const until = performance.now() + d.respawnInMs;
        clearInterval(this._respawnTimer);
        const tick = () => { const s = Math.max(0, Math.ceil((until - performance.now()) / 1000)); this.ui.hud.center(`被擊倒了！
${s} 秒後復活`, 1200); if (s <= 0) clearInterval(this._respawnTimer); };
        tick(); this._respawnTimer = setInterval(tick, 500);
        if (d.by && this.engine.players.has(d.by)) { this.engine.spectate(d.by); this.ui.hud.setSpectate(by); }
      }
      return;
    }
    // 離開 / 斷線：永久退出這場
    this.aliveIds.delete(d.id);
    this._showScore();
    this.ui.hud.feed(d.reason === 'disconnected' ? `${who} 斷線了` : d.reason === 'left' ? `${who} 離開了` : by ? `${by} 擊倒了 ${who}` : `${who} 被淘汰`);
    if (d.id === this.me) {
      this.alive = false; this.engine.inputs.setEnabled(false);
      this.ui.hud.center(`你被淘汰了 · 存活 ${fmt(d.at)}
觀戰中…`, 3500);
    }
    if (!this.alive && (d.id === this.me || d.id === this.engine.spectateId)) {
      const next = [...this.aliveIds].find(id => id !== this.me); this.engine.spectate(next || null);
      if (next) this.ui.hud.setSpectate(this.names.get(next));
    }
  }
  _onRespawn(d) {
    const E = this.engine, pos = this.slots?.[d.slot];
    if (pos) E.teleport(d.id, pos);
    const pl = E.players.get(d.id); if (pl) E.setHP(pl, d.hp);
    if (d.id !== this.me) return;
    clearInterval(this._respawnTimer);
    this.alive = true; E.inputs.setEnabled(true); E.spectate(null); E.statuses = [];
    this.ui.hud.setSpectate(null); this.ui.hud.setHp(d.hp);
    this.ui.hud.center('復活！', 1000);
    if (d.invulnerableMs) this.ui.hud.toast(`復活保護 ${Math.round(d.invulnerableMs / 1000)} 秒`);
  }
  _onSealed(d) {
    const by = this.names.get(d.from), t = this.names.get(d.target);
    this.ui.hud.feed(d.item ? `${by} 刪除了 ${t} 的「${d.item}」` : `${by} 的封印落空（${t} 沒有未使用道具）`);
    if (d.target === this.me && d.items) { this.myItems = d.items; this.ui.hud.setItems(this.myItems); }
  }
  _onPickup(d) {
    this.engine.removePickup(d.id);
    if (d.by === this.me) { this.myItems = d.items; this.ui.hud.setItems(this.myItems); this.ui.hud.toast(`撿到 ${d.icon || ''} ${d.item}`); }
    else this.ui.hud.feed(`${this.names.get(d.by) || '?'} 撿到 ${d.item}`);
  }
  _onPickupSpawn(k) { if (this.phase === 'match') this.engine.addPickup(k); }
  _onItemUsed(d) {
    if (d.id !== this.me && d.gained) return this.ui.hud.feed(`${this.names.get(d.id)} 拍照獲得 ${d.gained}`);
    if (d.id === this.me) { this.myItems = d.items; this.ui.hud.setItems(this.myItems); if (d.note) this.ui.hud.toast(d.item ? `使用 ${d.item} · ${d.note}` : d.note); else if (d.item) this.ui.hud.toast(`使用 ${d.item}`); }
    else if (d.item) this.ui.hud.feed(`${this.names.get(d.id)} 使用了 ${d.item}${d.note ? `（${d.note}）` : ''}`);
  }
  _onMatchEnd(d) {
    clearInterval(this._sendTimer); clearInterval(this._respawnTimer); this.alive = false;
    this.engine.inputs.setEnabled(false); this.engine.clearPickups();
    this.result = d;
    this.ui.hud.hide();
    this._render();
    this.onMatchEndCb?.(d);
  }
}

export const fmt = ms => { const s = Math.max(0, Math.round((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export { CHARACTERS };
