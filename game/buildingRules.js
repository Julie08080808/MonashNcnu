// 可以被打壞的東西：建築、路燈、紅綠燈、攤位…。伺服器（net/LocalServer.js）和畫面（systems/BuildingSystem.js）共用。
// 這個檔案不用 three.js，所以伺服器端也能放心引用。
export const DESTRUCTIBLE = {          // 種類 → 血量（道具揮一下約扣 25～40）
  building: 120,                       // 店家、旅館…：約 3～5 下
  street_lamp: 45,                     // 路燈：約 2 下
  traffic_light: 45,
  stall: 70,                           // 攤位
  food_cart: 60,
  vending_machine: 60,
  scooter: 50,                         // 摩托車
  van: 150,                            // 廂型車
  utility_pole: 70,                    // 電線桿
  goods_rack: 50,
  signboard: 40,
  power_box: 40,
  trash_bin: 30,
  table_set: 40,
};
export const BUILDING_REACH = 2.5;     // 伺服器檢查距離時額外放寬的公尺數（網路延遲）
export const BUILDING_HP = DESTRUCTIBLE.building;

export const isDestructible = o => !!o && o.type in DESTRUCTIBLE && Array.isArray(o.position);
export const isBuilding = isDestructible;   // 舊名字，保留給還在用的程式
export const maxHpOf = o => DESTRUCTIBLE[o.type] ?? 0;

/** 世界物件 → 佔地範圍 [minX, minZ, maxX, maxZ]。細長的東西（路燈）至少算 0.9 公尺寬，比較好打到。 */
export function buildingRect(o) {
  const w = Math.max(o.size?.[0] || 0, .9), d = Math.max(o.size?.[2] || 0, .9), x = o.position[0], z = o.position[2];
  return [x - w / 2, z - d / 2, x + w / 2, z + d / 2];
}
export const heightOf = o => o.size?.[1] || (o.type === 'building' ? 8 : 4);

/** 點到矩形的最近距離（在矩形裡面是 0） */
export function distToRect(r, x, z) {
  const dx = Math.max(r[0] - x, 0, x - r[2]), dz = Math.max(r[1] - z, 0, z - r[3]);
  return Math.hypot(dx, dz);
}

/** 從 (ox,oz) 朝 (dx,dz) 揮，範圍 range、左右各 60 度內，碰得到這個矩形嗎？ */
export function swingHitsRect(r, ox, oz, dx, dz, range) {
  const cx = Math.min(Math.max(ox, r[0]), r[2]), cz = Math.min(Math.max(oz, r[1]), r[3]);
  const vx = cx - ox, vz = cz - oz, dist = Math.hypot(vx, vz);
  if (dist > range + .4) return false;
  if (dist < .001) return true;
  return (vx * dx + vz * dz) / dist >= .5; // cos(60°)
}
