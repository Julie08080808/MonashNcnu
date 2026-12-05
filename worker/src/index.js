// Worker：/api/maze、/api/weapon
//
// 每次請求的流程：
//   CORS 檢查 → 圖片太大？(413) → FORCE_FALLBACK=always？→ 查快取 → 問 AI → 組出結果
//   任何一步失敗 → 保底（一律 HTTP 200，B4-01）
//
// 環境變數（wrangler.toml 的 [vars]，或啟動時用 --var 改）：
//   FORCE_FALLBACK  off／error／timeout／always（B5-08）
//   AI_BASE_URL、AI_MODEL  AI 的網址和模型（OpenAI 相容格式）
//   MOCK_AI         on＝用假 AI（沒網路時測流程用）
//   PAGES_PROJECT   Cloudflare Pages 專案名（CORS 用）
//   PRODUCTION_ORIGINS  正式網址，多個用逗號隔開（CORS 用，可不填）
// KV：CACHE（B5-07 快取）
// Secret：AI_API_KEY（B5-01；本機放 .dev.vars，正式用 wrangler secret put 設定，不寫在任何程式裡）
import { fallbackMaze, builtinMaze, generateMaze, canReachExit } from '../../shared/maze.js';
import { fallbackWeapon, lastResortWeapon, makeWeapon, colorToElement } from '../../shared/element.js';
import { corsHeaders, isAllowedOrigin } from './cors.js';
import { askAI, withTimeout } from './ai.js';
import { sha256Hex, cacheKey, readCache, writeCache } from './cache.js';
import { handlePropImage } from './propimage.js';

// B2-01、B3-01：Base64 文字超過這個長度回 413
const MAX_IMAGE_CHARS = { maze: 1_000_000, weapon: 512_000 };
// B2-06、B3-05：問 AI 最多等多久；整支 API 最多多久
const AI_TIMEOUT_MS = { maze: 20_000, weapon: 12_000 };
const API_TIMEOUT_MS = { maze: 25_000, weapon: 28_000 };

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    // 瀏覽器在真正送出 POST 前，會先用 OPTIONS 問「可以呼叫嗎？」
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: isAllowedOrigin(origin, env) ? 204 : 403, headers: cors });
    }

    if (pathname === '/api/propimage') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed', hint: '請用 POST' }, 405, cors);
      if (origin && !isAllowedOrigin(origin, env)) return json({ error: 'origin_not_allowed' }, 403, cors);
      return handlePropImage(request, env, ctx, cors, readBody, json);
    }

    const aiOnly = { '/api/scene': 'scene', '/api/sketch': 'sketch' }[pathname];
    if (aiOnly) {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed', hint: '請用 POST' }, 405, cors);
      if (origin && !isAllowedOrigin(origin, env)) return json({ error: 'origin_not_allowed' }, 403, cors);
      return handleAiOnly(aiOnly, request, env, ctx, cors);
    }

    const api = { '/api/maze': 'maze', '/api/weapon': 'weapon' }[pathname];
    if (!api) return json({ error: 'not_found' }, 404, cors);
    if (request.method !== 'POST') return json({ error: 'method_not_allowed', hint: '請用 POST' }, 405, cors);

    // 不在白名單的網頁 → 直接拒絕，也省下 AI 額度。
    // 沒有 Origin 的請求（curl、伺服器）不是瀏覽器，CORS 管不到，照常處理。
    if (origin && !isAllowedOrigin(origin, env)) {
      log({ api, ms: 0, source: 'rejected', fallbackReason: 'origin_not_allowed' });
      return json({ error: 'origin_not_allowed' }, 403, cors);
    }

    return handle(api, request, env, ctx, cors);
  },
};

async function handle(api, request, env, ctx, cors) {
  const start = Date.now();
  const body = await readBody(request);
  // 武器的元素由物品的主色決定（8 元素顏色表），AI 只負責認物品、取名字
  if (api === 'weapon') body.element = colorToElement(Array.isArray(body.colors) ? body.colors[0] : null) || 'earth';

  if (typeof body.image === 'string' && body.image.length > MAX_IMAGE_CHARS[api]) {
    log({ api, ms: Date.now() - start, source: 'rejected', fallbackReason: 'image_too_large' });
    return json({ error: 'image_too_large', maxChars: MAX_IMAGE_CHARS[api] }, 413, cors);
  }

  let result;
  try {
    result = await withTimeout(produce(api, body, env, ctx), API_TIMEOUT_MS[api], 'api_timeout');
  } catch (err) {
    result = { data: fallback(api, body, err.reason || 'unknown_error'), cache: 'BYPASS' };
  }

  // B5-05：log 只記這 4 樣，不記照片、不記主色（B5-04）
  log({ api, ms: Date.now() - start, source: result.data.source, fallbackReason: result.data.fallbackReason });
  return json(result.data, 200, { ...cors, 'X-Cache': result.cache });
}

// 只靠 AI 的功能（沒有保底）：
//   /api/scene  照片 → 房間場景描述（3D 房間用）
//   /api/sketch 物品照片 → 簡單向量圖（武器卡上畫出物品的樣子）
// 失敗就回 502 和原因（網頁會改用自己的造型）。同一張圖 24 小時內走快取（B5-07）。
// log 一樣只記 4 個欄位（B5-05），照片不存不記（B5-04）。
const AI_ONLY = {
  scene:  { timeoutMs: 60_000, maxChars: MAX_IMAGE_CHARS.maze },   // 回答比較長，不受迷宮 25 秒的限制
  sketch: { timeoutMs: 30_000, maxChars: MAX_IMAGE_CHARS.weapon },
};
async function handleAiOnly(kind, request, env, ctx, cors) {
  const start = Date.now();
  const cfg = AI_ONLY[kind];
  const body = await readBody(request);
  if (typeof body.image !== 'string' || !body.image) return json({ error: 'no_image' }, 400, cors);
  if (body.image.length > cfg.maxChars) return json({ error: 'image_too_large', maxChars: cfg.maxChars }, 413, cors);

  const useCache = (env.FORCE_FALLBACK || 'off') === 'off';
  const key = useCache ? cacheKey(kind, await sha256Hex(body.image)) : null;
  if (useCache) {
    const cached = await readCache(env.CACHE, key);
    if (cached) {
      log({ api: kind, ms: Date.now() - start, source: 'ai', fallbackReason: null });
      return json({ version: 1, source: 'ai', ...cached }, 200, { ...cors, 'X-Cache': 'HIT' });
    }
  }
  try {
    const answer = await askAI(kind, body, env, cfg.timeoutMs);
    if (useCache) ctx.waitUntil(writeCache(env.CACHE, key, answer));
    log({ api: kind, ms: Date.now() - start, source: 'ai', fallbackReason: null });
    return json({ version: 1, source: 'ai', ...answer }, 200, { ...cors, 'X-Cache': useCache ? 'MISS' : 'BYPASS' });
  } catch (err) {
    const reason = err.reason || 'ai_error';
    log({ api: kind, ms: Date.now() - start, source: 'failed', fallbackReason: reason });
    return json({ error: `${kind}_failed`, reason }, 502, cors);
  }
}

// 產生結果。回傳 { data, cache: 'HIT'｜'MISS'｜'BYPASS' }
async function produce(api, body, env, ctx) {
  const force = env.FORCE_FALLBACK || 'off';
  if (force === 'always') return { data: fallback(api, body, 'forced'), cache: 'BYPASS' };
  if (typeof body.image !== 'string' || body.image.length === 0) {
    return { data: fallback(api, body, 'no_image'), cache: 'BYPASS' };
  }

  // FORCE_FALLBACK 在測試時，不讀也不寫快取，測試結果才準
  const useCache = force === 'off';
  const key = useCache ? cacheKey(api, await sha256Hex(body.image)) : null;

  if (useCache) {
    const cached = await readCache(env.CACHE, key);
    if (cached) return { data: build(api, cached, body), cache: 'HIT' };
  }

  let answer;
  try {
    answer = await askAI(api, body, env, AI_TIMEOUT_MS[api]);
  } catch (err) {
    return { data: fallback(api, body, err.reason || 'gemini_error'), cache: useCache ? 'MISS' : 'BYPASS' };
  }

  if (useCache) ctx.waitUntil(writeCache(env.CACHE, key, answer)); // 背景寫入，不拖慢回應
  return { data: build(api, answer, body), cache: useCache ? 'MISS' : 'BYPASS' };
}

// 用 AI（或快取）的答案組出完整結果
function build(api, answer, body) {
  if (api === 'weapon') return makeWeapon({ ...answer, source: 'ai', fallbackReason: null });

  // 迷宮格子一律由 Worker 畫，不讓 AI 畫；BFS 最多重試 3 次（B2-05）
  for (let i = 0; i < 3; i++) {
    const maze = generateMaze({
      glitchLevel: body.glitchLevel,
      seed: crypto.randomUUID().replace(/-/g, '').slice(0, 8),
      palette: answer.palette,
      themeTags: answer.themeTags,
      landmarks: answer.landmarks,
    });
    if (canReachExit(maze.grid, maze.spawns, maze.exit)) return { ...maze, source: 'ai', fallbackReason: null };
  }
  return fallback(api, body, 'unplayable');
}

// 保底（B4）；連保底都出錯 → 最後防線（B4-06）
function fallback(api, body, reason) {
  try {
    return api === 'maze'
      ? fallbackMaze({ colors: body.colors, glitchLevel: body.glitchLevel, reason })
      : fallbackWeapon(body.colors, reason);
  } catch {
    return api === 'maze' ? builtinMaze({ glitchLevel: body.glitchLevel, reason }) : lastResortWeapon(reason);
  }
}

// 讀 JSON；格式壞掉也不報錯，當成空的（B4-01：一定要有結果）
async function readBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function log({ api, ms, source, fallbackReason }) {
  console.log(JSON.stringify({ api, ms, source, fallbackReason }));
}
