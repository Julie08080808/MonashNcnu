// 一場多人遊戲的流程控制：大廳 → 場景照片 → 選角 → 道具照片 → 倒數 → 對戰 → 結算。
// 把 NetClient（網路）、MazeEngine（畫面）、RoomUI（介面）、CharacterSelect（選角）串在一起。
// 換成 C 的正式後端時，只要把 LocalClient 換成 WebSocketClient，這個檔案不用改。
import { generateWorld, DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { CHARACTERS, getCharacterConfig } from '../characters/config/characterConfig.js';
import { CharacterSelect } from '../ui/CharacterSelect.js';
import { LocalClient, newRoomCode } from '../net/NetClient.js';
import { LocalServer } from '../net/LocalServer.js';
import { spawnSlots } from './rules.js';
import { analyzeScenePhoto } from './recognition.js';
import { recognizeItem } from './photoAI.js';

const ELEMENTS = ['metal', 'wood', 'water', 'fire', 'earth'];

export class GameSession {
  /**
   * @param preferredHero 選角階段預設選中的角色（沒給就用上次選的）
   * @param onMatchEnd    對戰結束時呼叫（拿到 ranking），index.html 用來通知資料庫
   * @param onLeave       按「離開」時呼叫；沒給就重新整理頁面（demo.html 的行為）
   */
  constructor({ engine, ui, rules, items, onStatus = () => {}, preferredHero = null, onMatchEnd = null, onLeave = null }) {
    this.engine = engine; this.ui = ui; this.rules = rules; this.itemTable = items; this.onStatus = onStatus;
    this.preferredHero = preferredHero; this.onMatchEndCb = onMatchEnd; this.onLeave = onLeave;
    this.active = false; this.room = null; this.phase = null; this.me = null; this.names = new Map();
    this.picker = new CharacterSelect({
      current: this._heroDefault(),
      onConfirm: id => { this.net?.send('pickHero', { heroId: id }); this.picked = true; this._render(); },
    });
  }
  _heroDefault() { return CHARACTERS[this.preferredHero] ? this.preferredHero : (localStorage.getItem('ga-hero') || 'aero'); }

  /* ------------------------------------------------------------ joining */
  async host(name, { bots = 0, code = newRoomCode(), template, seed } = {}) {
    this.server = new LocalServer(code, { rules: this.rules, items: this.itemTable, template, seed });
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
    const net = this.net = new LocalClient(code);
    const on = (t, fn) => net.on(t, fn.bind(this));
    on('room', this._onRoom); on('scene', this._onScene); on('matchStart', this._onMatchStart);
    on('state', this._onState); on('fx', this._onFx); on('hit', this._onHit); on('status', this._onStatus);
    on('eliminated', this._onEliminated); on('respawn', this._onRespawn); on('sealed', this._onSealed); on('itemUsed', this._onItemUsed);
    on('matchEnd', this._onMatchEnd); on('reject', d => this.ui.toast(d.reason));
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
    clearInterval(this._sendTimer); clearInterval(this._respT);
    this.net?.close(); this.server?.close(); this.net = this.server = null;
    this.picker.dispose();
  }

  /* ------------------------------------------------------------ actions from the UI */
  send(t, d) { this.net?.send(t, d); }
  async submitScenePhoto(file) {
    const r = await analyzeScenePhoto(file);
    if (r.ok) this.send('scenePhoto', { spec: r.spec, colors: r.colors });
    return r;
  }
  useTemplateScene(name) { this.send('scenePhoto', { spec: structuredClone(DEFAULT_TEMPLATES[name] || DEFAULT_TEMPLATES.night_market), colors: [] }); }
  async submitItemPhoto(file) {
    const r = await recognizeItem(file); // 你原本的拍照 AI（/api/weapon）：認出物品名稱＋顏色
    if (r.ok) this.send('itemPhoto', { photo: { label: r.label, color: r.color, element: r.element, parts: r.parts, img: r.image } });
    return r;
  }
  randomItem() {
    const it = this.itemTable.items[Math.floor(Math.random() * this.itemTable.items.length)];
    this.send('itemPhoto', { colors: it.match.colors.slice(0, 1), features: it.match.features.slice(0, 1) });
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
    const me = m.players.find(p => p.id === this.me);
    this.myItems = me?.items || [];
    this.endAt = performance.now() + m.durationMs;
    E.inputs.setEnabled(true);
    this.ui.hideOverlay();
    this.ui.hud.show({ items: this.myItems, hp: 100, heroId: me?.heroId });
    this.ui.hud.setAlive(this.aliveIds.size, this.total);
    this.ui.hud.center('開始！', 1200);
    if (m.invulnerableMs) this.ui.hud.toast(`出生保護 ${Math.round(m.invulnerableMs / 1000)} 秒`);
    this.onStatus({ type: 'hero', config: getCharacterConfig(me?.heroId || 'aero') });
    clearInterval(this._sendTimer);
    this._sendTimer = setInterval(() => { if (this.phase === 'match' && this.alive) { const s = E.localState(); if (s) this.send('input', s); } }, 1000 / (this.rules.netTickHz || 15));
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
    const pl = this.engine.players.get(d.to); if (pl) this.engine.setHP(pl, d.hp);
    if (d.to === this.me) { this.ui.hud.setHp(d.hp); if (d.damage > 0) this.ui.hud.flash(); else if (d.damage < 0) this.ui.hud.toast(`回復 ${-d.damage} HP`); }
    if (d.from === this.me && d.to !== this.me && d.damage > 0) this.ui.hud.hitMarker(d.damage);
  }
  _onStatus(d) {
    this.engine.applyStatus(d);
    this.ui.hud.toast(d.kind === 'slow' ? `被減速 ${(d.ms / 1000).toFixed(1)} 秒` : `加速 ${(d.ms / 1000).toFixed(0)} 秒`);
  }
  _onEliminated(d) {
    const perm = !d.respawnMs;
    if (perm) this.aliveIds.delete(d.id);
    this.ui.hud.setAlive(this.aliveIds.size, this.total);
    const who = this.names.get(d.id) || d.id, by = d.by ? (this.names.get(d.by) || d.by) : null;
    this.ui.hud.feed(d.reason === 'disconnected' ? `${who} 斷線，判定淘汰` : d.reason === 'left' ? `${who} 離開了` : by ? `${by} 擊倒了 ${who}` : `${who} 倒下了`);
    if (d.id === this.me) {
      this.alive = false; this.engine.inputs.setEnabled(false);
      if (perm) this.ui.hud.center(`你被淘汰了 · 存活 ${fmt(d.at)}
觀戰中…`, 3500); else this._deathCountdown(d.respawnMs);
    }
    if (perm && !this.alive && (d.id === this.me || d.id === this.engine.spectateId)) {
      const next = [...this.aliveIds][0]; this.engine.spectate(next || null);
      if (next) this.ui.hud.setSpectate(this.names.get(next));
    }
  }
  _deathCountdown(ms) {
    clearInterval(this._respT); let left = Math.ceil(ms / 1000);
    const show = () => this.ui.hud.center(`你被擊倒了
${left} 秒後復活`, 1100);
    show(); this._respT = setInterval(() => { left--; if (left <= 0) clearInterval(this._respT); else show(); }, 1000);
  }
  _onRespawn(d) {
    this.aliveIds.add(d.id); this.ui.hud.setAlive(this.aliveIds.size, this.total);
    const E = this.engine; E.teleport(d.id, d.pos);
    const pl = E.players.get(d.id); if (pl) E.setHP(pl, d.hp);
    if (d.id === this.me) {
      clearInterval(this._respT); this.alive = true; E.inputs.setEnabled(true); E.spectate(null);
      this.ui.hud.setHp(d.hp); this.ui.hud.center('復活！', 1400);
    } else this.ui.hud.feed(`${this.names.get(d.id) || d.id} 復活了`);
  }
  _onSealed(d) {
    const by = this.names.get(d.from), t = this.names.get(d.target);
    this.ui.hud.feed(d.item ? `${by} 封印了 ${t} 的「${d.item}」` : `${by} 的封印落空（${t} 沒有未使用道具）`);
    if (d.target === this.me && d.items) { this.myItems = d.items; this.ui.hud.setItems(this.myItems); }
  }
  _onItemUsed(d) {
    if (d.id === this.me) { this.myItems = d.items; this.ui.hud.setItems(this.myItems); if (d.note) this.ui.hud.toast(d.note); else if (d.item) this.ui.hud.toast(`使用 ${d.item}`); }
    else if (d.item) this.ui.hud.feed(`${this.names.get(d.id)} 使用了 ${d.item}`);
  }
  _onMatchEnd(d) {
    clearInterval(this._sendTimer); this.alive = false;
    this.engine.inputs.setEnabled(false);
    this.result = d;
    this.ui.hud.hide();
    this._render();
    this.onMatchEndCb?.(d);
  }
}

export const fmt = ms => { const s = Math.max(0, Math.round((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export { CHARACTERS };
