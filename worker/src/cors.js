// B5-03 CORS：只允許這幾種網址的網頁呼叫我們的 API
//   1. 正式網址        https://<專案名>.pages.dev（或 PRODUCTION_ORIGINS 列的網址）
//   2. 預覽網址        https://xxx.<專案名>.pages.dev
//   3. localhost       http://localhost:任何port、http://127.0.0.1:任何port
//   4. 區網 IP（開發時手機用）http://192.168.x.x、http://10.x.x.x、http://172.16～31.x.x
//
// 專案名在 wrangler.toml 的 PAGES_PROJECT 設定。

const PRIVATE_IP = /^http:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d{1,5})?$/;
const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

/** 這個 Origin 可以呼叫嗎？ */
export function isAllowedOrigin(origin, env = {}) {
  if (!origin) return false;
  // 主辦平台（吃客松）的網站預覽把作品放在 sandbox iframe 裡（沒有 allow-same-origin），
  // 那裡發出的請求 Origin 會是字串 "null"。ALLOW_NULL_ORIGIN = "on" 時放行；比賽結束後可以關掉。
  if (origin === 'null') return env.ALLOW_NULL_ORIGIN === 'on';
  const project = String(env.PAGES_PROJECT || 'glitch-street').toLowerCase();
  const production = String(env.PRODUCTION_ORIGINS || '')
    .split(',').map(s => s.trim()).filter(Boolean);

  if (origin === `https://${project}.pages.dev`) return true;
  if (production.includes(origin)) return true;
  const preview = new RegExp(`^https://[a-z0-9-]+\\.${escapeRegExp(project)}\\.pages\\.dev$`);
  if (preview.test(origin)) return true;
  if (LOCALHOST.test(origin)) return true;
  if (PRIVATE_IP.test(origin)) return true;
  return false;
}

/**
 * 依照 Origin 產生 CORS 標頭。不允許的網址 → 不給 Access-Control-Allow-Origin，瀏覽器就會擋下來。
 */
export function corsHeaders(origin, env) {
  const headers = { Vary: 'Origin' };
  if (isAllowedOrigin(origin, env)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
    headers['Access-Control-Expose-Headers'] = 'X-Cache'; // 讓網頁讀得到「有沒有走快取」
  }
  return headers;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
