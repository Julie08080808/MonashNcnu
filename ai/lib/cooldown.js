// B3-06 武器冷卻：拍完（送出物品照片）要等 8 秒才能再拍。
// 冷卻結束的時間存在手機的 localStorage，重新整理頁面也跳不過。
// 後端不做 IP 限流（Demo 現場大家共用 Wi-Fi，IP 都一樣），所以冷卻只在手機做。

export const COOLDOWN_MS = 8_000;
const KEY = 'glitchStreet.weaponCooldownUntil';

/** 開始冷卻（送出物品照片時呼叫） */
export function startCooldown(now = Date.now()) {
  const until = now + COOLDOWN_MS;
  try { localStorage.setItem(KEY, String(until)); } catch { /* 無痕模式存不了就算了 */ }
  memoryUntil = until;
  return until;
}

/** 還要等幾毫秒？0 代表可以拍 */
export function cooldownRemaining(now = Date.now()) {
  let until = memoryUntil;
  try { until = Math.max(until, Number(localStorage.getItem(KEY)) || 0); } catch { /* 用記憶體裡的 */ }
  const left = until - now;
  // 手機時間被往回調時，最多也只等 8 秒
  return left > 0 ? Math.min(left, COOLDOWN_MS) : 0;
}

/** 清除冷卻（開發頁測試用） */
export function resetCooldown() {
  memoryUntil = 0;
  try { localStorage.removeItem(KEY); } catch { /* 沒關係 */ }
}

let memoryUntil = 0;
