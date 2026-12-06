// 可以撿起來打人、丟出去的場景道具：種類、耐久、傷害倍率。伺服器（net/LocalServer.js）和畫面（systems/PropSystem.js）共用。
//   damageMul：傷害 = 角色普攻傷害 × damageMul（伺服器對單次傷害有上限，見 game/rules.js 的 maxRawDamage）
//   uses：可以揮幾次，用完就壞掉消失
//   photo：玩家拍照拍到的物品，對戰時隨機掉在地圖上（名稱和顏色來自照片）
export const PROP_TYPES = {
  chair:    { name: '椅子',   damageMul: 1.4, uses: 4, range: 2.4 },
  crate:    { name: '木箱',   damageMul: 1.8, uses: 3, range: 2.4 },
  barrel:   { name: '鐵桶',   damageMul: 1.9, uses: 3, range: 2.5 },
  signpost: { name: '路標桿', damageMul: 1.3, uses: 6, range: 3.0 },
  photo:    { name: '物品',   damageMul: 2.0, uses: 5, range: 2.5 },
};
export const PROP_KINDS = ['chair', 'crate', 'barrel', 'signpost'];   // 地圖上固定會擺的幾種
export const PROP_COUNT = 12;        // 每場對戰擺幾個
export const PICKUP_RANGE = 2.4;     // 走到多近才能撿（公尺）
export const PICKUP_RANGE_SERVER = 3.6; // 伺服器檢查用，比畫面寬鬆一點，避免網路延遲誤判
export const THROW_SPEED = 14;       // 丟出去的速度（公尺／秒）
export const THROW_DAMAGE_MUL = 1.2; // 丟出去的傷害 = 揮擊傷害 × 這個倍數（一次性）

/* ---- 拍照道具的屬性：由「照片的主色」決定，撿起後按「使用」套用效果 ---- */
export const ELEMENT_INFO = {
  '金': { name: '黃金利刃', color: '#f2c230', text: '無視敵人 40% 防禦（8 秒）' },
  '木': { name: '生命之種', color: '#4caf50', text: '恢復最大生命值的 30%' },
  '水': { name: '水幕護盾', color: '#2f86f0', text: '產生最大生命值 35% 的護盾（10 秒）' },
  '火': { name: '烈焰之心', color: '#e8452c', text: '攻擊傷害增加 50%（8 秒）' },
  '土': { name: '大地之石', color: '#9a6a3a', text: '最近的敵人移動速度降低 40%（5 秒）' },
  '雷': { name: '雷鳴結晶', color: '#a24be0', text: '召喚雷電打最近的敵人（180% 傷害）' },
  '光': { name: '妙手空空', color: '#fff6d0', text: '偷走最近敵人頭上舉著的道具，變成你手上的' },
  '暗': { name: '虛空之手', color: '#2a2a33', text: '最近的敵人視野變暗（5 秒）' },
  '通用': { name: '神秘包裹', color: '#bbbbbb', text: '隨機變成炸彈或黑幕' },
};
/** 照片主色 (#rrggbb) → 屬性。白→光、黑→暗、黃→金、綠→木、藍→水、紅→火、棕→土、紫→雷。 */
export function colorToElement(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '通用';
  const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < .2) return '暗';
  if (s < .18) return l > .6 ? '光' : '暗';
  let h = d === 0 ? 0 : mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 335) return '火';
  if (h < 40) return l < .5 ? '土' : '火';
  if (h < 70) return '金';
  if (h < 165) return '木';
  if (h < 260) return '水';
  return '雷';
}
