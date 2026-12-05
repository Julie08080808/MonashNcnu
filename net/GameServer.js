// 遊戲伺服器的核心（房間階段、對戰、道具、場地道具、Bot、排名）。只管規則，不管訊息怎麼傳：
//   net/LocalServer.js   在房主分頁裡跑，訊息走 Supabase Realtime（demo.html、?server=local、後端掛掉時）
//   server/src/GameRoom.js  在 Cloudflare Durable Object 裡跑，訊息走 WebSocket（index.html 預設）
// 這個檔案不能用到瀏覽器（DOM、canvas、Supabase 前端套件），前後端都會 import。改遊戲規則只要改這裡。
// 子類別要實作 _send(to, t, d)：to 是玩家 id 或 '*'（所有人）。收到訊息時呼叫 handle(from, t, d)。
import { ROSTER, getCharacterConfig, DEFAULT_CHARACTER, CHARACTERS } from '../characters/config/characterConfig.js';
import { resolveDamage, outgoingMultiplier, maxRawDamage, matchItem, rankPlayers } from '../game/rules.js';
import { DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { mergeSceneSpecs, buildServerWorld } from '../game/scene.js';

const now = () => Date.now();
const TEMPLATE_NAMES = ['night_market', 'city', 'park'];
const BOT_NAMES = ['小藍 Bot', '阿紫 Bot', '小橘 Bot', '阿綠 Bot', '小黑 Bot'];

export class GameServer {
  /**
   * @param hostId    固定的房主（資料庫 rooms.host_id）；null = 第一個加入的人
   * @param autoWorld true = 伺服器自己產生地圖與碰撞（雲端）；false = 等房主分頁用 attachWorld() 給（LocalServer）
   */
  constructor(roomId, { rules, items, hostId = null, autoWorld = false }) {
    this.roomId = roomId; this.rules = rules; this.items = items; this.autoWorld = autoWorld;
    this.players = new Map(); this.capsules = new Map(); this.hostId = hostId;
    this.phase = 'lobby'; this.deadline = 0; this.world = null; this.seq = 0;
    // 場地道具：房主可以改（fieldItems 訊息）。預設全部道具都可能出現
    this.field = { ids: items.items.map(it => it.id), count: rules.fieldItems?.enabled === false ? 0 : (rules.fieldItems?.count ?? 6) };
    this.pickups = new Map();
    this._loop = setInterval(() => this._tick(), 1000 / (rules.netTickHz || 15));
  }
  /** Host page passes the generated world so bots / capsules can move & spawn on it. */
  attachWorld({ world, valid, ground, slots }) { this.worldAccess = { world, valid, ground, slots }; }
  close() { clearInterval(this._loop); }

  /* ------------------------------------------------------------ messaging */
  _send() { throw Error('GameServer 子類別要實作 _send(to, t, d)'); }
  handle(from, t, d = {}) { this._handle(from, t, d || {}); }
  /** 連線斷了（WebSocket close）。大廳／結算直接離開；其他階段等 disconnectGraceSeconds，期間可以重連回來。 */
  socketClosed(id) { const p = this.players.get(id); if (p && (this.phase === 'lobby' || this.phase === 'result')) this._leave(id); }
  _all(t, d) { this._send('*', t, d); }
  _room() {
    this._all('room', {
      roomId: this.roomId, phase: this.phase, hostId: this.hostId, deadline: this.deadline,
      field: this.field,
      players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, bot: !!p.bot, heroId: p.heroId, ready: p.ready, sceneDone: !!p.scene, items: p.items, passives: p.passives || [], maxItems: this._cap(p) })),
    });
  }
  _setPhase(phase, seconds = 0) { this.phase = phase; this.deadline = seconds ? now() + seconds * 1000 : 0; this._room(); }

  _handle(from, t, d) {
    const p = this.players.get(from);
    if (p) p.lastSeen = now();
    const host = from === this.hostId;
    switch (t) {
      case 'join': {
        if (p) { p.left = false; this._send(from, 'welcome', { id: from, roomId: this.roomId, host }); return this._resync(from); }
        if (this.phase !== 'lobby') return this._send(from, 'reject', { reason: '遊戲已經開始，無法加入' });
        if (this.players.size >= this.rules.players.max) return this._send(from, 'reject', { reason: `房間已滿（最多 ${this.rules.players.max} 人）` });
        this._addPlayer(from, String(d.name || '玩家').slice(0, 12));
        if (!this.hostId) this.hostId = from;
        this._send(from, 'welcome', { id: from, roomId: this.roomId, host: from === this.hostId });
        return this._room();
      }
      case 'leave': return this._leave(from);
      case 'addBot': if (host && this.phase === 'lobby' && this.players.size < this.rules.players.max) { const id = 'bot_' + (++this.seq); this._addPlayer(id, BOT_NAMES[(this.seq - 1) % BOT_NAMES.length], true); this._room(); } return;
      case 'removeBot': if (host && this.phase === 'lobby') { const b = [...this.players.values()].reverse().find(x => x.bot); if (b) { this.players.delete(b.id); this._room(); } } return;
      case 'start':
        if (!host || this.phase !== 'lobby') return;
        if (this.players.size < this.rules.players.min) return this._send(from, 'reject', { reason: `至少需要 ${this.rules.players.min} 人` });
        for (const b of this._bots()) b.scene = structuredClone(DEFAULT_TEMPLATES[TEMPLATE_NAMES[Math.floor(Math.random() * 3)]]);
        return this._setPhase('scenePhoto', this.rules.phaseTimeouts.scenePhoto);
      case 'scenePhoto': if (p && this.phase === 'scenePhoto' && d.spec) { p.scene = d.spec; this._room(); this._advance(); } return;
      case 'pickHero':
        if (p && this.phase === 'heroSelect' && CHARACTERS[d.heroId]) {
          if (!this.rules.allowDuplicateHeroes && [...this.players.values()].some(o => o !== p && o.heroId === d.heroId)) return this._send(from, 'reject', { reason: '這個角色已被選走' });
          p.heroId = d.heroId; p.picked = true; this._room(); this._advance();
        }
        return;
      case 'fieldItems': {
        if (!host || !['lobby', 'scenePhoto', 'heroSelect', 'itemPhoto'].includes(this.phase)) return;
        const known = new Set(this.items.items.map(it => it.id));
        const ids = Array.isArray(d.ids) ? [...new Set(d.ids.filter(id => known.has(id)))] : this.field.ids;
        const count = Math.max(0, Math.min(this.rules.fieldItems?.maxCount ?? 16, d.count | 0));
        this.field = { ids, count: ids.length ? count : 0 };
        return this._room();
      }
      case 'itemPhoto':
        if (p && this.phase === 'match') return this._matchPhoto(p, d);
        if (!p || this.phase !== 'itemPhoto') return;
        if (p.items.length >= this._cap(p)) return this._send(from, 'reject', { reason: `道具欄已滿（${this._cap(p)} 格）` });
        {
          const it = matchItem(d, this.items, { fallback: this.rules.fallbackItemWhenUnrecognized });
          if (!it) return this._send(from, 'reject', { reason: '辨識不到對應道具，請重拍' });
          const text = (v, n) => typeof v === 'string' ? v.slice(0, n) : null;
          const err = this._grantItem(p, it, { element: text(d.element, 10), objectLabel: text(d.objectLabel, 16), weaponName: text(d.weaponName, 12), colors: (d.colors || []).slice(0, 5).map(c => String(c).slice(0, 9)) });
          if (err) return this._send(from, 'reject', { reason: err });
        }
        return this._room();
      case 'removeItem': if (p && this.phase === 'itemPhoto') { p.items.splice(d.index | 0, 1); p.ready = false; this._room(); } return;
      case 'ready': if (p && this.phase === 'itemPhoto') { p.ready = d.ready !== false; this._room(); this._advance(); } return;
      case 'backToLobby': if (host && this.phase === 'result') this._resetToLobby(); return;
      case 'input': if (p && this.phase === 'match' && this._active(p)) { p.pos = d.p; p.yaw = d.yaw; p.g = d.g; } return;
      case 'attack': if (p && this.phase === 'match' && this._active(p)) this._all('fx', { id: from, kind: d.kind, element: d.element, dir: d.dir }); return;
      case 'hits': if (p && this.phase === 'match' && this._active(p)) for (const h of d.hits || []) this._applyHit(p, h.id, h.raw); return;
      case 'effect': if (p && this.phase === 'match' && this._active(p)) this._effect(p, d); return;
      case 'useItem': if (p && this.phase === 'match' && this._active(p)) this._useItem(p, d.index | 0); return;
    }
  }

  _addPlayer(id, name, bot = false) {
    this.players.set(id, { id, name, bot, heroId: bot ? ROSTER[Math.floor(Math.random() * ROSTER.length)].id : null, ready: bot, picked: bot, scene: null, items: [], passives: [], extraSlots: 0, lastSeen: now(), statuses: [] });
  }
  /** 道具欄格數：基本 maxItems，加上光明寶盒給的格子 */
  _cap(p) { return this.rules.maxItems + (p.extraSlots || 0); }
  /** 在場上而且沒有倒下（可以移動、攻擊、用道具） */
  _active(p) { return !p.eliminatedAt && !p.downUntil; }
  /** 給玩家一個道具。被動道具（光明寶盒）拿到就生效、不佔欄位。回傳錯誤訊息或 null。 */
  _grantItem(p, it, source = null) {
    if (it.passive && it.effect?.kind === 'extraSlot') {
      if ((p.extraSlots || 0) >= (this.items.maxExtraSlots ?? 2)) return `${it.name} 最多 ${this.items.maxExtraSlots ?? 2} 個`;
      p.extraSlots = (p.extraSlots || 0) + (it.effect.value || 1);
      p.passives.push({ ...it, source });
      return null;
    }
    if (p.items.length >= this._cap(p)) return `道具欄已滿（${this._cap(p)} 格）`;
    p.items.push({ ...it, usesLeft: it.uses || 1, used: false, source });
    return null;
  }
  /** 對戰中拍照補道具：有空位、沒倒下、過了冷卻才給 */
  _matchPhoto(p, d) {
    const R = this.rules.matchPhoto || {};
    if (R.enabled === false) return this._send(p.id, 'reject', { reason: '這場不能在對戰中拍道具' });
    if (!this._active(p)) return this._send(p.id, 'reject', { reason: '倒下時不能拍道具' });
    const wait = (p.photoAt || 0) + (R.cooldownSeconds ?? 6) * 1000 - now();
    if (wait > 0) return this._send(p.id, 'reject', { reason: `拍照冷卻中，${Math.ceil(wait / 1000)} 秒後再拍` });
    const it = matchItem(d, this.items, { fallback: this.rules.fallbackItemWhenUnrecognized });
    if (!it) return this._send(p.id, 'reject', { reason: '辨識不到對應道具，請重拍' });
    const text = (v, n) => typeof v === 'string' ? v.slice(0, n) : null;
    const err = this._grantItem(p, it, { element: text(d.element, 10), objectLabel: text(d.objectLabel, 16), colors: (d.colors || []).slice(0, 5).map(c => String(c).slice(0, 9)) });
    if (err) return this._send(p.id, 'reject', { reason: err });
    p.photoAt = now();
    this._all('itemUsed', { id: p.id, index: -1, item: null, items: p.items, maxItems: this._cap(p), note: `拍照獲得 ${it.icon || ''} ${it.name}`, gained: it.name });
  }

  /* ------------------------------------------------------------ field items（場地道具） */
  _randomSpot() {
    const wa = this.worldAccess; if (!wa?.world?.worldSize) return null;
    const { width, depth } = wa.world.worldSize, taken = [...this.pickups.values()].map(k => k.pos).concat((wa.slots || []));
    for (let i = 0; i < 60; i++) {
      const x = 2 + Math.random() * (width - 4), z = 2 + Math.random() * (depth - 4);
      if (!wa.valid(x, z, .6)) continue;
      if (taken.some(q => q && Math.hypot(q[0] - x, q[2] - z) < 4)) continue;
      return [+x.toFixed(2), +(wa.ground(x, z) || 0).toFixed(2), +z.toFixed(2)];
    }
    return null;
  }
  _spawnPickup(id) {
    const pool = this.field.ids.map(i => this.items.items.find(it => it.id === i)).filter(Boolean);
    const pos = pool.length && this._randomSpot(); if (!pos) return null;
    const it = pool[Math.floor(Math.random() * pool.length)];
    const k = { id, itemId: it.id, pos, color: it.color, respawnAt: 0 };
    this.pickups.set(id, k);
    return k;
  }
  _pickupView(k) { return { id: k.id, itemId: k.itemId, pos: k.pos, color: k.color }; }
  _pickupTick(t) {
    const F = this.rules.fieldItems || {};
    for (const k of this.pickups.values()) {
      if (k.respawnAt) {
        if (t >= k.respawnAt) { const n = this._spawnPickup(k.id); if (n) this._all('pickupSpawn', this._pickupView(n)); else k.respawnAt = t + 3000; }
        continue;
      }
      for (const p of this.players.values()) {
        if (!p.pos || !this._active(p) || Math.hypot(p.pos[0] - k.pos[0], p.pos[2] - k.pos[2]) > (F.pickupRadius ?? 1.4)) continue;
        const it = this.items.items.find(x => x.id === k.itemId);
        if (!it || this._grantItem(p, it, { field: true })) continue; // 道具欄滿了就撿不起來，留在地上
        k.respawnAt = t + (F.respawnSeconds ?? 20) * 1000;
        this._all('pickup', { id: k.id, by: p.id, item: it.name, icon: it.icon, items: p.items, maxItems: this._cap(p) });
        break;
      }
    }
  }

  _bots() { return [...this.players.values()].filter(p => p.bot); }
  _leave(id) {
    const p = this.players.get(id); if (!p) return;
    if (this.phase === 'lobby' || this.phase === 'result') this.players.delete(id);
    else if (this.phase === 'match') this._eliminate(p, null, 'left');
    else p.left = true;
    if (id === this.hostId) this.hostId = [...this.players.values()].find(x => !x.bot && !x.left)?.id || null;
    this._room();
  }

  /** Move to the next phase when everyone is done (or the phase deadline passed). */
  _advance(force = false) {
    const ps = [...this.players.values()].filter(p => !p.left);
    if (this.phase === 'scenePhoto' && (force || ps.every(p => p.scene))) {
      for (const p of ps) p.scene ||= structuredClone(DEFAULT_TEMPLATES.night_market);
      this.seed = Math.floor(Math.random() * 1e9);
      this.specs = mergeSceneSpecs(ps.map(p => p.scene), 3);
      this._all('scene', { specs: this.specs, seed: this.seed });
      if (this.autoWorld) this.attachWorld(buildServerWorld(this.specs, this.seed));
      this._setPhase('heroSelect', this.rules.phaseTimeouts.heroSelect);
    } else if (this.phase === 'heroSelect' && (force || ps.every(p => p.picked))) {
      for (const p of ps) { p.heroId ||= DEFAULT_CHARACTER; p.picked = true; }
      for (const b of this._bots()) { b.items = []; b.passives = []; b.extraSlots = 0; this._grantItem(b, this.items.items[Math.floor(Math.random() * this.items.items.length)]); }
      this._setPhase('itemPhoto', this.rules.phaseTimeouts.itemPhoto);
    } else if (this.phase === 'itemPhoto' && (force || ps.every(p => p.ready))) {
      this._setPhase('countdown', this.rules.countdownSeconds);
    }
  }

  _resetToLobby() {
    for (const [id, p] of this.players) { if (p.left) { this.players.delete(id); continue; } Object.assign(p, { ready: !!p.bot, picked: !!p.bot, scene: null, items: [], passives: [], extraSlots: 0, eliminatedAt: 0, downUntil: 0, hp: 0, statuses: [] }); if (!p.bot) p.heroId = null; }
    this.capsules.clear(); this._setPhase('lobby');
  }

  /* ------------------------------------------------------------ match */
  _startMatch() {
    const R = this.rules, wa = this.worldAccess, ps = [...this.players.values()].filter(p => !p.left);
    // ≤4 players → the 4 corners only; 5–6 players also use the two long-edge midpoints
    const slots = [...Array(Math.min(ps.length <= 4 ? 4 : 6, wa?.slots?.length || 6)).keys()].sort(() => Math.random() - .5);
    ps.forEach((p, i) => Object.assign(p, { slot: slots[i % slots.length], hp: R.hp, maxHp: R.hp, eliminatedAt: 0, downUntil: 0, kills: 0, deaths: 0, damageDealt: 0, statuses: [], invulnUntil: now() + R.spawnInvulnerableSeconds * 1000, pos: wa?.slots?.[slots[i % slots.length]] || [4, 0, 20], yaw: 0, g: true, lastSeen: now(), bot: p.bot, ai: { cd: 0, skillCd: 2500 + Math.random() * 3000, wander: null } }));
    const spots = wa?.world?.enemySpots || [];
    const n = Math.max(R.capsules.min, Math.min(R.capsules.max, ps.length * R.capsules.perPlayer));
    this.capsules.clear();
    const idx = [...spots.keys()].sort(() => Math.random() - .5).slice(0, Math.min(n, spots.length));
    idx.forEach((spot, i) => this.capsules.set('cap' + i, { id: 'cap' + i, spot, hp: R.capsules.hp, maxHp: R.capsules.hp, pos: spots[spot], respawnAt: 0, statuses: [] }));
    this.pickups.clear();
    for (let i = 0; i < this.field.count; i++) this._spawnPickup('pk' + i);
    for (const p of ps) p.photoAt = 0;
    this.startAt = now(); this.endAt = this.startAt + R.matchSeconds * 1000;
    this._setPhase('match');
    this._all('matchStart', this._matchStartPayload());
    // 開打前其他人都離開了（例如拍道具時關掉頁面）：一個人打 5 分鐘沒有意義，直接結算
    if (ps.length < 2) this._endMatch('lastStanding');
  }
  _matchStartPayload() {
    const R = this.rules, ps = [...this.players.values()].filter(p => !p.left && p.hp !== undefined);
    return {
      startAt: this.startAt, durationMs: R.matchSeconds * 1000, invulnerableMs: R.spawnInvulnerableSeconds * 1000,
      respawn: R.respawn?.enabled ? { delayMs: R.respawn.delaySeconds * 1000, invulnerableMs: R.respawn.invulnerableSeconds * 1000 } : null,
      players: ps.map(p => ({ id: p.id, name: p.name, heroId: p.heroId, slot: p.slot, hp: p.hp, bot: p.bot, items: p.items })),
      capsules: [...this.capsules.values()].map(c => ({ id: c.id, spot: c.spot, hp: c.hp, maxHp: c.maxHp })),
      pickups: [...this.pickups.values()].filter(k => !k.respawnAt).map(k => this._pickupView(k)),
    };
  }
  /** 重連（重新整理頁面、網路斷掉又回來）：補送目前的房間、地圖、對戰狀態 */
  _resync(id) {
    this._room();
    if (this.specs && this.phase !== 'lobby') this._send(id, 'scene', { specs: this.specs, seed: this.seed });
    if (this.phase === 'match') this._send(id, 'matchStart', { ...this._matchStartPayload(), durationMs: Math.max(0, this.endAt - now()), invulnerableMs: 0 });
  }

  _target(id) { return this.players.get(id) || this.capsules.get(id); }
  _applyHit(attacker, targetId, raw) {
    const t = this._target(targetId);
    if (!t || t === attacker || t.hp <= 0 || t.eliminatedAt) return;
    if (!(raw > 0) || raw > maxRawDamage(attacker.heroId)) return console.warn('[server] rejected hit', attacker.id, raw);
    if (attacker.pos && t.pos && Math.hypot(attacker.pos[0] - t.pos[0], attacker.pos[2] - t.pos[2]) > 14) return; // way out of range
    this._damage(attacker, t, raw);
  }
  /** 扣血（攻擊、雷鳴結晶共用）：套用攻擊加成、防禦、穿透、護盾 → 歸零就倒下 */
  _damage(attacker, t, raw, kind = 'hit') {
    const at = now();
    const dmg = resolveDamage(raw * outgoingMultiplier(attacker, at), t, at, attacker);
    if (!dmg) return 0;
    const dealt = Math.min(dmg, t.hp); // overkill does not count toward damageDealt
    t.hp = Math.max(0, t.hp - dmg); attacker.damageDealt = (attacker.damageDealt || 0) + dealt;
    this._all('hit', { from: attacker.id, to: t.id, damage: dealt, hp: t.hp, kind });
    if (t.hp > 0) return dealt;
    if (this.players.has(t.id)) this._down(t, attacker.id);
    else this._capsuleDown(t, attacker);
    return dealt;
  }
  /** 血量歸零：倒下，幾秒後在隨機角落復活（rules.respawn）。關掉復活時就是永久淘汰。 */
  _down(p, byId) {
    const R = this.rules.respawn;
    const killer = byId && this.players.get(byId);
    if (killer && killer !== p) killer.kills = (killer.kills || 0) + 1;
    p.deaths = (p.deaths || 0) + 1;
    if (!R?.enabled) return this._eliminate(p, byId);
    p.hp = 0; p.statuses = [];
    p.downUntil = now() + R.delaySeconds * 1000;
    this._all('eliminated', { id: p.id, by: byId, at: now() - this.startAt, reason: 'hp', respawnInMs: R.delaySeconds * 1000, kills: killer?.kills ?? null, deaths: p.deaths });
  }
  _respawn(p) {
    const R = this.rules.respawn, wa = this.worldAccess;
    const count = Math.min(wa?.slots?.length || 6, 6);
    p.slot = Math.floor(Math.random() * count);
    p.pos = wa?.slots?.[p.slot] || p.pos;
    p.hp = p.maxHp; p.downUntil = 0; p.statuses = [];
    p.invulnUntil = now() + R.invulnerableSeconds * 1000;
    this._all('respawn', { id: p.id, slot: p.slot, hp: p.hp, invulnerableMs: R.invulnerableSeconds * 1000 });
  }
  _capsuleDown(c, by) {
    const R = this.rules.capsules;
    c.respawnAt = R.respawnSeconds ? now() + R.respawnSeconds * 1000 : 0;
    // reward (TODO 規則待定)：50% 回 15 HP，50% 得到一個隨機道具（未滿上限時）
    if (R.drop === 'healOrItem' && by && this._active(by)) {
      const it = this.items.items[Math.floor(Math.random() * this.items.items.length)];
      if (Math.random() < .5 || this._grantItem(by, it)) { by.hp = Math.min(by.maxHp, by.hp + 15); this._all('hit', { from: c.id, to: by.id, damage: -15, hp: by.hp }); }
      else this._all('itemUsed', { id: by.id, index: -1, item: null, items: by.items, maxItems: this._cap(by), note: `打倒膠囊，獲得 ${it.name}` });
    }
  }
  _eliminate(p, byId, reason = 'hp') {
    if (p.eliminatedAt) return;
    p.eliminatedAt = now(); p.hp = 0; p.survivedMs = p.eliminatedAt - this.startAt;
    this._all('eliminated', { id: p.id, by: byId, at: p.survivedMs, reason });
  }
  _effect(p, d) {
    const at = now();
    if (d.kind === 'shield') p.statuses.push({ kind: 'shield', value: d.value ?? .5, until: at + Math.min(8000, d.ms || 3000) });
    else if (d.kind === 'heal') { p.hp = Math.min(p.maxHp, p.hp + Math.min(40, d.value || 0)); this._all('hit', { from: p.id, to: p.id, damage: -(d.value || 0), hp: p.hp }); }
    else if (d.kind === 'slow') for (const id of d.targets || []) { const t = this.players.get(id); if (!t || t.eliminatedAt) continue; if (t.bot) t.statuses.push({ kind: 'slow', value: d.value, until: at + d.ms }); else this._send(id, 'status', { kind: 'slow', value: d.value ?? .55, ms: Math.min(5000, d.ms || 2000) }); }
    else if (d.kind === 'seal') {
      const t = this.players.get(d.target); if (!t) return;
      const unused = t.items.map((it, i) => [it, i]).filter(([it]) => !it.used && it.usesLeft > 0);
      if (!unused.length) return this._all('sealed', { from: p.id, target: t.id, item: null });
      const [it, i] = unused[Math.floor(Math.random() * unused.length)]; t.items.splice(i, 1);
      this._all('sealed', { from: p.id, target: t.id, item: it.name, items: t.items });
    }
  }
  /** 敵人 = 其他還在場上、沒倒下的玩家（含 Bot），可選擇只算 radius 公尺內 */
  _enemies(p, radius = Infinity) {
    return [...this.players.values()].filter(o => o !== p && o.hp > 0 && this._active(o) && o.pos
      && (!p.pos || Math.hypot(o.pos[0] - p.pos[0], o.pos[2] - p.pos[2]) <= radius));
  }
  _useItem(p, index) {
    const it = p.items[index], at = now();
    if (!it || it.usesLeft <= 0) return;
    const e = it.effect || {};
    let note = null;
    switch (e.kind) {
      case 'heal': case 'healPct': {
        const amount = Math.round(e.kind === 'healPct' ? p.maxHp * e.value : e.value);
        p.hp = Math.min(p.maxHp, p.hp + amount); this._all('hit', { from: p.id, to: p.id, damage: -amount, hp: p.hp });
        break;
      }
      case 'shield': case 'damageBoost': case 'armorPierce':
        p.statuses.push({ kind: e.kind, value: e.value, until: at + e.durationMs }); break;
      case 'barrier':
        p.statuses.push({ kind: 'barrier', amount: Math.round(p.maxHp * e.value), until: at + e.durationMs });
        note = `獲得 ${Math.round(p.maxHp * e.value)} 點護盾`; break;
      case 'speedBoost':
        if (p.bot) p.statuses.push({ kind: 'speedBoost', value: e.value, until: at + e.durationMs }); else this._send(p.id, 'status', { kind: 'speedBoost', value: e.value, ms: e.durationMs });
        break;
      case 'slowEnemies': {
        const hit = this._enemies(p, e.radius ?? Infinity);
        if (!hit.length) return this._send(p.id, 'itemUsed', { id: p.id, index: -1, item: null, items: p.items, note: `${e.radius ?? ''} 公尺內沒有敵人` });
        for (const t of hit) { if (t.bot) t.statuses.push({ kind: 'slow', value: e.value, until: at + e.durationMs }); else this._send(t.id, 'status', { kind: 'slow', value: e.value, ms: e.durationMs }); }
        note = `${hit.length} 名敵人被減速`; break;
      }
      case 'lightning': {
        const near = this._enemies(p, e.radius ?? 12).sort((a, b) => Math.hypot(a.pos[0] - p.pos[0], a.pos[2] - p.pos[2]) - Math.hypot(b.pos[0] - p.pos[0], b.pos[2] - p.pos[2]))[0];
        if (!near) return this._send(p.id, 'itemUsed', { id: p.id, index: -1, item: null, items: p.items, note: `${e.radius ?? 12} 公尺內沒有敵人` });
        const base = CHARACTERS[p.heroId] ? getCharacterConfig(p.heroId).combat.damage : 20;
        const dealt = this._damage(p, near, Math.round(base * e.value), 'lightning');
        note = `雷擊 ${near.name}，造成 ${dealt} 傷害`; break;
      }
      case 'voidHand': {
        const victims = [...this.players.values()].filter(o => o !== p && !o.eliminatedAt && o.items?.some(x => !x.used && x.usesLeft > 0));
        if (!victims.length) return this._send(p.id, 'itemUsed', { id: p.id, index: -1, item: null, items: p.items, note: '敵人都沒有可以刪除的道具' });
        const t = victims[Math.floor(Math.random() * victims.length)];
        const unused = t.items.map((x, i) => [x, i]).filter(([x]) => !x.used && x.usesLeft > 0);
        const [gone, gi] = unused[Math.floor(Math.random() * unused.length)]; t.items.splice(gi, 1);
        this._all('sealed', { from: p.id, target: t.id, item: gone.name, items: t.items });
        break;
      }
      default: return;
    }
    it.usesLeft--; it.used = true;
    if (it.usesLeft <= 0) p.items.splice(p.items.indexOf(it), 1);
    this._all('itemUsed', { id: p.id, index, item: it.name, items: p.items, note });
  }

  _endMatch(reason) {
    const ps = [...this.players.values()].filter(p => p.hp !== undefined);
    for (const p of ps) if (!p.eliminatedAt) p.survivedMs = now() - this.startAt;
    this._setPhase('result');
    this._all('matchEnd', { reason, ranking: rankPlayers(ps, this.rules) });
  }

  /* ------------------------------------------------------------ per tick */
  _tick() {
    const t = now();
    if (this.deadline && t > this.deadline) {
      if (this.phase === 'countdown') return this._startMatch();
      this.deadline = 0; this._advance(true);
    }
    // heartbeat timeout (match handles its own below): background tabs can be throttled, so be generous
    if (this.phase !== 'match') for (const p of [...this.players.values()]) if (!p.bot && !p.left && t - p.lastSeen > (this.phase === 'lobby' ? 75000 : this.rules.disconnectGraceSeconds * 1000)) this._leave(p.id);
    if (this.phase !== 'match') return;
    const dt = 1 / (this.rules.netTickHz || 15);
    const ps = [...this.players.values()].filter(p => p.hp !== undefined);
    for (const p of ps) {
      p.statuses = p.statuses.filter(s => t < s.until && (s.kind !== 'barrier' || s.amount > 0));
      if (!p.bot && !p.eliminatedAt && t - p.lastSeen > this.rules.disconnectGraceSeconds * 1000) this._eliminate(p, null, 'disconnected');
      if (p.downUntil && !p.eliminatedAt && t >= p.downUntil) this._respawn(p);
      if (p.bot && this._active(p)) this._botStep(p, dt, t);
    }
    for (const c of this.capsules.values()) if (c.hp <= 0 && c.respawnAt && t > c.respawnAt) { c.hp = c.maxHp; c.respawnAt = 0; }
    this._pickupTick(t);
    this._all('state', {
      ts: t, remainingMs: Math.max(0, this.endAt - t),
      players: ps.map(p => ({ id: p.id, p: p.pos, yaw: p.yaw, g: p.g, hp: p.hp })),
      capsules: [...this.capsules.values()].map(c => ({ id: c.id, hp: c.hp })),
    });
    // 可以復活：比賽打滿 5 分鐘。只有其他人都離開／斷線時提早結束。
    const remaining = ps.filter(p => !p.eliminatedAt);
    if (remaining.length === 0) this._endMatch('allOut');
    else if (remaining.length === 1 && ps.length > 1) this._endMatch('lastStanding');
    else if (t >= this.endAt) this._endMatch('timeUp');
  }

  /** Very small bot AI (mock only): walk to the nearest target, attack in range, use the skill now and then. */
  _botStep(b, dt, t) {
    const wa = this.worldAccess; if (!wa) return;
    const cfg = getCharacterConfig(b.heroId), ai = b.ai;
    const targets = [...this.players.values()].filter(o => o !== b && o.hp > 0 && this._active(o) && o.pos).concat([...this.capsules.values()].filter(c => c.hp > 0));
    let best = null, bd = Infinity;
    for (const o of targets) { const d = Math.hypot(o.pos[0] - b.pos[0], o.pos[2] - b.pos[2]); if (d < bd) { bd = d; best = o; } }
    const range = Math.min(cfg.combat.range, 3.2) * .85;
    let mx = 0, mz = 0;
    if (best && bd > range) { mx = (best.pos[0] - b.pos[0]) / bd; mz = (best.pos[2] - b.pos[2]) / bd; }
    if (ai.wander && t < ai.wander.until) { mx = ai.wander.x; mz = ai.wander.z; }
    if (mx || mz) {
      const slow = b.statuses.reduce((k, s) => (s.kind === 'slow' || s.kind === 'speedBoost') ? k * s.value : k, 1);
      const sp = cfg.movement.walkSpeed * .85 * slow * dt, nx = b.pos[0] + mx * sp, nz = b.pos[2] + mz * sp;
      let moved = false;
      if (wa.valid(nx, nz, .35)) { b.pos = [nx, wa.ground(nx, nz), nz]; moved = true; }
      else if (wa.valid(nx, b.pos[2], .35)) { b.pos = [nx, wa.ground(nx, b.pos[2]), b.pos[2]]; moved = true; }
      else if (wa.valid(b.pos[0], nz, .35)) { b.pos = [b.pos[0], wa.ground(b.pos[0], nz), nz]; moved = true; }
      if (!moved) { const a = Math.random() * Math.PI * 2; ai.wander = { x: Math.cos(a), z: Math.sin(a), until: t + 900 }; }
      b.yaw = Math.atan2(mx, mz);
    } else if (best) b.yaw = Math.atan2(best.pos[0] - b.pos[0], best.pos[2] - b.pos[2]);
    if (!best || bd > cfg.combat.range + .3 || t < b.invulnUntil) return;
    const dir = [Math.sin(b.yaw), 0, Math.cos(b.yaw)];
    if (t > ai.skillCd) {
      ai.skillCd = t + cfg.skill.cooldown * 1.5; ai.cd = t + 900;
      this._all('fx', { id: b.id, kind: 'skill', dir });
      if (cfg.skill.id === 'ice_wall') b.statuses.push({ kind: 'shield', value: .5, until: t + 4000 });
      else if (cfg.skill.id === 'life_bloom') { b.hp = Math.min(b.maxHp, b.hp + 20); this._all('hit', { from: b.id, to: b.id, damage: -20, hp: b.hp }); }
      else if (cfg.skill.id !== 'void_seal') setTimeout(() => { if (this._active(b) && this.phase === 'match') this._applyHit(b, best.id, Math.round(cfg.combat.damage * 1.4)); }, 400);
      return;
    }
    if (t > ai.cd) {
      ai.cd = t + cfg.combat.attackCooldown * 2.2;
      this._all('fx', { id: b.id, kind: 'attack', dir });
      this._applyHit(b, best.id, cfg.combat.damage);
    }
  }
}
