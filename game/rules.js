// 對戰規則（純邏輯，不碰畫面）：載入 rules.json / items.json、傷害計算、道具配對、出生點、排名。
// LocalServer（假伺服器）和前端共用；C 的正式後端可以照這份邏輯實作（或直接移植這個檔案）。
import { getCharacterConfig, CHARACTERS } from '../characters/config/characterConfig.js';

export const DEFAULT_RULES = {
  players: { min: 2, max: 6 }, matchSeconds: 300, countdownSeconds: 3, hp: 100, spawnInvulnerableSeconds: 3,
  spawnLayout: 'corners+edges', timeoutTiebreak: ['hpPercent', 'damageDealt', 'kills'],
  phaseTimeouts: { scenePhoto: 90, heroSelect: 40, itemPhoto: 90 }, allowDuplicateHeroes: true,
  maxItems: 3, fallbackItemWhenUnrecognized: true,
  capsules: { perPlayer: 2, min: 4, max: 12, hp: 60, respawnSeconds: 45, drop: 'healOrItem' },
  friendlyFire: true, hitInvulnerableSeconds: 0, disconnectGraceSeconds: 30, netTickHz: 15,
};
export const DEFAULT_ITEMS = { items: [{ id: 'leaf_charm', name: '綠葉護符', icon: '🍃', match: { colors: ['green'], features: [] }, effect: { kind: 'heal', value: 30 }, uses: 1, desc: '立即回復 30 HP' }], fallback: 'leaf_charm' };

async function loadJSON(url, fallback) {
  try { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw Error(r.status); return await r.json(); }
  catch (err) { console.warn(`[rules] ${url} 讀取失敗，使用內建預設`, err); return fallback; }
}
export async function loadRules() {
  const [rules, items] = await Promise.all([loadJSON('data/rules.json', DEFAULT_RULES), loadJSON('data/items.json', DEFAULT_ITEMS)]);
  return { rules: { ...DEFAULT_RULES, ...rules, capsules: { ...DEFAULT_RULES.capsules, ...rules.capsules } }, items };
}

/* ---------------------------------------------------------------- damage */
/** Final damage a target takes. raw already includes the attacker's stats and 五行 counter. */
export function resolveDamage(raw, target, now) {
  if (!target || target.hp <= 0) return 0;
  if (target.invulnUntil && now < target.invulnUntil) return 0;
  let k = 1;
  if (target.heroId) k *= getCharacterConfig(target.heroId).combat.damageTakenMultiplier;
  for (const s of target.statuses || []) if (s.kind === 'shield' && now < s.until) k *= s.value;
  return Math.max(1, Math.round(raw * k));
}
/** Outgoing multiplier from the attacker's buffs (e.g. damageBoost items). */
export function outgoingMultiplier(attacker, now) {
  let k = 1;
  for (const s of attacker?.statuses || []) if (s.kind === 'damageBoost' && now < s.until) k *= s.value;
  return k;
}
/** Upper bound for a single hit's raw damage — the server rejects anything bigger (anti-cheat sanity). */
export function maxRawDamage(heroId) {
  const c = CHARACTERS[heroId] ? getCharacterConfig(heroId) : null;
  return c ? Math.ceil(c.combat.damage * 1.8 * 1.5 * 1.4) + 2 : 60;
}

/* ---------------------------------------------------------------- items */
/** Pick the best item for recognised { colors, features }. Score: feature 2 pts each, color 1 pt each. */
export function matchItem(features, table, { fallback = true } = {}) {
  const colors = new Set(features?.colors || []), tags = new Set(features?.features || []);
  let best = null, bestScore = 0;
  for (const it of table.items) {
    const f = it.match?.features?.filter(t => tags.has(t)).length || 0, c = it.match?.colors?.filter(t => colors.has(t)).length || 0;
    const score = f * 2 + c + (f && c ? 1 : 0);
    if (score > bestScore) { best = it; bestScore = score; }
  }
  if (!best && fallback) best = table.items.find(i => i.id === table.fallback) || table.items[0];
  return best ? { ...best, score: bestScore } : null;
}

/* ---------------------------------------------------------------- spawns */
/**
 * Spawn slots: 4 corners, then the midpoints of the two long edges (max 6 players).
 * Pure function of the world → every client computes the same coordinates; the server only hands out slot indices.
 * `valid(x, z, r)` = engine.valid. Picks the reachable free cell nearest each anchor.
 */
export function spawnSlots(world, valid, count = 6, { occupied = [], spacing = 0 } = {}) {
  const { width: W, depth: D } = world.worldSize, step = .5, inset = 2.5;
  const anchors = [[inset, D - inset], [W - inset, inset], [W - inset, D - inset], [inset, inset], [W / 2, inset], [W / 2, D - inset]];
  // flood fill from the main spawn so a corner never lands in a sealed courtyard
  const GW = Math.ceil(W / step), GD = Math.ceil(D / step), seen = new Uint8Array(GW * GD), q = [];
  const s = world.spawnPoints[0], si = Math.floor(s[0] / step), sj = Math.floor(s[2] / step);
  if (si >= 0 && sj >= 0 && si < GW && sj < GD) { seen[sj * GW + si] = 1; q.push([si, sj]); }
  while (q.length) {
    const [i, j] = q.pop();
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      if (a < 0 || b < 0 || a >= GW || b >= GD || seen[b * GW + a]) continue;
      if (!valid(a * step + step / 2, b * step + step / 2, .4)) continue;
      seen[b * GW + a] = 1; q.push([a, b]);
    }
  }
  const allocated = [...occupied];
  const slots = spacing > 0 ? count : Math.min(count, anchors.length);
  return Array.from({ length: slots }, (_, slot) => {
    const [ax, az] = anchors[slot % anchors.length];
    let best = null, bd = Infinity;
    for (let j = 0; j < GD; j++) for (let i = 0; i < GW; i++) {
      if (!seen[j * GW + i]) continue;
      const x = i * step + step / 2, z = j * step + step / 2, d = (x - ax) ** 2 + (z - az) ** 2;
      if (d < bd && valid(x, z, .55) && allocated.every(([px, , pz]) => Math.hypot(x - px, z - pz) >= spacing)) {
        bd = d; best = [x, 0, z];
      }
    }
    if (best) allocated.push(best);
    return best || (spacing === 0 ? [...s] : null);
  }).filter(Boolean);
}

/* ---------------------------------------------------------------- ranking */
/**
 * Ranking at match end. Alive players first (sorted by the configured tiebreak), then the eliminated
 * in reverse order of elimination (survived longest = higher). Returns [{ id, rank, ... }].
 */
export function rankPlayers(players, rules) {
  const alive = players.filter(p => !p.eliminatedAt), dead = players.filter(p => p.eliminatedAt);
  const key = { hpPercent: p => p.hp / (p.maxHp || 100), damageDealt: p => p.damageDealt || 0, kills: p => p.kills || 0 };
  alive.sort((a, b) => { for (const k of rules.timeoutTiebreak || []) { const d = (key[k]?.(b) ?? 0) - (key[k]?.(a) ?? 0); if (Math.abs(d) > 1e-9) return d; } return 0; });
  dead.sort((a, b) => b.eliminatedAt - a.eliminatedAt);
  let rank = 0, prev = null;
  return [...alive, ...dead].map((p, i) => {
    // ties (alive with identical tiebreak values) share a rank
    const same = prev && !p.eliminatedAt && !prev.eliminatedAt && (rules.timeoutTiebreak || []).every(k => (key[k]?.(p) ?? 0) === (key[k]?.(prev) ?? 0));
    if (!same) rank = i + 1; prev = p;
    return { id: p.id, name: p.name, heroId: p.heroId, rank, alive: !p.eliminatedAt, hp: p.hp, kills: p.kills || 0, damageDealt: p.damageDealt || 0, survivedMs: p.survivedMs ?? null };
  });
}
