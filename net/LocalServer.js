// 假伺服器（LocalServer）：在房主的分頁裡執行，完整模擬 C 的後端行為，讓 A 不用等後端就能測整個流程。
// 其他玩家透過 RoomBus（Supabase Realtime，跨瀏覽器／裝置）連進來；也可以加 Bot 補人數。規則來自 data/rules.json（game/rules.js）。
// C 實作正式後端時，可以把這個檔案當成「規格的可執行版本」。
import { ROSTER, getCharacterConfig, DEFAULT_CHARACTER, CHARACTERS } from '../characters/config/characterConfig.js';
import { resolveDamage, outgoingMultiplier, maxRawDamage, matchItem, rankPlayers } from '../game/rules.js';
import { DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { mergeSceneSpecs } from '../game/recognition.js';
import { RoomBus } from './RoomBus.js';

const now = () => Date.now();
const TEMPLATE_NAMES = ['night_market', 'city', 'park'];
const BOT_NAMES = ['小藍 Bot', '阿紫 Bot', '小橘 Bot', '阿綠 Bot', '小黑 Bot'];

export class LocalServer {
  constructor(roomId, { rules, items, scoring = null }) {
    this.roomId = roomId; this.rules = rules; this.items = items;
    this.scoring = scoring;
    this.combatQueue = Promise.resolve(); this.combatPending = 0; this.combatEvents = new Set();
    this.ch = new RoomBus(roomId); // 跨瀏覽器：Supabase Realtime；離線時退回 BroadcastChannel
    this.ready = this.ch.ready;
    this.ch.onmessage = e => { const m = e.data; if (m?.to === 'server') this._handle(m.from, m.t, m.d || {}); };
    this.players = new Map(); this.capsules = new Map(); this.hostId = null;
    this.phase = 'lobby'; this.deadline = 0; this.world = null; this.seq = 0;
    this._loop = setInterval(() => this._tick(), 1000 / (rules.netTickHz || 15));
  }
  /** Host page passes the generated world so bots / capsules can move & spawn on it. */
  attachWorld({ world, valid, ground, slots }) { this.worldAccess = { world, valid, ground, slots }; }
  close() { this.closed = true; clearInterval(this._loop); this.ch.close(); }

  /* ------------------------------------------------------------ messaging */
  _send(to, t, d) { this.ch.postMessage({ to, t, d }); }
  _all(t, d) { this._send('*', t, d); }
  _room() {
    this._all('room', {
      roomId: this.roomId, phase: this.phase, hostId: this.hostId, deadline: this.deadline,
      players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, bot: !!p.bot, heroId: p.heroId, ready: p.ready, sceneDone: !!p.scene, items: p.items })),
    });
  }
  _setPhase(phase, seconds = 0) { this.phase = phase; this.deadline = seconds ? now() + seconds * 1000 : 0; this._room(); }

  _handle(from, t, d) {
    const p = this.players.get(from);
    if (p) p.lastSeen = now();
    const host = from === this.hostId;
    switch (t) {
      case 'join': {
        if (!this.scoring || p) return this._join(from, d.name);
        void this.scoring.resolvePlayer(from).then(player => {
          if (!this.closed) this._join(from, player.nickname, player);
        }).catch(() => {
          if (!this.closed) this._send(from, 'reject', { reason: '無法驗證房間玩家身分' });
        });
        return;
      }
      case 'leave': return this._leave(from);
      case 'addBot': if (!this.scoring && host && this.phase === 'lobby' && this.players.size < this.rules.players.max) { const id = 'bot_' + (++this.seq); this._addPlayer(id, BOT_NAMES[(this.seq - 1) % BOT_NAMES.length], true); this._room(); } return;
      case 'removeBot': if (host && this.phase === 'lobby') { const b = [...this.players.values()].reverse().find(x => x.bot); if (b) { this.players.delete(b.id); this._room(); } } return;
      case 'start':
        if (!host || this.phase !== 'lobby') return;
        if (this.players.size < this.rules.players.min) return this._send(from, 'reject', { reason: `至少需要 ${this.rules.players.min} 人` });
        if (this.scoring && !this.hasExpectedRoster()) return;
        for (const b of this._bots()) b.scene = structuredClone(DEFAULT_TEMPLATES[TEMPLATE_NAMES[Math.floor(Math.random() * 3)]]);
        return this._setPhase('scenePhoto', this.rules.phaseTimeouts.scenePhoto);
      case 'scenePhoto': if (p && this.phase === 'scenePhoto' && d.spec) { p.scene = d.spec; this._room(); this._advance(); } return;
      case 'pickHero':
        if (p && this.phase === 'heroSelect' && CHARACTERS[d.heroId]) {
          if (!this.rules.allowDuplicateHeroes && [...this.players.values()].some(o => o !== p && o.heroId === d.heroId)) return this._send(from, 'reject', { reason: '這個角色已被選走' });
          p.heroId = d.heroId; p.picked = true; this._room(); this._advance();
        }
        return;
      case 'itemPhoto':
        if (!p || this.phase !== 'itemPhoto') return;
        if (p.items.length >= this.rules.maxItems) return this._send(from, 'reject', { reason: `每人最多 ${this.rules.maxItems} 個道具` });
        { const it = matchItem(d, this.items, { fallback: this.rules.fallbackItemWhenUnrecognized }); if (!it) return this._send(from, 'reject', { reason: '辨識不到對應道具，請重拍' }); p.items.push({ ...it, usesLeft: it.uses || 1, used: false, source: { colors: d.colors, features: d.features } }); }
        return this._room();
      case 'removeItem': if (p && this.phase === 'itemPhoto') { p.items.splice(d.index | 0, 1); p.ready = false; this._room(); } return;
      case 'ready': if (p && this.phase === 'itemPhoto') { p.ready = d.ready !== false; this._room(); this._advance(); } return;
      case 'backToLobby': if (!this.scoring && host && this.phase === 'result') this._resetToLobby(); return;
      case 'input': if (p && this.phase === 'match' && !p.eliminatedAt) { p.pos = d.p; p.yaw = d.yaw; p.g = d.g; } return;
      case 'attack': if (p && this.phase === 'match' && !p.eliminatedAt) this._all('fx', { id: from, kind: d.kind, element: d.element, dir: d.dir }); return;
      case 'hits': if (p && this.phase === 'match' && !p.eliminatedAt) for (const h of Array.isArray(d.hits) ? d.hits : []) if (h) this._applyHit(p, h.id, h.raw, h.eventId); return;
      case 'effect': if (p && this.phase === 'match' && !p.eliminatedAt) this._queueCombat(d.eventId, () => this._effect(p, d)); return;
      case 'useItem': if (p && this.phase === 'match' && !p.eliminatedAt) this._queueCombat(d.eventId, () => this._useItem(p, d.index | 0, d.eventId)); return;
    }
  }

  _join(id, name, verified) {
    const existing = this.players.get(id);
    if (existing) {
      if (this.scoring && ['scenePhoto', 'heroSelect', 'itemPhoto', 'countdown'].includes(this.phase)) existing.left = false;
      return this._send(id, 'welcome', { id, roomId: this.roomId, host: id === this.hostId });
    }
    if (this.scoring && !this.scoring.expectedPlayerIds.has(verified?.id)) {
      return this._send(id, 'reject', { reason: '玩家不在本局參戰名單內' });
    }
    if (this.phase !== 'lobby') return this._send(id, 'reject', { reason: '遊戲已經開始，無法加入' });
    if (this.players.size >= this.rules.players.max) return this._send(id, 'reject', { reason: `房間已滿（最多 ${this.rules.players.max} 人）` });
    this._addPlayer(id, String(name || '玩家').slice(0, 12));
    if (verified) this.players.get(id).dbId = verified.id;
    if (verified?.is_host || (!this.scoring && !this.hostId)) this.hostId = id;
    this._send(id, 'welcome', { id, roomId: this.roomId, host: id === this.hostId });
    this._room();
  }

  _addPlayer(id, name, bot = false) {
    this.players.set(id, { id, name, bot, heroId: bot ? ROSTER[Math.floor(Math.random() * ROSTER.length)].id : null, ready: bot, picked: bot, scene: null, items: [], lastSeen: now(), statuses: [] });
  }
  _bots() { return [...this.players.values()].filter(p => p.bot); }
  _leave(id) {
    const p = this.players.get(id); if (!p) return;
    if (this.phase === 'lobby' || this.phase === 'result') this.players.delete(id);
    else if (this.phase === 'match') this._depart(p, 'left');
    else p.left = true;
    if (!this.scoring && id === this.hostId) this.hostId = [...this.players.values()].find(x => !x.bot && !x.left)?.id || null;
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
      this._setPhase('heroSelect', this.rules.phaseTimeouts.heroSelect);
    } else if (this.phase === 'heroSelect' && (force || ps.every(p => p.picked))) {
      for (const p of ps) { p.heroId ||= DEFAULT_CHARACTER; p.picked = true; }
      for (const b of this._bots()) { b.items = []; const it = this.items.items[Math.floor(Math.random() * this.items.items.length)]; b.items.push({ ...it, usesLeft: it.uses || 1, used: false }); }
      this._setPhase('itemPhoto', this.rules.phaseTimeouts.itemPhoto);
    } else if (this.phase === 'itemPhoto' && (force || ps.every(p => p.ready))) {
      this._setPhase('countdown', this.rules.countdownSeconds);
    }
  }

  _resetToLobby() {
    for (const [id, p] of this.players) { if (p.left) { this.players.delete(id); continue; } Object.assign(p, { ready: !!p.bot, picked: !!p.bot, scene: null, items: [], eliminatedAt: 0, hp: 0, statuses: [] }); if (!p.bot) p.heroId = null; }
    this.capsules.clear(); this._setPhase('lobby');
  }

  /* ------------------------------------------------------------ match */
  hasExpectedRoster() {
    const expected = this.scoring.expectedPlayerIds;
    const joined = new Set([...this.players.values()].filter(p => !p.left).map(p => p.dbId));
    return joined.size === expected.size && [...expected].every(id => joined.has(id));
  }

  _startMatch() {
    const ps = [...this.players.values()].filter(p => !p.left);
    if (!this.scoring) return this._beginMatch(ps);
    if (this.combatStarting || this.combatFault || !this.hasExpectedRoster()) return;
    this.combatStarting = true;
    void this.scoring.initialize(ps.map(p => p.dbId)).then(state => {
      if (this.closed) return;
      const startAt = Date.parse(state?.started_at);
      if (!Number.isFinite(startAt) || !Array.isArray(state?.players)
          || !ps.every(p => state.players.some(row => row.id === p.dbId))) {
        throw new Error('正式戰鬥初始化回傳的起始時間或玩家名單不完整');
      }
      this._beginMatch(ps, state.players, startAt);
    }).catch(error => this._scoringError(error));
  }

  _beginMatch(ps, officialPlayers, startAt = now()) {
    const R = this.rules, wa = this.worldAccess;
    this.startAt = startAt;
    this.endAt = startAt + R.matchSeconds * 1000;
    // ≤4 players → the 4 corners only; 5–6 players also use the two long-edge midpoints
    const slots = [...Array(Math.min(ps.length <= 4 ? 4 : 6, wa?.slots?.length || 6)).keys()].sort(() => Math.random() - .5);
    ps.forEach((p, i) => Object.assign(p, { slot: slots[i % slots.length], hp: R.hp, maxHp: R.hp, eliminatedAt: 0, kills: 0, damageDealt: 0, statuses: [], invulnUntil: now() + R.spawnInvulnerableSeconds * 1000, pos: wa?.slots?.[slots[i % slots.length]] || [4, 0, 20], yaw: 0, g: true, lastSeen: now(), bot: p.bot, ai: { cd: 0, skillCd: 2500 + Math.random() * 3000, wander: null } }));
    if (officialPlayers) ps.forEach(p => this._applyOfficial(p, officialPlayers.find(row => row.id === p.dbId)));
    const spots = wa?.world?.enemySpots || [];
    const n = Math.max(R.capsules.min, Math.min(R.capsules.max, ps.length * R.capsules.perPlayer));
    this.capsules.clear();
    const idx = [...spots.keys()].sort(() => Math.random() - .5).slice(0, Math.min(n, spots.length));
    idx.forEach((spot, i) => this.capsules.set('cap' + i, { id: 'cap' + i, spot, hp: R.capsules.hp, maxHp: R.capsules.hp, pos: spots[spot], respawnAt: 0, statuses: [] }));
    this._setPhase('match');
    this._all('matchStart', {
      startAt: this.startAt, endAt: this.endAt, durationMs: R.matchSeconds * 1000,
      remainingMs: Math.max(0, this.endAt - now()),
      invulnerableMs: R.spawnInvulnerableSeconds * 1000,
      players: ps.map(p => ({ id: p.id, name: p.name, heroId: p.heroId, slot: p.slot, hp: p.hp, bot: p.bot, items: p.items })),
      capsules: [...this.capsules.values()].map(c => ({ id: c.id, spot: c.spot, hp: c.hp, maxHp: c.maxHp })),
    });
  }

  _target(id) { return this.players.get(id) || this.capsules.get(id); }
  _scoringError(error) {
    if (this.closed) return;
    this.combatFault = error;
    console.error('[scoring]', error);
    this._all('scoringError', { message: '正式戰績同步失敗，已暫停入帳。' });
  }

  _queueCombat(eventId, apply) {
    if (!this.scoring) return apply();
    if (this.closed || this.combatFault || this.combatSealed || now() >= this.endAt
      || !this.scoring.validEventId(eventId) || this.combatEvents.has(eventId)) return;
    this.combatEvents.add(eventId);
    this.combatPending += 1;
    this.combatQueue = this.combatQueue.then(() => {
      if (!this.closed && !this.combatFault) return apply();
    }).catch(error => {
      if (error.code === 'PT410') {
        this._all('scoringError', { message: '已超過正式對戰期限，這筆事件未入帳。' });
      } else this._scoringError(error);
    }).finally(() => { this.combatPending -= 1; });
    return this.combatQueue;
  }

  async flushScoring() {
    this.combatSealed = true;
    await this.combatQueue;
    if (this.combatFault) throw this.combatFault;
  }

  _applyOfficial(player, row) {
    player.hp = row.hp; player.maxHp = row.max_hp;
    player.damageDealt = row.damage_dealt; player.kills = row.kills;
    player.eliminatedAt = row.eliminated_at ? Date.parse(row.eliminated_at) : 0;
    if (player.eliminatedAt) player.survivedMs = Math.max(0, player.eliminatedAt - this.startAt);
  }

  _applyHit(attacker, targetId, raw, eventId) {
    const t = this._target(targetId), at = now();
    if (this.scoring && this.phase !== 'match') return;
    if (!attacker.hp || attacker.eliminatedAt) return;
    if (!t || t === attacker || t.hp <= 0 || t.eliminatedAt) return;
    if (!(raw > 0) || raw > maxRawDamage(attacker.heroId)) return console.warn('[server] rejected hit', attacker.id, raw);
    if (attacker.pos && t.pos && Math.hypot(attacker.pos[0] - t.pos[0], attacker.pos[2] - t.pos[2]) > 14) return; // way out of range
    const dmg = resolveDamage(raw * outgoingMultiplier(attacker, at), t, at);
    if (!dmg) return;
    if (this.scoring) return this._queueCombat(eventId, () => this._persistHit(attacker, t, dmg, eventId));
    const dealt = Math.min(dmg, t.hp); // overkill does not count toward damageDealt
    t.hp = Math.max(0, t.hp - dmg); attacker.damageDealt = (attacker.damageDealt || 0) + dealt;
    this._all('hit', { from: attacker.id, to: t.id, damage: dealt, hp: t.hp });
    if (t.hp > 0) return;
    if (this.players.has(t.id)) { attacker.kills = (attacker.kills || 0) + 1; this._eliminate(t, attacker.id); }
    else this._capsuleDown(t, attacker);
  }
  async _persistHit(attacker, t, dmg, eventId) {
    if (!attacker.hp || attacker.eliminatedAt || !t.hp || t.eliminatedAt) return;
    const dealt = Math.min(dmg, t.hp);
    const result = await this.scoring.record(eventId, attacker.dbId, t.dbId ?? null,
      t.dbId ? dmg : dealt, t.dbId ? 'player' : 'capsule', t.dbId ? null : t.id);
    this._applyOfficial(attacker, result.attacker);
    if (result.victim) t.hp = result.victim.hp;
    else t.hp -= result.actual_damage;
    this._all('hit', { from: attacker.id, to: t.id, damage: result.actual_damage, hp: t.hp });
    if (result.is_kill) this._eliminate(t, attacker.id, 'hp', Date.parse(result.victim.eliminated_at));
    if (result.victim) this._applyOfficial(t, result.victim);
    else if (t.hp <= 0) await this._capsuleDown(t, attacker);
  }

  async _capsuleDown(c, by) {
    const R = this.rules.capsules;
    c.respawnAt = R.respawnSeconds ? now() + R.respawnSeconds * 1000 : 0;
    // reward (TODO 規則待定)：50% 回 15 HP，50% 得到一個隨機道具（未滿上限時）
    if (R.drop === 'healOrItem' && by && !by.eliminatedAt) {
      if (Math.random() < .5 || by.items.length >= this.rules.maxItems) {
        await this._heal(by, 15, this.scoring?.eventId(), c.id);
      }
      else { const it = this.items.items[Math.floor(Math.random() * this.items.items.length)]; by.items.push({ ...it, usesLeft: it.uses || 1, used: false }); this._all('itemUsed', { id: by.id, index: -1, item: null, items: by.items, note: `打倒膠囊，獲得 ${it.name}` }); }
    }
  }
  _depart(p, reason) {
    if (!this.scoring) return this._eliminate(p, null, reason);
    if (p.eliminatedAt || p.departurePending) return;
    p.departurePending = true;
    const eventId = this.scoring.eventId();
    return this._queueCombat(eventId, async () => {
      if (p.eliminatedAt) return;
      const result = await this.scoring.record(eventId, p.dbId, p.dbId, 0, 'departure');
      this._eliminate(p, null, reason, Date.parse(result.victim.eliminated_at));
      this._applyOfficial(p, result.victim);
    });
  }

  async _heal(p, amount, eventId, from = p.id) {
    if (this.scoring) {
      if (!Number.isInteger(amount) || amount <= 0 || !p.hp || !this.scoring.validEventId(eventId)) return;
      const result = await this.scoring.record(eventId, p.dbId, p.dbId, amount, 'heal');
      this._applyOfficial(p, result.attacker);
      this._all('hit', { from, to: p.id, damage: -result.healed, hp: p.hp });
    } else {
      p.hp = Math.min(p.maxHp, p.hp + amount);
      this._all('hit', { from, to: p.id, damage: -amount, hp: p.hp });
    }
  }

  _eliminate(p, byId, reason = 'hp', at = now()) {
    if (p.eliminatedAt) return;
    p.eliminatedAt = at; p.hp = 0; p.survivedMs = p.eliminatedAt - this.startAt;
    this._all('eliminated', { id: p.id, by: byId, at: p.survivedMs, reason });
  }
  _effect(p, d) {
    if (this.scoring && p.eliminatedAt) return;
    const at = now();
    if (d.kind === 'shield') p.statuses.push({ kind: 'shield', value: d.value ?? .5, until: at + Math.min(8000, d.ms || 3000) });
    else if (d.kind === 'heal') {
      if (this.scoring) return this._heal(p, Math.min(40, d.value || 0), d.eventId);
      p.hp = Math.min(p.maxHp, p.hp + Math.min(40, d.value || 0));
      this._all('hit', { from: p.id, to: p.id, damage: -(d.value || 0), hp: p.hp });
    }
    else if (d.kind === 'slow') for (const id of d.targets || []) { const t = this.players.get(id); if (!t || t.eliminatedAt) continue; if (t.bot) t.statuses.push({ kind: 'slow', value: d.value, until: at + d.ms }); else this._send(id, 'status', { kind: 'slow', value: d.value ?? .55, ms: Math.min(5000, d.ms || 2000) }); }
    else if (d.kind === 'seal') {
      const t = this.players.get(d.target); if (!t) return;
      const unused = t.items.map((it, i) => [it, i]).filter(([it]) => !it.used && it.usesLeft > 0);
      if (!unused.length) return this._all('sealed', { from: p.id, target: t.id, item: null });
      const [it, i] = unused[Math.floor(Math.random() * unused.length)]; t.items.splice(i, 1);
      this._all('sealed', { from: p.id, target: t.id, item: it.name, items: t.items });
    }
  }
  async _useItem(p, index, eventId) {
    if (this.scoring && (!p.hp || p.eliminatedAt)) return;
    const it = p.items[index], at = now();
    if (!it || it.usesLeft <= 0) return;
    const e = it.effect || {};
    if (e.kind === 'heal') {
      const heal = this._heal(p, e.value, eventId);
      if (this.scoring) await heal;
    }
    else if (e.kind === 'shield' || e.kind === 'damageBoost') p.statuses.push({ kind: e.kind, value: e.value, until: at + e.durationMs });
    else if (e.kind === 'speedBoost') { if (p.bot) p.statuses.push({ kind: 'speedBoost', value: e.value, until: at + e.durationMs }); else this._send(p.id, 'status', { kind: 'speedBoost', value: e.value, ms: e.durationMs }); }
    it.usesLeft--; it.used = true;
    if (it.usesLeft <= 0) p.items.splice(index, 1);
    this._all('itemUsed', { id: p.id, index, item: it.name, items: p.items });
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
      p.statuses = p.statuses.filter(s => t < s.until);
      if (!p.bot && !p.eliminatedAt && t - p.lastSeen > this.rules.disconnectGraceSeconds * 1000) this._depart(p, 'disconnected');
      if (p.bot && !p.eliminatedAt) this._botStep(p, dt, t);
    }
    for (const c of this.capsules.values()) if (c.hp <= 0 && c.respawnAt && t > c.respawnAt) { c.hp = c.maxHp; c.respawnAt = 0; }
    this._all('state', {
      remainingMs: Math.max(0, this.endAt - t),
      players: ps.map(p => ({ id: p.id, p: p.pos, yaw: p.yaw, g: p.g, hp: p.hp })),
      capsules: [...this.capsules.values()].map(c => ({ id: c.id, hp: c.hp })),
    });
    if (this.combatPending || this.combatFault) return;
    const alive = ps.filter(p => !p.eliminatedAt);
    if (alive.length === 0) this._endMatch('allOut');
    else if (alive.length === 1 && ps.length > 1) this._endMatch('lastStanding');
    else if (t >= this.endAt) this._endMatch('timeUp');
  }

  /** Very small bot AI (mock only): walk to the nearest target, attack in range, use the skill now and then. */
  _botStep(b, dt, t) {
    const wa = this.worldAccess; if (!wa) return;
    const cfg = getCharacterConfig(b.heroId), ai = b.ai;
    const targets = [...this.players.values()].filter(o => o !== b && o.hp > 0 && !o.eliminatedAt && o.pos).concat([...this.capsules.values()].filter(c => c.hp > 0));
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
      else if (cfg.skill.id !== 'void_seal') setTimeout(() => { if (!b.eliminatedAt && this.phase === 'match') this._applyHit(b, best.id, Math.round(cfg.combat.damage * 1.4)); }, 400);
      return;
    }
    if (t > ai.cd) {
      ai.cd = t + cfg.combat.attackCooldown * 2.2;
      this._all('fx', { id: b.id, kind: 'attack', dir });
      this._applyHit(b, best.id, cfg.combat.damage);
    }
  }
}
