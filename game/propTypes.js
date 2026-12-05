// 可以撿起來打人的場景道具：種類、耐久、傷害倍率。伺服器（net/LocalServer.js）和畫面（systems/PropSystem.js）共用。
//   damageMul：傷害 = 角色普攻傷害 × damageMul（伺服器對單次傷害有上限，見 game/rules.js 的 maxRawDamage）
//   uses：可以揮幾次，用完就壞掉消失
//   name：畫面上顯示的中文名稱
export const PROP_TYPES = {
  chair:    { name: '椅子',   damageMul: 1.4, uses: 4, range: 2.4 },
  crate:    { name: '木箱',   damageMul: 1.8, uses: 3, range: 2.4 },
  barrel:   { name: '鐵桶',   damageMul: 1.9, uses: 3, range: 2.5 },
  signpost: { name: '路標桿', damageMul: 1.3, uses: 6, range: 3.0 },
};
export const PROP_KINDS = Object.keys(PROP_TYPES);
export const PROP_COUNT = 12;        // 每場對戰擺幾個
export const PICKUP_RANGE = 2.4;     // 走到多近才能撿（公尺）
export const PICKUP_RANGE_SERVER = 3.6; // 伺服器檢查用，比畫面寬鬆一點，避免網路延遲誤判
