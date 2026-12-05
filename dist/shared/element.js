// B4 武器保底：顏色 → 五行（手機和 Worker 共用同一份，B4-05）
//
//   colorToElement('#3fa9f5')            → 'water'
//   fallbackWeapon(['#3fa9f5'], 'timeout') → 完整的 Weapon JSON（格式見需求 2.2）
//   lastResortWeapon('xxx')               → 「土・碎石拳」（B4-06 最後防線）
//
// 這個檔案不能用到 document、window 等瀏覽器專用的東西，因為 Worker 也要用。

// 2.3 五行數值表
export const ELEMENTS = {
  metal: { zh: '金', color: '#e0e0e0', damage: 25, range: 2.5, arcDeg: 60,  vfx: 'metal_slash' },
  wood:  { zh: '木', color: '#4caf50', damage: 15, range: 3.5, arcDeg: 120, vfx: 'wood_whip' },
  water: { zh: '水', color: '#3fa9f5', damage: 20, range: 3.0, arcDeg: 90,  vfx: 'water_slash' },
  fire:  { zh: '火', color: '#ff5722', damage: 30, range: 2.0, arcDeg: 90,  vfx: 'fire_burst' },
  earth: { zh: '土', color: '#a1887f', damage: 18, range: 2.5, arcDeg: 150, vfx: 'earth_smash' },
};

// B4-08：每種五行 5 個預設名稱（≤ 8 字），看起來不像出錯
export const WEAPON_NAMES = {
  metal: ['寒光斷鋼刃', '銀月迴旋鏢', '鐵壁重錘', '流星鋼爪', '雷鳴銅鈸'],
  wood:  ['青藤纏繞鞭', '古樹審判杖', '竹影飛刀', '荊棘花語劍', '森羅落葉扇'],
  water: ['深淵水刃', '潮汐三叉戟', '冰晶連弩', '漩渦水砲', '霧雨長槍'],
  fire:  ['烈焰拳套', '熔岩巨斧', '鳳凰火羽箭', '爆炎手雷', '焚天赤鞭'],
  earth: ['山崩重拳', '黃沙流星錘', '大地震盪棍', '磐石巨盾', '泥沼陷阱鏟'],
};

// 保底時的物品名稱（AI 沒看到物品，就給一個好聽的說法）
const OBJECT_LABELS = {
  metal: '金屬碎片', wood: '奇異植物', water: '神秘液體', fire: '發熱物體', earth: '古老石塊',
};

/**
 * 顏色 → 五行（B4-05）
 * 白／銀＝金、綠＝木、藍／黑＝水、紅／橘＝火、黃／棕＝土
 * 需求沒提到的紫色：偏藍的算水，偏粉紅的算火。
 * @param {string} hex 例如 "#3fa9f5"
 * @returns {string|null} 'metal'｜'wood'｜'water'｜'fire'｜'earth'；顏色格式不對回 null
 */
export function colorToElement(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const { h, s, l } = rgbToHsl(rgb);

  if (l < 0.18) return 'water';                  // 黑
  if (s < 0.15 || (l > 0.85 && s < 0.4)) {        // 灰白、銀
    return l >= 0.45 ? 'metal' : 'water';         // 淺灰＝銀；深灰接近黑
  }
  // 棕＝暗或不鮮豔的橘（木頭、紙箱、皮革）；鮮豔的橘還是算火
  if (h >= 15 && h < 50 && (s < 0.45 || l < 0.35 || (l < 0.45 && s < 0.75))) return 'earth';
  if (h < 40 || h >= 330) return 'fire';          // 紅、橘、粉紅
  if (h < 70) return 'earth';                     // 黃
  if (h < 170) return 'wood';                     // 綠
  if (h < 290) return 'water';                    // 藍、偏藍的紫
  return 'fire';                                  // 偏粉紅的紫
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

// ───────── 內部小工具 ─────────

function parseHex(hex) {
  if (!isHexColor(hex)) return null;
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}
