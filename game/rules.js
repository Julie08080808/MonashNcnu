// 對戰規則（純邏輯，不碰畫面）：載入 rules.json / items.json、傷害計算、道具配對、出生點、排名。
// LocalServer（假伺服器）和前端共用；C 的正式後端可以照這份邏輯實作（或直接移植這個檔案）。
import { getCharacterConfig, CHARACTERS } from '../characters/config/characterConfig.js';

export const DEFAULT_RULES = {
  players: { min: 2, max: 6 }, matchSeconds: 300, countdownSeconds: 3, hp: 100, spawnInvulnerableSeconds: 3,
  spawnLayout: 'corners+edges', ranking: ['kills', 'fewerDeaths', 'damageDealt'],
  respawn: { enabled: true, delaySeconds: 5, invulnerableSeconds: 3 },
  matchPhoto: { enabled: true, cooldownSeconds: 6 },
  fieldItems: { enabled: true, count: 6, maxCount: 16, respawnSeconds: 20, pickupRadius: 1.4 },
  phaseTimeouts: { scenePhoto: 90, heroSelect: 40, itemPhoto: 90 }, allowDuplicateHeroes: true,
  maxItems: 3, fallbackItemWhenUnrecognized: true,
  capsules: { perPlayer: 2, min: 4, max: 12, hp: 60, respawnSeconds: 45, drop: 'healOrItem' },
  friendlyFire: true, hitInvulnerableSeconds: 0, disconnectGraceSeconds: 30, netTickHz: 15,
};
export const DEFAULT_ITEMS = { items: [{ id: 'spark_shard', element: null, name: '能量碎片', icon: '✨', effect: { kind: 'healPct', value: 0.05 }, uses: 1, desc: '恢復 5% 生命值' }], fallback: 'spark_shard', maxExtraSlots: 2 };

async function loadJSON(url, fallback) {
  try { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw Error(r.status); return await r.json(); }
  catch (err) { console.warn(`[rules] ${url} 讀取失敗，使用內建預設`, err); return fallback; }
}
export async function loadRules() {
  const [rules, items] = await Promise.all([loadJSON('data/rules.json', DEFAULT_RULES), loadJSON('data/items.json', DEFAULT_ITEMS)]);
  return { rules: mergeRules(rules), items };
}
/** rules.json 沒寫的欄位用預設值補上（前端 loadRules 和雲端伺服器共用） */
export function mergeRules(rules = {}) {
  return { ...DEFAULT_RULES, ...rules, capsules: { ...DEFAULT_RULES.capsules, ...rules.capsules }, respawn: { ...DEFAULT_RULES.respawn, ...rules.respawn }, matchPhoto: { ...DEFAULT_RULES.matchPhoto, ...rules.matchPhoto }, fieldItems: { ...DEFAULT_RULES.fieldItems, ...rules.fieldItems } };
}

/* ---------------------------------------------------------------- damage */
/**
 * Final damage a target takes. raw already includes the attacker's stats and 五行 counter.
 * - 角色防禦（damageTakenMultiplier < 1）會被攻擊者的 armorPierce（黃金利刃）削弱
 * - shield（技能減傷）相乘；barrier（水幕護盾）是吸收量，先扣護盾再扣血（會直接扣掉 status.amount）
 */
export function resolveDamage(raw, target, now, attacker = null) {
  if (!target || target.hp <= 0) return 0;
  if (target.invulnUntil && now < target.invulnUntil) return 0;
  let k = 1;
  if (target.heroId) {
    let def = getCharacterConfig(target.heroId).combat.damageTakenMultiplier;
    const pierce = (attacker?.statuses || []).filter(s => s.kind === 'armorPierce' && now < s.until).reduce((m, s) => Math.max(m, s.value), 0);
    if (def < 1 && pierce > 0) def = 1 - (1 - def) * (1 - pierce);
    k *= def;
  }
  for (const s of target.statuses || []) if (s.kind === 'shield' && now < s.until) k *= s.value;
  let dmg = Math.max(1, Math.round(raw * k));
  for (const s of target.statuses || []) {
    if (s.kind !== 'barrier' || now >= s.until || !(s.amount > 0)) continue;
    const absorbed = Math.min(s.amount, dmg);
    s.amount -= absorbed; dmg -= absorbed;
    if (!dmg) break;
  }
  return dmg;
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
/**
 * 道具配對：B 的 AI 回傳物品的元素（8 元素，依主色決定）→ items.json 裡同元素的道具。
 * 認不出元素時給 fallback（通用道具）。舊格式 { colors, features } 仍可用（只看顏色名稱對應的元素）。
 */
const COLOR_NAME_ELEMENT = { yellow: 'metal', green: 'wood', blue: 'water', cyan: 'water', red: 'fire', orange: 'fire', brown: 'earth', purple: 'thunder', white: 'light', black: 'dark' };
export function matchItem(photo, table, { fallback = true } = {}) {
  const element = photo?.element || (photo?.colors || []).map(c => COLOR_NAME_ELEMENT[c]).find(Boolean) || null;
  let item = element ? table.items.find(it => it.element === element) : null;
  if (!item && fallback) item = table.items.find(it => it.id === table.fallback) || table.items[0];
  return item ? { ...item } : null;
}

/* ---------------------------------------------------------------- spawns */
/**
 * Spawn slots: 4 corners, then the midpoints of the two long edges (max 6 players).
 * Pure function of the world → every client computes the same coordinates; the server only hands out slot indices.
 * `valid(x, z, r)` = engine.valid. Picks the reachable free cell nearest each anchor.
 */
export function spawnSlots(world, valid, count = 6) {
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
  return anchors.slice(0, count).map(([ax, az]) => {
    let best = null, bd = Infinity;
    for (let j = 0; j < GD; j++) for (let i = 0; i < GW; i++) {
      if (!seen[j * GW + i]) continue;
      const x = i * step + step / 2, z = j * step + step / 2, d = (x - ax) ** 2 + (z - az) ** 2;
      if (d < bd && valid(x, z, .55)) { bd = d; best = [x, 0, z]; }
    }
    return best || [...s];
  });
}

/* ---------------------------------------------------------------- ranking */
/**
 * 5 分鐘結束時的排名（可以復活，所以比的是戰績）：
 *   擊倒數多 → 倒下次數少 → 造成傷害多（順序由 rules.ranking 決定）。中途離開的玩家排最後。
 * Returns [{ id, rank, name, heroId, kills, deaths, damageDealt, alive, hp, survivedMs }].
 */
export function rankPlayers(players, rules) {
  const key = { kills: p => p.kills || 0, fewerDeaths: p => -(p.deaths || 0), damageDealt: p => p.damageDealt || 0, hpPercent: p => p.hp / (p.maxHp || 100) };
  const order = rules.ranking || ['kills', 'fewerDeaths', 'damageDealt'];
  const cmp = (a, b) => {
    if (!!a.eliminatedAt !== !!b.eliminatedAt) return a.eliminatedAt ? 1 : -1; // 離開的人排後面
    for (const k of order) { const d = (key[k]?.(b) ?? 0) - (key[k]?.(a) ?? 0); if (Math.abs(d) > 1e-9) return d; }
    return 0;
  };
  const sorted = [...players].sort(cmp);
  let rank = 0;
  return sorted.map((p, i) => {
    if (i === 0 || cmp(sorted[i - 1], p) !== 0) rank = i + 1; // 戰績完全相同 → 同名次
    return { id: p.id, name: p.name, heroId: p.heroId, rank, alive: !p.eliminatedAt, hp: p.hp, kills: p.kills || 0, deaths: p.deaths || 0, damageDealt: p.damageDealt || 0, survivedMs: p.survivedMs ?? null };
  });
}
