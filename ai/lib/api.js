// 手機呼叫 Worker 的函式，含斷網保底（B4-07）
//
//   requestWeapon({ image, colors })  → 一定回傳武器（斷網、太慢就在手機自己產生）
//   requestMaze({ image, colors, glitchLevel }) → 回傳迷宮；失敗丟出錯誤，訊息是「請重試」
import { fallbackWeapon } from '../shared/element.js';
import { cooldownRemaining, startCooldown } from './cooldown.js';
import { API_BASE } from '../config.js';

// B4-07：等太久就放棄
export const TIMEOUT_MS = { maze: 28_000, weapon: 7_000, scene: 70_000, sketch: 32_000 };
export const RETRY_MESSAGE = '請重試';

// Worker 的網址，優先順序：
//   1. 網址加 ?api=https://xxx（測試用）
//   2. config.js 的 API_BASE（正式部署時由打包工具寫入）
//   3. 同一台電腦的 8787 port（本機 npm run dev）
export function apiBase() {
  const fromUrl = new URLSearchParams(location.search).get('api');
  return (fromUrl || API_BASE || `${location.protocol}//${location.hostname}:8787`).replace(/\/+$/, '');
}

/**
 * 送物品照片，拿武器。
 * 斷網、逾時、Worker 出錯 → 手機自己用主色產生武器（source: "fallback"），不會失敗。
 * 唯一的例外：還在冷卻中（B3-06）→ 不送出，丟出錯誤 err.code = "COOLDOWN"、err.remainingMs = 還要等幾毫秒。
 * @param {{image: string, colors: string[]}} payload
 * @param {{simulate?: 'offline'|'slow', timeoutMs?: number}} options simulate 是測試用
 */
export async function requestWeapon(payload, options = {}) {
  const left = cooldownRemaining();
  if (left > 0) {
    const err = new Error(`冷卻中，還要 ${Math.ceil(left / 1000)} 秒`);
    err.code = 'COOLDOWN';
    err.remainingMs = left;
    throw err;
  }
  startCooldown();
  try {
    return await postJson('/api/weapon', payload, options.timeoutMs ?? TIMEOUT_MS.weapon, options.simulate);
  } catch (err) {
    return fallbackWeapon(payload.colors, err.reason || 'client_error');
  }
}

/**
 * 送街景照片，拿迷宮。斷網或逾時 → 丟出錯誤，err.message = 「請重試」。
 * （迷宮要整個房間共用，不能每支手機自己亂產生，所以不在手機做保底）
 */
export async function requestMaze(payload, options = {}) {
  try {
    return await postJson('/api/maze', payload, options.timeoutMs ?? TIMEOUT_MS.maze, options.simulate);
  } catch (err) {
    const e = new Error(RETRY_MESSAGE);
    e.reason = err.reason || 'client_error';
    throw e;
  }
}

/**
 * 送照片，拿房間的場景描述（/api/scene，給 3D 房間用）。AI 要 20～40 秒。
 * 失敗丟出錯誤，err.message = 「請重試」、err.reason = 原因。
 */
export async function requestScene(payload, options = {}) {
  try {
    return await postJson('/api/scene', payload, options.timeoutMs ?? TIMEOUT_MS.scene, options.simulate);
  } catch (err) {
    const e = new Error(RETRY_MESSAGE);
    e.reason = err.reason || 'client_error';
    throw e;
  }
}

/**
 * 送物品照片，拿 AI 畫的簡單向量圖（/api/sketch）。失敗回傳 null（網頁改用自己的造型）。
 */
export async function requestSketch(payload, options = {}) {
  try {
    const data = await postJson('/api/sketch', payload, options.timeoutMs ?? TIMEOUT_MS.sketch, options.simulate);
    return data && Array.isArray(data.parts) ? data : null;
  } catch {
    return null;
  }
}

async function postJson(path, payload, timeoutMs, simulate) {
  if (simulate === 'offline') throw withReason(new Error('模擬斷網'), 'client_offline');
  if (simulate === 'slow') timeoutMs = 1; // 模擬太慢：馬上逾時

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(apiBase() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) throw withReason(new Error('HTTP ' + res.status), 'client_http_' + res.status);
    return await res.json();
  } catch (err) {
    if (err.reason) throw err;
    if (controller.signal.aborted) throw withReason(err, 'client_timeout');
    throw withReason(err, navigator.onLine === false ? 'client_offline' : 'client_network');
  } finally {
    clearTimeout(timer);
  }
}

function withReason(err, reason) {
  err.reason = reason;
  return err;
}
