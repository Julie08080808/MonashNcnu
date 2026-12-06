import { GameServer } from '../../net/GameServer.js';

const isEventId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

export class HpGameServer extends GameServer {
  constructor(roomId, options, hpStore) {
    super(roomId, options);
    this.hpStore = hpStore;
    this.hpQueue = Promise.resolve();
    this.seen = new Set();
    this.departing = new WeakSet();
    this.respawning = new WeakSet();
  }

  joinVerified(who) {
    const current = this.players.get(who.id);
    if (current && current.dbId !== who.playerId) throw new Error('玩家身分已改變');
    this.handle(who.id, 'join', { name: who.name });
    const p = this.players.get(who.id);
    if (p) p.dbId = who.playerId;
    return !!p;
  }

  close() { this.closed = true; super.close(); }

  _startMatch() {
    if (this.initializing || this.hpFault || this.closed) return;
    const roster = [...this.players.values()].filter(p => !p.left && !p.bot).map(p => p.dbId);
    this.initializing = true;
    void this.hpStore.initialize(roster, this.rules.hp).then(state => {
      if (this.closed) return;
      if (!Number.isFinite(Date.parse(state?.started_at)) || !roster.every(id => state?.players?.some(p => p.id === id))) throw new Error('Invalid HP roster');
      // A verified player may leave while initialization is in flight, but nobody can join the locked phase.
      super._startMatch(state);
      if (state.sealed) this._endMatch('timeUp');
    }).catch(error => this._hpError(error)).finally(() => { this.initializing = false; });
  }

  _hpError(error) {
    if (this.closed || this.hpFault) return;
    this.hpFault = true;
    console.error('[cloudflare hp]', error.message);
    this._all('combatNotice', { reason: '正式血量同步失敗，請聯絡房主。' });
  }

  _acceptsCombat() {
    return this.phase === 'match' && !this.closed && !this.hpFault && !this.ending && Date.now() < this.endAt;
  }

  _queueHp(operation) {
    if (!this._acceptsCombat()) return;
    const work = this.hpQueue.then(() => {
      if (!this.closed && !this.hpFault && this.phase === 'match') return operation();
    }).catch(error => this._hpError(error));
    this.hpQueue = work;
    return work;
  }

  _remember(player, eventId) {
    if (!isEventId(eventId)) return false;
    const key = player.id + ':' + eventId.toLowerCase();
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  handle(from, t, data = {}) {
    const p = this.players.get(from);
    if (t === 'backToLobby') return; // This Supabase room represents a single formal match.
    if (this.phase === 'match' && ['attack', 'hits', 'effect', 'useItem'].includes(t) && !this._acceptsCombat()) return;
    if (p && this.phase === 'match' && (t === 'useItem' || (t === 'effect' && data.kind === 'heal'))) {
      if (!this._remember(p, data.eventId)) return;
    }
    super.handle(from, t, data);
  }

  _applyHit(attacker, targetId, raw, eventId) {
    if (!attacker.bot && !this._remember(attacker, eventId)) return;
    return super._applyHit(attacker, targetId, raw, eventId);
  }

  _damage(attacker, target, raw, kind = 'hit', eventId) {
    if (!this._acceptsCombat()) return;
    return super._damage(attacker, target, raw, kind, eventId);
  }

  _commitDamage(attacker, target, damage, kind, eventId = crypto.randomUUID()) {
    return this._queueHp(async () => {
      if (!this._active(attacker) || target.hp <= 0 || target.eliminatedAt) return;
      if (!target.dbId) return super._commitDamage(attacker, target, damage, kind, eventId);
      const result = await this.hpStore.change(eventId, target.dbId,
        attacker.bot ? 'bot_damage' : 'damage', damage, attacker.dbId, attacker.bot ? attacker.id : null);
      if (result.damage > 0 && result.hp < target.hp) {
        return super._commitDamage(attacker, target, damage, kind, eventId, result.hp);
      }
    });
  }

  _heal(p, amount, from = p.id, eventId = crypto.randomUUID()) {
    if (!this._acceptsCombat() || !Number.isFinite(amount) || Math.round(amount) <= 0) return;
    if (!p.dbId) return super._heal(p, amount, from, eventId);
    return this._queueHp(async () => {
      if (!this._active(p) || p.hp >= p.maxHp) return;
      const result = await this.hpStore.change(eventId, p.dbId, 'heal', Math.round(amount));
      if (result.hp > p.hp) super._heal(p, amount, from, eventId, result.hp);
    });
  }

  _respawn(p) {
    if (!this._acceptsCombat()) return;
    if (!p.dbId) return super._respawn(p);
    if (this.respawning.has(p) || this.departing.has(p)) return;
    this.respawning.add(p);
    const eventId = crypto.randomUUID();
    const pending = this._queueHp(async () => {
      if (p.eliminatedAt || this.departing.has(p)) return;
      const result = await this.hpStore.change(eventId, p.dbId, 'respawn', 0);
      if (result.hp > 0 && p.downUntil) super._respawn(p, result.hp);
    });
    if (pending) void pending.finally(() => this.respawning.delete(p));
    else this.respawning.delete(p);
  }

  _eliminate(p, byId, reason) {
    if (!p.dbId || reason === 'hp') return super._eliminate(p, byId, reason);
    if (p.eliminatedAt || this.departing.has(p)) return;
    this.departing.add(p);
    const eventId = crypto.randomUUID();
    const pending = this._queueHp(async () => {
      const result = await this.hpStore.change(eventId, p.dbId, 'departure', 0);
      if (result.hp === 0) super._eliminate(p, byId, reason);
    });
    if (pending) void pending.finally(() => this.departing.delete(p));
    else this.departing.delete(p);
  }

  _endMatch(reason) {
    if (this.ending) return;
    this.ending = true;
    void this.hpQueue.then(async () => {
      if (this.closed || this.hpFault) return;
      await this.hpStore.seal();
      if (!this.closed) super._endMatch(reason);
    }).catch(error => this._hpError(error));
  }
}
