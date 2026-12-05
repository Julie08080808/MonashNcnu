// 可以被打壞的建築：血量、位置計算。伺服器（net/LocalServer.js）和畫面（systems/BuildingSystem.js）共用。
// 這個檔案不用 three.js，所以伺服器端也能放心引用。
export const BUILDING_HP = 120;     // 建築血量（道具揮一下約扣 25～40，大約 3～5 下打倒）
export const BUILDING_REACH = 2.5;  // 伺服器檢查距離時額外放寬的公尺數（網路延遲）

/** 世界物件 → 建築佔地範圍 [minX, minZ, maxX, maxZ]（和 engine/world-generator.js 的碰撞範圍一致） */
export function buildingRect(o) {
  const w = o.size?.[0] || 0, d = o.size?.[2] || 0, x = o.position[0], z = o.position[2];
  return [x - w / 2, z - d / 2, x + w / 2, z + d / 2];
}
export const isBuilding = o => o?.type === 'building' && o.solid;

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
