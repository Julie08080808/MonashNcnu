// B5-07 快取：同一張圖 24 小時內直接拿上次 AI 的答案，不再問 AI。
// 鑰匙 = API 名稱 + 圖片的 SHA-256（只是一串代碼，從它推不回照片）。
// 只存 AI 的答案（顏色、名稱…），不存照片（B5-04）。
// KV 壞掉或沒設定時，就當作沒有快取，不影響遊戲。

const TTL_SECONDS = 24 * 60 * 60;
const VERSION = 'v2'; // v2：改用真的 AI，舊的假 AI 答案作廢 // AI 答案格式改了就換版本，舊的快取自動作廢

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function cacheKey(api, hash) {
  return `${api}:${VERSION}:${hash}`;
}

export async function readCache(kv, key) {
  if (!kv) return null;
  try {
    return await kv.get(key, 'json');
  } catch {
    return null;
  }
}

export async function writeCache(kv, key, value) {
  if (!kv) return;
  try {
    await kv.put(key, JSON.stringify(value), { expirationTtl: TTL_SECONDS });
  } catch {
    // 寫不進去就算了
  }
}
