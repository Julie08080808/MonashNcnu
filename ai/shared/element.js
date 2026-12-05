// 武器元素：顏色 → 元素（手機和 Worker 共用同一份，B4-05）
//
//   colorToElement('#1a1a1a')            → 'dark'
//   fallbackWeapon(['#3fa9f5'], 'timeout') → 完整的 Weapon JSON（格式見需求 2.2）
//   lastResortWeapon('xxx')               → 「土・碎石拳」（B4-06 最後防線）
//
// 元素改用「1.2 RGB 顏色辨識範圍」的 8 種：金木水火土＋雷光暗（規則在 shared/colorRules.js）。
// 這個檔案不能用到 document、window 等瀏覽器專用的東西，因為 Worker 也要用。
import { classifyColor } from './colorRules.js';

// 數值表：金木水火土沿用需求 2.3 的數值，顏色改成顏色表的代表色；雷光暗是新增的（數值先訂預設值）
export const ELEMENTS = {
  metal:   { zh: '金', color: '#e6c832', damage: 25, range: 2.5, arcDeg: 60,  vfx: 'metal_slash' },
  wood:    { zh: '木', color: '#3e9a3a', damage: 15, range: 3.5, arcDeg: 120, vfx: 'wood_whip' },
  water:   { zh: '水', color: '#2a72e5', damage: 20, range: 3.0, arcDeg: 90,  vfx: 'water_slash' },
  fire:    { zh: '火', color: '#e83c24', damage: 30, range: 2.0, arcDeg: 90,  vfx: 'fire_burst' },
  earth:   { zh: '土', color: '#946234', damage: 18, range: 2.5, arcDeg: 150, vfx: 'earth_smash' },
  thunder: { zh: '雷', color: '#9b3fe8', damage: 22, range: 3.0, arcDeg: 70,  vfx: 'thunder_strike' },
  light:   { zh: '光', color: '#fff6c8', damage: 16, range: 4.0, arcDeg: 40,  vfx: 'light_beam' },
  dark:    { zh: '暗', color: '#3a2f4f', damage: 27, range: 2.2, arcDeg: 110, vfx: 'dark_slash' },
};

// B4-08：每種元素 5 個預設名稱（≤ 8 字），看起來不像出錯
export const WEAPON_NAMES = {
  metal:   ['黃金斷罪刃', '金輪迴旋鏢', '鎏金重錘', '流星金爪', '聖金銅鈸'],
  wood:    ['青藤纏繞鞭', '古樹審判杖', '竹影飛刀', '荊棘花語劍', '森羅落葉扇'],
  water:   ['深淵水刃', '潮汐三叉戟', '冰晶連弩', '漩渦水砲', '霧雨長槍'],
  fire:    ['烈焰拳套', '熔岩巨斧', '鳳凰火羽箭', '爆炎手雷', '焚天赤鞭'],
  earth:   ['山崩重拳', '黃沙流星錘', '大地震盪棍', '磐石巨盾', '泥沼陷阱鏟'],
  thunder: ['紫電奔雷槍', '雷霆戰鎚', '閃電鎖鏈', '天罰雷弓', '電光迴旋刃'],
  light:   ['聖光審判劍', '晨曦長弓', '光輝權杖', '白晝之盾', '流光飛刃'],
  dark:    ['暗影鐮刀', '虛空魔刃', '永夜之爪', '黑曜詛咒杖', '深淵影鞭'],
};

// 保底時的物品名稱（AI 沒看到物品，就給一個好聽的說法）
const OBJECT_LABELS = {
  metal: '金色寶物', wood: '奇異植物', water: '神秘液體', fire: '發熱物體', earth: '古老石塊',
  thunder: '紫色晶石', light: '發光物體', dark: '漆黑物體',
};

/**
 * 顏色 → 元素（B4-05，改用 8 元素顏色表）
 * 金＝黃、木＝綠、水＝藍、火＝紅橘、土＝棕、雷＝紫、光＝白、暗＝黑。
 * 不在任何範圍內的顏色，用「最接近的代表色」。
 * @param {string} hex 例如 "#3fa9f5"
 * @returns {string|null} metal｜wood｜water｜fire｜earth｜thunder｜light｜dark；顏色格式不對回 null
 */
export function colorToElement(hex) {
  const k = classifyColor(hex);
  if (!k) return null;
  return k.element || nearestKey(k.nearest);
}

function nearestKey(zh) {
  return Object.keys(ELEMENTS).find(key => ELEMENTS[key].zh === zh) || 'earth';
}

/** 用五行＋名稱，查表組出完整武器 JSON（B3-04：數值一律查表） */
export function makeWeapon({ element, objectLabel, weaponName, source, fallbackReason = null }) {
  const e = ELEMENTS[element];
  return {
    version: 1,
    source,
    fallbackReason,
    element,
    elementZh: e.zh,
    objectLabel,
    weaponName,
    color: e.color,
    damage: e.damage,
    range: e.range,
    arcDeg: e.arcDeg,
    vfx: e.vfx,
  };
}

/**
 * 武器保底（B4-05）：用第一個主色決定五行，名稱從預設清單隨機挑。
 * 第一個主色有問題 → 最後防線「土・碎石拳」（B4-06）。
 * @param {string[]} colors 手機算的主色
 * @param {string} reason 為什麼走保底，例如 "timeout"
 * @param {() => number} random 可以換掉，方便測試
 */
export function fallbackWeapon(colors, reason, random = Math.random) {
  try {
    const element = colorToElement(Array.isArray(colors) ? colors[0] : null);
    if (!element) return lastResortWeapon(reason);
    const names = WEAPON_NAMES[element];
    return makeWeapon({
      element,
      objectLabel: OBJECT_LABELS[element],
      weaponName: names[Math.floor(random() * names.length) % names.length],
      source: 'fallback',
      fallbackReason: reason,
    });
  } catch {
    return lastResortWeapon(reason);
  }
}

/** B4-06 最後防線：連保底都失敗時給「土・碎石拳」 */
export function lastResortWeapon(reason) {
  return makeWeapon({
    element: 'earth',
    objectLabel: '路邊碎石',
    weaponName: '碎石拳',
    source: 'fallback',
    fallbackReason: reason,
  });
}

/** 檢查是不是 #rrggbb 格式 */
export function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}
