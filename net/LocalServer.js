// 假伺服器（LocalServer）：在房主的分頁裡執行，完整模擬 C 的後端行為，讓 A 不用等後端就能測整個流程。
// 其他玩家透過 RoomBus（Supabase Realtime，跨瀏覽器／裝置）連進來；也可以加 Bot 補人數。規則來自 data/rules.json（game/rules.js）。
// C 實作正式後端時，可以把這個檔案當成「規格的可執行版本」。
import { cleanParts } from '../game/sketch.js';
import { BUILDING_REACH, buildingRect, isDestructible, maxHpOf, heightOf, distToRect } from '../game/buildingRules.js';
import { ELEMENT_INFO, colorToElement, PROP_TYPES, PROP_KINDS, PROP_COUNT, PICKUP_RANGE_SERVER, THROW_SPEED, THROW_DAMAGE_MUL } from '../game/propTypes.js';
import { ROSTER, getCharacterConfig, DEFAULT_CHARACTER, CHARACTERS } from '../characters/config/characterConfig.js';
import { resolveDamage, outgoingMultiplier, maxRawDamage, matchItem, rankPlayers } from '../game/rules.js';
import { DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { SHOP_KINDS, SHOP_RANGE_SERVER, SHOP_COOLDOWN_MS, pickShops } from '../game/shops.js';
import { BACK, generateBackrooms } from '../game/backrooms.js';
import { mergeSceneSpecs } from '../game/recognition.js';
import { RoomBus } from './RoomBus.js';

const now = () => Date.now();
const cleanLabel = v => String(v ?? '').replace(/[<>&"'`]/g, '').trim().slice(0, 12) || '神秘物品';
const cleanImg = v => (typeof v === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= 120000 ? v : null);
const cleanColor = v => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : '#c9b458');
const CAR_HP = 120, CAR_ENTER_RANGE = 4.5, CAR_RESPAWN_MS = 25000, CAR_RAM_SPEED = 5, CAR_RAM_RANGE = 2, CAR_RAM_DAMAGE = 25, CAR_RAM_SELF = 10;   // 車子：3 輛、撞人 25 傷害、自己掉 10 血
const PHOTO_RESPAWN_MS = 20000, REFILL_MS = 15000;   // 拍照道具被用掉後 20 秒在別處重新出現；一般道具每 15 秒補齊
const TEMPLATE_NAMES = ['night_market', 'city', 'park'];
const BOT_NAMES = ['小藍 Bot', '阿紫 Bot', '小橘 Bot', '阿綠 Bot', '小黑 Bot'];

export class LocalServer {
  constructor(roomId, { rules, items, template, seed }) {
    this.roomId = roomId; this.rules = rules; this.items = items; this.template = template; this.fixedSeed = seed;
    this.ch = new RoomBus(roomId); // 跨瀏覽器：Supabase Realtime；離線時退回 BroadcastChannel
    this.ready = this.ch.ready;
    this.ch.onmessage = e => { const m = e.data; if (m?.to === 'server') this._handle(m.from, m.t, m.d || {}); };
    this.players = new Map(); this.capsules = new Map(); this.hostId = null;
    this.phase = 'lobby'; this.deadline = 0; this.world = null; this.seq = 0;
    this._loop = setInterval(() => this._tick(), 1000 / (rules.netTickHz || 15));
  }
  /** Host page passes the generated world so bots / capsules can move & spawn on it. */
  attachWorld({ world, valid, ground, slots }) { this.worldAccess = { world, valid, ground, slots }; }
  close() { clearInterval(this._loop); this.ch.close(); }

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
      case 'ping': this._send(from, 'pong', { ts: d.ts }); return; // 延遲小工具：原封不動回給對方
      case 'join': {
        if (p) return this._send(from, 'welcome', { id: from, roomId: this.roomId, host });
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
        // 已拿掉「上傳場景照片」步驟：所有人固定用霓虹夜市地圖，直接進入選角色。
        // （想恢復：把下面兩行換回 for (const b of this._bots()) b.scene = …；return this._setPhase('scenePhoto', …)）
        this.phase = 'scenePhoto';
        return this._advance(true);
      case 'scenePhoto': if (p && this.phase === 'scenePhoto' && d.spec) { p.scene = d.spec; this._room(); this._advance(); } return;
      case 'pickHero':
        if (p && this.phase === 'heroSelect' && CHARACTERS[d.heroId]) {
          if (!this.rules.allowDuplicateHeroes && [...this.players.values()].some(o => o !== p && o.heroId === d.heroId)) return this._send(from, 'reject', { reason: '這個角色已被選走' });
          p.heroId = d.heroId; p.picked = true; this._room(); this._advance();
        }
        return;
      case 'itemPhoto':
        if (!p || this.phase !== 'itemPhoto') return;
        if (!host) return this._send(from, 'reject', { reason: '只有房主可以拍道具' });
        if (p.items.length >= this.rules.maxItems) return this._send(from, 'reject', { reason: `每人最多 ${this.rules.maxItems} 個道具` });
        if (d.photo) { // 拍照 AI 辨識的物品（名稱＋顏色）：對戰開始時會變成地圖上隨機掉落的道具
          const label = cleanLabel(d.photo.label), color = cleanColor(d.photo.color);
          p.items.push({ id: 'photo', name: label, icon: '📦', desc: '對戰時會隨機掉在地圖上，撿起來當武器', photo: { label, color, parts: cleanParts(d.photo.parts), img: cleanImg(d.photo.img) }, usesLeft: 1, used: false, source: { colors: [d.photo.element || color] } });
        } else { const it = matchItem(d, this.items, { fallback: this.rules.fallbackItemWhenUnrecognized }); if (!it) return this._send(from, 'reject', { reason: '辨識不到對應道具，請重拍' }); p.items.push({ ...it, usesLeft: it.uses || 1, used: false, source: { colors: d.colors, features: d.features } }); }
        return this._room();
      case 'removeItem': if (p && host && this.phase === 'itemPhoto') { p.items.splice(d.index | 0, 1); p.ready = false; this._room(); } return;
      case 'ready': if (p && host && this.phase === 'itemPhoto') { p.ready = d.ready !== false; this._room(); this._advance(); } return;
      case 'backToLobby': if (host && this.phase === 'result') this._resetToLobby(); return;
      case 'input': if (p && this.phase === 'match' && !p.eliminatedAt) { p.pos = d.p; p.yaw = d.yaw; p.g = d.g; } return;
      case 'attack': if (p && this.phase === 'match' && !p.eliminatedAt) this._all('fx', { id: from, kind: d.kind, element: d.element, dir: d.dir }); return;
      case 'hits': if (p && this.phase === 'match' && !p.eliminatedAt) for (const h of d.hits || []) this._applyHit(p, h.id, h.raw); return;
      case 'effect': if (p && this.phase === 'match' && !p.eliminatedAt) this._effect(p, d); return;
      case 'pickup': if (p && this.phase === 'match' && !p.eliminatedAt) this._pickup(p, d.id); return;
      case 'throw': if (p && this.phase === 'match' && !p.eliminatedAt) this._throw(p, d); return;
      case 'useProp': if (p && this.phase === 'match' && !p.eliminatedAt) this._useProp(p); return;
      case 'drop': if (p && this.phase === 'match') this._dropProp(p); return;
      case 'shopSpin': if (p && this.phase === 'match' && !p.eliminatedAt) this._shopSpin(p, d.id); return;
      case 'backEnter': if (p && this.phase === 'match' && !p.eliminatedAt) this._backEnter(p, d.id); return;
      case 'enterCar': if (p && this.phase === 'match' && !p.eliminatedAt) this._enterCar(p, d.id); return;
      case 'exitCar': if (p && this.phase === 'match') this._exitCar(p); return;
      case 'propSwing': if (p && this.phase === 'match' && !p.eliminatedAt) this._propSwing(p, d); return;
      case 'useItem': if (p && this.phase === 'match' && !p.eliminatedAt) this._useItem(p, d.index | 0); return;
    }
  }

  _addPlayer(id, name, bot = false) {
    this.players.set(id, { id, name, bot, heroId: bot ? ROSTER[Math.floor(Math.random() * ROSTER.length)].id : null, ready: bot, picked: bot, scene: null, items: [], lastSeen: now(), statuses: [] });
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
      for (const p of ps) p.scene ||= structuredClone(DEFAULT_TEMPLATES[this.template] || DEFAULT_TEMPLATES.night_market);
      // 地圖＝3 個地方接在一起（夜市、城市、公園）；房間挑到的那張排在最前面（出生區），其餘依序接在後面
      const order = ['night_market', 'city', 'park'], first = Math.max(0, order.indexOf(this.template));
      this._regionSpecs = [0, 1, 2].map(i => structuredClone(DEFAULT_TEMPLATES[order[(first + i) % 3]]));
      for (const sp of this._regionSpecs) { sp.objects = (sp.objects || []).filter(o => o.type !== 'van'); sp.strict = true; }   // 地圖上不放不能動的貨車：車子全部是可以開的（數量＝人數−1）
      this.seed = Number.isFinite(this.fixedSeed) ? this.fixedSeed : Math.floor(Math.random() * 1e9);
      this.specs = this._regionSpecs || mergeSceneSpecs(ps.map(p => p.scene), 3);
      this._all('scene', { specs: this.specs, seed: this.seed });
      this._setPhase('heroSelect', this.rules.phaseTimeouts.heroSelect);
    } else if (this.phase === 'heroSelect' && (force || ps.every(p => p.picked))) {
      for (const p of ps) { p.heroId ||= DEFAULT_CHARACTER; p.picked = true; }
      for (const b of this._bots()) { b.items = []; const it = this.items.items[Math.floor(Math.random() * this.items.items.length)]; b.items.push({ ...it, usesLeft: it.uses || 1, used: false }); }
      this._setPhase('itemPhoto', this.rules.phaseTimeouts.itemPhoto);
    } else if (this.phase === 'itemPhoto' && (force || (ps.find(p => p.id === this.hostId) || { ready: true }).ready)) {
      this._setPhase('countdown', this.rules.countdownSeconds);
    }
  }

  _resetToLobby() {
    for (const [id, p] of this.players) { if (p.left) { this.players.delete(id); continue; } Object.assign(p, { ready: !!p.bot, picked: !!p.bot, scene: null, items: [], eliminatedAt: 0, hp: 0, statuses: [] }); if (!p.bot) p.heroId = null; }
    this.capsules.clear(); this._setPhase('lobby');
  }

  /* ------------------------------------------------------------ match */
  _startMatch() {
    const R = this.rules, wa = this.worldAccess, ps = [...this.players.values()].filter(p => !p.left);
    // 每個人拍的物品 → 對戰時隨機掉落在地圖上的道具；道具欄清空（不再有治療／護盾／加速）
    this._photoDrops = ps.flatMap(p => (p.items || []).map(it => ({ label: cleanLabel(it.photo?.label || it.name), color: cleanColor(it.photo?.color || '#c9b458'), parts: it.photo?.parts || null, img: it.photo?.img || null, el: colorToElement(cleanColor(it.photo?.color || '#c9b458')) })));
    for (const p of ps) p.items = [];
    // ≤4 players → the 4 corners only; 5–6 players also use the two long-edge midpoints
    const slots = [...Array(Math.min(ps.length <= 4 ? 4 : 6, wa?.slots?.length || 6)).keys()].sort(() => Math.random() - .5);
    ps.forEach((p, i) => Object.assign(p, { slot: slots[i % slots.length], hp: R.hp, maxHp: R.hp, eliminatedAt: 0, kills: 0, damageDealt: 0, statuses: [], shield: null, deaths: 0, out: false, respawnAt: 0, invulnUntil: now() + R.spawnInvulnerableSeconds * 1000, pos: wa?.slots?.[slots[i % slots.length]] || [4, 0, 20], yaw: 0, g: true, lastSeen: now(), bot: p.bot, ai: { cd: 0, skillCd: 2500 + Math.random() * 3000, wander: null } }));
    const spots = wa?.world?.enemySpots || [];
    const n = Math.max(R.capsules.min, Math.min(R.capsules.max, ps.length * R.capsules.perPlayer));
    this.capsules.clear();
    const idx = [...spots.keys()].sort(() => Math.random() - .5).slice(0, Math.min(n, spots.length));
    idx.forEach((spot, i) => this.capsules.set('cap' + i, { id: 'cap' + i, spot, hp: R.capsules.hp, maxHp: R.capsules.hp, pos: spots[spot], respawnAt: 0, statuses: [] }));
    this.startAt = now(); this.endAt = this.startAt + R.matchSeconds * 1000;
    this._setPhase('match');
    this._all('matchStart', {
      startAt: this.startAt, durationMs: R.matchSeconds * 1000, invulnerableMs: R.spawnInvulnerableSeconds * 1000,
      players: ps.map(p => ({ id: p.id, name: p.name, heroId: p.heroId, slot: p.slot, hp: p.hp, bot: p.bot, items: p.items })),
      capsules: [...this.capsules.values()].map(c => ({ id: c.id, spot: c.spot, hp: c.hp, maxHp: c.maxHp })),
    });
    this._spawnProps();
  }

  /* ------------------------------------------------------------ 可撿起的場景道具（椅子、木箱、拍照物品…） */
  _propsPayload() { return { props: (this.props || []).map(o => ({ id: o.id, kind: o.kind, pos: o.pos, held: o.held, dur: o.dur, fly: !!o.fly, v: o.fly ? o.v : undefined, label: o.label, color: o.color, el: o.el })) }; }
  _sendProps() { this._all('props', this._propsPayload()); }
  _randomSpot(wa, others, minDist = 5) {
    const { width, depth } = wa.world.worldSize;
    for (let tries = 0; tries < 300; tries++) {
      const x = 4 + Math.random() * (width - 8), z = 4 + Math.random() * (depth - 8);
      if (wa.valid(x, z, .7) && !others.some(o => Math.hypot(o.pos[0] - x, o.pos[2] - z) < minDist)) return [x, wa.ground(x, z), z];
    }
    return null;
  }
  _spawnProps() {
    this.props = []; this.flying = []; this._propSeq = 0; this._respawnQ = []; this._nextRefill = now() + REFILL_MS;
    this.buildings = new Map((this.worldAccess?.world?.objects || []).filter(isDestructible).map(b => [b.id, { id: b.id, hp: maxHpOf(b), max: maxHpOf(b), rect: buildingRect(b), height: heightOf(b) }]));
    for (const p of this.players.values()) p.held = null;
    const wa = this.worldAccess; if (!wa?.world?.worldSize) return this._sendProps();
    const propCount = PROP_COUNT * Math.max(1, this.worldAccess.world.regions?.length || 1);   // 地圖越大（連接的區域越多），道具越多
    this._propCount = propCount;
    for (let i = 0; this.props.length < propCount && i < 120; i++) {
      const pos = this._randomSpot(wa, this.props); if (!pos) break;
      const kind = PROP_KINDS[this.props.length % PROP_KINDS.length];
      this.props.push({ id: this._newPropId(), kind, pos, held: null, dur: PROP_TYPES[kind].uses });
    }
    for (const d of this._photoDrops || []) { // 拍照物品：隨機掉落
      const pos = this._randomSpot(wa, this.props, 3); if (!pos) continue;
      this.props.push({ id: this._newPropId(), kind: 'photo', label: d.label, color: d.color, el: d.el, parts: d.parts, img: d.img, pos, held: null, dur: PROP_TYPES.photo.uses });
    }
    this._spawnCars(); this._spawnShops();
    this._photoPool = this._photoDrops; this._photoDrops = [];
    this._sendProps();
    const art = {}; for (const o of this.props) if (o.img) art[o.id] = { img: o.img }; else if (o.parts) art[o.id] = o.parts;   // 圖案只在開始時送一次（不放進每次更新，太大）
    this._all('propArt', { art });
  }
  /* ------------------------------------------------------------ 路邊店家（輪盤）與後室 */
  _spawnShops() {
    this.shops = new Map(); this._shopCd = new Map(); this._back = null;
    for (const p of this.players.values()) p.inBack = null;
    const wa = this.worldAccess; if (!wa?.world?.worldSize) return;
    for (const sh of pickShops(wa.world, wa.valid)) this.shops.set(sh.id, sh);
    this._all('shops', { shops: [...this.shops.values()] });
  }
  _nearShop(p, id) {
    const sh = this.shops?.get(id); if (!sh || !p.pos || p.car || p.inBack) return null;
    return Math.hypot(sh.door[0] - p.pos[0], sh.door[1] - p.pos[2]) <= SHOP_RANGE_SERVER ? sh : null;
  }
  /** 轉輪盤：結果由伺服器抽，動畫播完（3 秒）才生效；每家店每人 60 秒才能再轉一次 */
  _shopSpin(p, id) {
    const sh = this._nearShop(p, id), kind = sh && SHOP_KINDS[sh.kind]; if (!kind || !kind.slices.length) return;
    const key = p.id + '|' + id, t = now(), until = this._shopCd.get(key) || 0;
    if (t < until) return this._send(p.id, 'reject', { reason: `這家店剛吃過了，${Math.ceil((until - t) / 1000)} 秒後再來` });
    this._shopCd.set(key, t + SHOP_COOLDOWN_MS);
    const idx = Math.floor(Math.random() * kind.slices.length), sl = kind.slices[idx];
    this._send(p.id, 'shopResult', { id, idx, ms: 3200, name: sl.name, text: sl.text });
    setTimeout(() => { if (this.phase === 'match' && !p.eliminatedAt && sl.fx) this._applyShopFx(p, sl.fx); }, 3300);
  }
  _applyShopFx(p, fx) {
    const t = now();
    if (fx.heal) { const before = p.hp; p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * fx.heal)); this._all('hit', { from: p.id, to: p.id, damage: -(p.hp - before), hp: p.hp }); }
    if (fx.shield) p.shield = { hp: Math.round(p.maxHp * fx.shield), until: t + 10000 };
    if (fx.dmg) p.statuses.push({ kind: 'damageBoost', value: fx.dmg[0], until: t + fx.dmg[1] });
    if (fx.speed && !p.bot) this._send(p.id, 'status', { kind: 'speedBoost', value: fx.speed[0], ms: fx.speed[1] });
  }
  /** 推開洗衣店的門：被傳進後室（黃色迷宮），要在 90 秒內找到出口，怪物追到你會受重傷 */
  _backEnter(p, id) {
    const sh = this._nearShop(p, id); if (!sh || sh.kind !== 'backrooms') return;
    if (!this._back) { const seed = Math.floor(Math.random() * 1e9), L = generateBackrooms(seed); this._back = { seed, L, occ: new Set(), mons: L.monsterCells.map((c, i) => ({ id: 'mon' + i, x: c[0], z: c[1], yaw: 0, hitAt: new Map(), goal: null })) }; }
    this._dropProp(p);
    p.inBack = { since: now(), ret: [sh.door[0], p.pos[1], sh.door[1]], hitAt: new Map() }; this._back.occ.add(p.id);
    const sp = this._back.L.entrance; p.pos = [sp[0], 0, sp[1]];
    this._send(p.id, 'backEnter', { seed: this._back.seed, spawn: [sp[0], 0, sp[1]], ms: BACK.MS });
  }
  _backLeave(p, why) {   // why: 'exit' 找到出口（有獎勵）｜'timeout' 超時被送回｜'dead' 被打死
    const b = this._back; if (!p.inBack || !b) return;
    const ret = p.inBack.ret; p.inBack = null; b.occ.delete(p.id);
    if (why !== 'dead') p.pos = [...ret];
    let reward = null;
    if (why === 'exit') {
      p.hp = p.maxHp; this._all('hit', { from: p.id, to: p.id, damage: -1, hp: p.hp });
      const pool = this._photoPool || [], d = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
      const o = d ? { id: this._newPropId(), kind: 'photo', label: d.label, color: d.color, el: d.el, parts: d.parts, img: d.img, pos: [...ret], held: null, dur: PROP_TYPES.photo.uses } : { id: this._newPropId(), kind: PROP_KINDS[Math.floor(Math.random() * PROP_KINDS.length)], pos: [...ret], held: null, dur: 3 };
      if (d) this._all('propArt', { art: { [o.id]: o.img ? { img: o.img } : o.parts || null } });
      o.held = p.id; p.held = o.id; this.props.push(o); this._sendProps(); reward = o.label || '稀有道具';
    }
    this._send(p.id, 'backExit', { why, ret: why === 'dead' ? null : ret, reward });
    if (!b.occ.size) this._back = null;   // 沒人了：怪物收掉，下次進去是新的迷宮
  }
  _stepBack(dt, t) {
    const b = this._back; if (!b) return;
    const occ = [...b.occ].map(id => this.players.get(id)).filter(p => p && p.inBack && !p.eliminatedAt && p.pos);
    for (const p of occ) {
      if (t - p.inBack.since > BACK.MS) { this._backLeave(p, 'timeout'); continue; }
      if (Math.hypot(p.pos[0] - b.L.exit[0], p.pos[2] - b.L.exit[1]) < 1.8) this._backLeave(p, 'exit');
    }
    if (!this._back) return;
    const still = occ.filter(p => p.inBack);
    for (const m of b.mons) {
      let tgt = null, bd = 16; for (const p of still) { const d = Math.hypot(p.pos[0] - m.x, p.pos[2] - m.z); if (d < bd) { bd = d; tgt = p; } }
      let wp = null, sp = 2.4;
      if (tgt) { wp = b.L.nextWaypoint(m.x, m.z, tgt.pos[0], tgt.pos[2]); sp = 3.4; }
      else {   // 沒看到人：在迷宮裡亂逛
        if (!m.goal || Math.hypot(m.goal[0] - m.x, m.goal[1] - m.z) < .5) { const [i, j] = b.L.cellOf(m.x, m.z), n = b.L.nbrs(i, j); const c = n[Math.floor(Math.random() * n.length)] || [i, j]; m.goal = b.L.center(c[0], c[1]); }
        wp = m.goal;
      }
      if (wp) { const dx = wp[0] - m.x, dz = wp[1] - m.z, l = Math.hypot(dx, dz) || 1, st = Math.min(l, sp * dt); m.x += dx / l * st; m.z += dz / l * st; m.yaw = Math.atan2(dx, dz); }
      for (const p of still) {   // 追到就打：每次 50 傷害，同一個人 1.2 秒才會再被打（被打死＝一般死亡，10 秒後復活）
        if (p.invulnUntil > t || Math.hypot(p.pos[0] - m.x, p.pos[2] - m.z) > 1.3 || t - (m.hitAt.get(p.id) || 0) < 1200) continue;
        m.hitAt.set(p.id, t); p.hp = Math.max(0, p.hp - 50); this._all('hit', { from: m.id, to: p.id, damage: 50, hp: p.hp });
        if (p.hp <= 0) this._eliminate(p, null, 'hp');
      }
    }
  }
  /* ------------------------------------------------------------ 車子：上車後角色移動變成車速，撞人造成傷害，車子有血量 */
  _spawnCars() {
    this.cars = new Map(); this._carSeq = 0; this._carQ = [];
    for (const p of this.players.values()) p.car = null;
    const wa = this.worldAccess; if (!wa?.world?.worldSize) return this._sendCars();
    const others = [...this.props];
    const nCars = Math.max(1, [...this.players.values()].filter(p => !p.left).length - 1);   // 車子數量＝參與人數 − 1
    this._carTarget = nCars;
    for (let i = 0; i <= nCars; i++) { const pos = this._randomSpot(wa, others, 8); if (!pos) break; others.push({ pos }); this._addCar(pos, Math.random() * Math.PI * 2, i === nCars ? 'scooter' : 'car'); }   // 最後多一台機車
    this._sendCars();
  }
  _addCar(pos, yaw, kind = 'car') { const id = 'car' + (this._carSeq++); this.cars.set(id, { id, kind, pos, yaw, hp: CAR_HP, max: CAR_HP, driver: null, ramAt: new Map(), last: null }); }
  _sendCars() { this._all('cars', { cars: [...(this.cars || []).values()].map(c => ({ id: c.id, kind: c.kind, pos: c.pos, yaw: c.yaw, d: c.driver, hp: c.hp, max: c.max })) }); }
  _enterCar(p, id) {
    const c = this.cars?.get(id); if (!c || c.driver || p.car || !p.pos) return;
    if (Math.hypot(c.pos[0] - p.pos[0], c.pos[2] - p.pos[2]) > CAR_ENTER_RANGE) return;
    this._dropProp(p); c.driver = p.id; p.car = c.id; c.last = null; this._sendCars();
  }
  _exitCar(p) {
    const c = this.cars?.get(p.car); p.car = null; if (!c) return;
    c.driver = null; if (p.pos) { c.pos = [p.pos[0], p.pos[1], p.pos[2]]; c.yaw = p.yaw || 0; }
    this._sendCars();
  }
  _carWreck(c) {
    const p = this.players.get(c.driver); if (p) p.car = null;
    this.cars.delete(c.id); this._carQ.push({ at: now() + CAR_RESPAWN_MS, kind: c.kind });
    this._all('carWreck', { id: c.id, pos: c.pos, d: c.driver }); this._sendCars();
  }
  /** 每個 tick：開車的人，車跟著人走；速度夠快撞到人就造成傷害（車子也會受損）；被打爆的車過一陣子重新出現 */
  _stepCars(t) {
    if (!this.cars) return;
    for (const c of [...this.cars.values()]) {
      const d = c.driver && this.players.get(c.driver);
      if (!d || d.eliminatedAt || !d.pos) continue;
      const prev = c.last; c.pos = [d.pos[0], d.pos[1], d.pos[2]]; c.yaw = d.yaw || 0; c.last = { x: d.pos[0], z: d.pos[2], t };
      const speed = prev ? Math.hypot(d.pos[0] - prev.x, d.pos[2] - prev.z) / Math.max(.02, (t - prev.t) / 1000) : 0;
      if (speed < CAR_RAM_SPEED) continue;
      for (const x of this.players.values()) {
        if (x === d || x.hp <= 0 || x.eliminatedAt || !x.pos || Math.hypot(x.pos[0] - d.pos[0], x.pos[2] - d.pos[2]) > (c.kind === 'scooter' ? 1.5 : CAR_RAM_RANGE)) continue;
        if (t - (c.ramAt.get(x.id) || 0) < 900) continue;
        c.ramAt.set(x.id, t); this._applyHit(d, x.id, Math.min(CAR_RAM_DAMAGE, maxRawDamage(d.heroId)));
        if (c.hp > 0 && (c.hp -= CAR_RAM_SELF) <= 0) { this._carWreck(c); break; }
        this._sendCars();
      }
    }
    if (this._carQ?.length && t >= this._carQ[0].at && this.worldAccess?.world?.worldSize) {
      const pos = this._randomSpot(this.worldAccess, [...this.cars.values(), ...this.props], 8);
      if (pos) { const q = this._carQ.shift(); this._addCar(pos, Math.random() * Math.PI * 2, q.kind); this._sendCars(); } else this._carQ[0].at = t + 3000;
    }
  }
  _newPropId() { return 'prop' + (this._propSeq++); }
  /** 道具用完／壞掉／飛出去落地：移除。拍照道具過一陣子會在地圖別處重新出現（PHOTO_RESPAWN_MS）。 */
  _removeProp(o) {
    this.props = this.props.filter(q => q !== o);
    if (o.kind === 'photo') this._respawnQ.push({ at: now() + PHOTO_RESPAWN_MS, d: { label: o.label, color: o.color, el: o.el, parts: o.parts, img: o.img } });
  }
  /** 每個 tick 呼叫：拍照道具到時間就重新刷新；一般道具定期補到固定數量。有變動才通知。 */
  _refreshProps(t) {
    const wa = this.worldAccess; if (!wa?.world?.worldSize) return;
    let added = 0;
    for (const e of [...this._respawnQ]) {
      if (t < e.at) continue;
      this._respawnQ.splice(this._respawnQ.indexOf(e), 1);
      const pos = this._randomSpot(wa, this.props, 3); if (!pos) { this._respawnQ.push({ ...e, at: t + 3000 }); continue; }
      const o = { id: this._newPropId(), kind: 'photo', ...e.d, pos, held: null, dur: PROP_TYPES.photo.uses };
      this.props.push(o); added++;
      this._all('propArt', { art: { [o.id]: o.img ? { img: o.img } : o.parts || null } });
    }
    if (t >= this._nextRefill) {
      this._nextRefill = t + REFILL_MS;
      const generic = () => this.props.filter(q => q.kind !== 'photo').length;
      for (let i = 0; generic() < (this._propCount || PROP_COUNT) && i < 30; i++) {
        const pos = this._randomSpot(wa, this.props); if (!pos) break;
        const kind = PROP_KINDS[Math.floor(Math.random() * PROP_KINDS.length)];
        this.props.push({ id: this._newPropId(), kind, pos, held: null, dur: PROP_TYPES[kind].uses }); added++;
      }
    }
    if (added) { this._sendProps(); this._all('propsRefreshed', { n: added }); }
  }
  _heroDamage(p) { return (CHARACTERS[p.heroId] ? getCharacterConfig(p.heroId) : null)?.combat?.damage ?? 20; }
  _damageBuilding(b, dmg, byId) {
    b.hp = Math.max(0, b.hp - dmg);
    this._all('building', { id: b.id, hp: b.hp, max: b.max, by: byId });
  }
  /** 道具揮到建築／路燈：伺服器自己算傷害（不信任客戶端的數字），並檢查距離。 */
  _hitBuildings(p, prop, ids) {
    if (!Array.isArray(ids) || !p.pos || !this.buildings) return;
    const type = PROP_TYPES[prop.kind], dmg = Math.round(this._heroDamage(p) * type.damageMul);
    for (const id of ids.slice(0, 3)) {
      const b = this.buildings.get(id);
      if (!b || b.hp <= 0 || distToRect(b.rect, p.pos[0], p.pos[2]) > type.range + BUILDING_REACH) continue;
      this._damageBuilding(b, dmg, p.id);
    }
  }
  _pickup(p, id) {
    if (p.held || p.car) return;
    const o = (this.props || []).find(q => q.id === id);
    if (!o || o.held || o.fly || !p.pos) return;
    if (Math.hypot(o.pos[0] - p.pos[0], o.pos[2] - p.pos[2]) > PICKUP_RANGE_SERVER) return;
    o.held = p.id; p.held = o.id; this._sendProps();
  }
  _dropProp(p) {
    const o = (this.props || []).find(q => q.id === p.held);
    p.held = null; if (!o) return;
    o.held = null; if (p.pos) o.pos = [p.pos[0], p.pos[1], p.pos[2]];
    this._sendProps();
  }
  _propSwing(p, d = {}) {
    const o = (this.props || []).find(q => q.id === p.held); if (!o) return;
    this._hitBuildings(p, o, d.b);
    if (--o.dur <= 0) { this._removeProp(o); p.held = null; }
    this._sendProps();
  }
  /** 丟出手上的道具：飛行、命中判定都在伺服器算；打到人／建築造成傷害，落地或撞牆就消失（一次性） */
  _throw(p, d = {}) {
    const o = (this.props || []).find(q => q.id === p.held); if (!o || !p.pos) return;
    let dx = +d.dir?.[0] || 0, dz = +d.dir?.[2] || 0; const l = Math.hypot(dx, dz);
    if (l < .01) { dx = Math.sin(p.yaw || 0); dz = Math.cos(p.yaw || 0); } else { dx /= l; dz /= l; }
    o.held = null; p.held = null; o.fly = true; o.v = [dx * THROW_SPEED, 2.5, dz * THROW_SPEED];
    o.pos = [p.pos[0] + dx * .9, p.pos[1] + 1.7, p.pos[2] + dz * .9];
    (this.flying ||= []).push({ o, from: p, v: [dx * THROW_SPEED, 2.5, dz * THROW_SPEED], ttl: 1.6 });
    this._sendProps();
  }
  _stepFlying(dt) {
    if (!this.flying?.length) return;
    const wa = this.worldAccess, keep = [];
    for (const f of this.flying) {
      const o = f.o; f.v[1] -= 9.8 * dt; f.ttl -= dt;
      o.pos = [o.pos[0] + f.v[0] * dt, o.pos[1] + f.v[1] * dt, o.pos[2] + f.v[2] * dt];
      const [x, y, z] = o.pos, dmg = Math.round(this._heroDamage(f.from) * PROP_TYPES[o.kind].damageMul * THROW_DAMAGE_MUL);
      let done = f.ttl <= 0;
      for (const t of [...this.players.values(), ...this.capsules.values()]) { // 打到人（或膠囊靶）
        if (done) break;
        if (t === f.from || !(t.hp > 0) || t.eliminatedAt || !t.pos) continue;
        if (Math.hypot(t.pos[0] - x, t.pos[2] - z) < .9 && y - t.pos[1] > -.3 && y - t.pos[1] < 2.3) { this._applyHit(f.from, t.id, dmg); done = true; }
      }
      if (!done) for (const b of this.buildings?.values() || []) { // 打到建築／路燈
        if (b.hp > 0 && x > b.rect[0] - .3 && x < b.rect[2] + .3 && z > b.rect[1] - .3 && z < b.rect[3] + .3 && y < b.height) { this._damageBuilding(b, dmg, f.from.id); done = true; break; }
      }
      if (!done && wa && (y <= wa.ground(x, z) + .2 || !wa.valid(x, z, .1))) done = true; // 落地、撞牆
      if (done) this._removeProp(o); else keep.push(f);
    }
    if (keep.length !== this.flying.length) this._sendProps();   // 只有「飛完了」才通知；飛行中不再每一格都廣播（省網路）
    this.flying = keep;
  }

  /** 拿著拍照道具按「使用」：依照片主色的屬性套用效果，道具用完就消失 */
  _useProp(p) {
    const o = (this.props || []).find(q => q.id === p.held); if (!o || o.kind !== 'photo' || !p.pos) return;
    const el = ELEMENT_INFO[o.el] ? o.el : '通用', info = ELEMENT_INFO[el], at = now();
    const foes = [...this.players.values()].filter(x => x !== p && x.hp > 0 && !x.eliminatedAt && x.pos && Math.hypot(x.pos[0] - p.pos[0], x.pos[2] - p.pos[2]) <= 12)
      .sort((a, b) => Math.hypot(a.pos[0] - p.pos[0], a.pos[2] - p.pos[2]) - Math.hypot(b.pos[0] - p.pos[0], b.pos[2] - p.pos[2]));
    const near = foes[0] || null; let target = null, text = info.text, fxEl = el, fxName = info.name;
    const heal = frac => { const v = Math.round(p.maxHp * frac), before = p.hp; p.hp = Math.min(p.maxHp, p.hp + v); this._all('hit', { from: p.id, to: p.id, damage: -(p.hp - before), hp: p.hp }); };
    switch (el) {
      case '金': p.statuses.push({ kind: 'pierce', value: .4, until: at + 8000 }); break;
      case '木': heal(.3); break;
      case '水': p.shield = { hp: Math.round(p.maxHp * .35), until: at + 10000 }; break;
      case '火': p.statuses.push({ kind: 'damageBoost', value: 1.5, until: at + 8000 }); break;
      case '土': if (near) { target = near.id; if (near.bot) near.statuses.push({ kind: 'slow', value: .6, until: at + 5000 }); else this._send(near.id, 'status', { kind: 'slow', value: .6, ms: 5000 }); } else text += '（附近沒有敵人）'; break;
      case '雷': if (near) { target = near.id; this._applyHit(p, near.id, Math.round(this._heroDamage(p) * 1.8)); } else text += '（附近沒有敵人）'; break;
      case '光': {   // 偷走最近、且頭上舉著道具的敵人的道具
        const vic = foes.find(x => x.held && (this.props || []).some(q => q.id === x.held));
        if (!vic) { this._all('propUsed', { id: p.id, el, name: info.name, text: info.text + '（附近沒有人舉著道具，寶物保留）', target: null, keep: true }); return; }
        const st = this.props.find(q => q.id === vic.held); target = vic.id; text = `偷走了 ${vic.name || '對手'} 的${st.label || '道具'}！`;
        vic.held = null; p.held = null; this._removeProp(o);
        st.held = p.id; p.held = st.id; break;
      }
      case '暗': if (near) { target = near.id; if (!near.bot) this._send(near.id, 'blind', { ms: 5000 }); } else text += '（附近沒有敵人）'; break;
      default: {   // 無屬性：隨機炸彈或黑幕
        if (Math.random() < .5) {   // 炸彈：6 公尺內所有敵人受到爆炸傷害
          fxEl = '火'; fxName = '炸彈'; const hit = foes.filter(x => Math.hypot(x.pos[0] - p.pos[0], x.pos[2] - p.pos[2]) <= 6);
          for (const x of hit) this._applyHit(p, x.id, Math.round(this._heroDamage(p) * 1.5));
          text = hit.length ? `炸彈爆炸！炸到 ${hit.length} 人` : '炸彈爆炸了…但附近沒有人';
        } else {   // 黑幕：12 公尺內所有敵人視野變暗 5 秒
          fxEl = '暗'; fxName = '黑幕'; for (const x of foes) if (!x.bot) this._send(x.id, 'blind', { ms: 5000 });
          text = foes.length ? `黑幕籠罩！${foes.length} 人視野變暗 5 秒` : '黑幕展開了…但附近沒有人';
        }
      }
    }
    if (el !== '光') { p.held = null; this._removeProp(o); }
    this._all('propUsed', { id: p.id, el: fxEl, name: fxName, text, target });
    this._sendProps();
  }
  _target(id) { return this.players.get(id) || this.capsules.get(id); }
  _applyHit(attacker, targetId, raw) {
    const t = this._target(targetId), at = now();
    if (!t || t === attacker || t.hp <= 0 || t.eliminatedAt) return;
    if (!!attacker.inBack !== !!t.inBack) return;   // 後室裡外互相打不到
    if (!(raw > 0) || raw > maxRawDamage(attacker.heroId)) return console.warn('[server] rejected hit', attacker.id, raw);
    if (attacker.pos && t.pos && Math.hypot(attacker.pos[0] - t.pos[0], attacker.pos[2] - t.pos[2]) > 14) return; // way out of range
    let dmg = resolveDamage(raw * outgoingMultiplier(attacker, at), t, at, attacker);
    if (!dmg) return;
    if (t.shield && at < t.shield.until && t.shield.hp > 0) {   // 水屬性護盾：先吸收傷害
      const ab = Math.min(t.shield.hp, dmg); t.shield.hp -= ab; dmg -= ab;
      if (!dmg) return this._all('hit', { from: attacker.id, to: t.id, damage: 0, hp: t.hp });
    }
    if (t.car && this.cars?.get(t.car)) {   // 坐在車上：傷害先由車子承受，車子被打爆才下車
      const c = this.cars.get(t.car); c.hp -= dmg; this._all('hit', { from: attacker.id, to: t.id, damage: 0, hp: t.hp });
      if (c.hp <= 0) this._carWreck(c); else this._sendCars();
      return;
    }
    const dealt = Math.min(dmg, t.hp); // overkill does not count toward damageDealt
    t.hp = Math.max(0, t.hp - dmg); attacker.damageDealt = (attacker.damageDealt || 0) + dealt;
    this._all('hit', { from: attacker.id, to: t.id, damage: dealt, hp: t.hp });
    if (t.hp > 0) return;
    if (this.players.has(t.id)) { attacker.kills = (attacker.kills || 0) + 1; this._eliminate(t, attacker.id); }
    else this._capsuleDown(t, attacker);
  }
  /** NPC（膠囊靶／機器人）被打倒：在原地掉出一個道具（拍照道具優先，沒有就掉一般道具） */
  _dropLoot(pos) {
    if (!pos || !this.props) return;
    const at = [pos[0], pos[1] || 0, pos[2]], pool = this._photoPool || [];
    let o;
    if (pool.length) { const d = pool[Math.floor(Math.random() * pool.length)]; o = { id: this._newPropId(), kind: 'photo', label: d.label, color: d.color, el: d.el, parts: d.parts, img: d.img, pos: at, held: null, dur: PROP_TYPES.photo.uses }; this._all('propArt', { art: { [o.id]: o.img ? { img: o.img } : o.parts || null } }); }
    else { const kind = PROP_KINDS[Math.floor(Math.random() * PROP_KINDS.length)]; o = { id: this._newPropId(), kind, pos: at, held: null, dur: PROP_TYPES[kind].uses }; }
    this.props.push(o); this._sendProps();
  }
  _capsuleDown(c, by) {
    const R = this.rules.capsules;
    this._dropLoot(c.pos);
    c.respawnAt = R.respawnSeconds ? now() + R.respawnSeconds * 1000 : 0;
    // reward (TODO 規則待定)：50% 回 15 HP，50% 得到一個隨機道具（未滿上限時）
    if (R.drop === 'healOrItem' && by && !by.eliminatedAt) {
      if (Math.random() < .5 || by.items.length >= this.rules.maxItems) { by.hp = Math.min(by.maxHp, by.hp + 15); this._all('hit', { from: c.id, to: by.id, damage: -15, hp: by.hp }); }
      else { const it = this.items.items[Math.floor(Math.random() * this.items.items.length)]; by.items.push({ ...it, usesLeft: it.uses || 1, used: false }); this._all('itemUsed', { id: by.id, index: -1, item: null, items: by.items, note: `打倒膠囊，獲得 ${it.name}` }); }
    }
  }
  _eliminate(p, byId, reason = 'hp') {
    if (p.eliminatedAt) return;
    if (p.inBack) this._backLeave(p, 'dead');
    this._dropProp(p); if (p.car) this._exitCar(p); if (p.bot) this._dropLoot(p.pos);
    // 被打倒：10 秒後復活（斷線／離開才是永久淘汰）
    const out = reason !== 'hp', respawnMs = out ? 0 : (this.rules.respawnSeconds ?? 10) * 1000;
    p.eliminatedAt = now(); p.hp = 0; p.survivedMs = p.eliminatedAt - this.startAt; p.deaths = (p.deaths || 0) + 1; p.out = out; p.respawnAt = out ? 0 : p.eliminatedAt + respawnMs;
    this._all('eliminated', { id: p.id, by: byId, at: p.survivedMs, reason, respawnMs });
  }
  _respawn(p, t) {
    const slots = this.worldAccess?.slots || [], pos = [...(slots.length ? slots[Math.floor(Math.random() * slots.length)] : [4, 0, 20])];
    Object.assign(p, { eliminatedAt: 0, respawnAt: 0, hp: p.maxHp, statuses: [], shield: null, invulnUntil: t + 3000, pos, g: true });
    this._all('respawn', { id: p.id, pos, hp: p.hp });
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
  _useItem(p, index) {
    const it = p.items[index], at = now();
    if (!it || it.usesLeft <= 0) return;
    const e = it.effect || {};
    if (e.kind === 'heal') { p.hp = Math.min(p.maxHp, p.hp + e.value); this._all('hit', { from: p.id, to: p.id, damage: -e.value, hp: p.hp }); }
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
      if (p.eliminatedAt && !p.out && p.respawnAt && t >= p.respawnAt) this._respawn(p, t);
      if (!p.bot && !p.eliminatedAt && t - p.lastSeen > this.rules.disconnectGraceSeconds * 1000) this._eliminate(p, null, 'disconnected');
      if (p.bot && !p.eliminatedAt) this._botStep(p, dt, t);
    }
    for (const c of this.capsules.values()) if (c.hp <= 0 && c.respawnAt && t > c.respawnAt) { c.hp = c.maxHp; c.respawnAt = 0; }
    this._stepFlying(dt); this._refreshProps(t); this._stepCars(t); this._stepBack(dt, t);
    this._all('state', {
      remainingMs: Math.max(0, this.endAt - t),
      players: ps.map(p => ({ id: p.id, p: p.pos, yaw: p.yaw, g: p.g, hp: p.hp, car: p.car || undefined })),
      capsules: [...this.capsules.values()].map(c => ({ id: c.id, hp: c.hp })),
      mons: this._back ? this._back.mons.map(m => [m.id, +m.x.toFixed(2), +m.z.toFixed(2), +m.yaw.toFixed(2)]) : undefined,
    });
    const alive = ps.filter(p => !p.out);   // 還沒被永久淘汰的（死掉等復活的也算）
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
