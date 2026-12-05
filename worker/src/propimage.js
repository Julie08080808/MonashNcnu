// /api/propimage：把「物品名稱＋顏色」交給 OpenAI 畫成一張去背的寫實商品圖。
// Secret：OPENAI_API_KEY（用 `wrangler secret put OPENAI_API_KEY` 設定，不寫在程式裡）
// 變數（可選）：OPENAI_IMAGE_MODEL（預設 gpt-image-1）、OPENAI_IMAGE_QUALITY（預設 low，最便宜最快）
// 同一個名稱＋顏色 24 小時內走 KV 快取，不重複花錢。照片本身不會傳給 OpenAI，只傳文字描述。
import { sha256Hex, cacheKey, readCache, writeCache } from './cache.js';

const MODELS = ['gpt-image-2.6-flare', 'gpt-image-2.5-flare', 'gpt-image-1.5', 'gpt-image-2', 'gpt-image-1'];
const clean = (s, n) => String(s ?? '').replace(/[^\p{L}\p{N} _.,()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

export async function handlePropImage(request, env, ctx, cors, readBody, json) {
  const body = await readBody(request);
  const label = clean(body.label, 24), color = /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : '';
  if (!label) return json({ error: 'no_label' }, 400, cors);
  if (!env.OPENAI_API_KEY) return json({ error: 'propimage_failed', reason: 'openai_not_connected' }, 502, cors);

  const key = cacheKey('propimage', await sha256Hex(`v2|${label}|${color}`));
  const cached = await readCache(env.CACHE, key);
  if (cached?.png) return json({ version: 1, source: 'openai', png: cached.png }, 200, { ...cors, 'X-Cache': 'HIT' });

  const prompt = `Photorealistic studio product photo of one real-world physical object. The object is called "${label}" (a Chinese name; draw the actual object it names, e.g. 水壺 = a water bottle, 杯 = a cup). ${color ? `Its main color is ${color}. ` : ''}Never draw letters, characters or typography. Single object only, centered and fully visible, soft studio lighting, clean edges, transparent background, no hands, no floor shadow.`;
  // OpenAI 的圖片模型名稱常換：沒指定 OPENAI_IMAGE_MODEL 時，依序試這幾個，哪個存在就用哪個
  const models = env.OPENAI_IMAGE_MODEL ? [env.OPENAI_IMAGE_MODEL] : MODELS;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 55_000);
  let last = { reason: 'openai_http_400', detail: '' };
  try {
    for (const model of models) {
      for (const transparent of [true, false]) {
        const payload = { model, prompt, size: '1024x1024', quality: env.OPENAI_IMAGE_QUALITY || 'low', n: 1 };
        if (transparent) { payload.background = 'transparent'; payload.output_format = 'png'; }
        const res = await fetch('https://api.openai.com/v1/images/generations', {
          method: 'POST', signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}` },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          let code = '', detail = ''; try { const e = (await res.json())?.error; code = e?.code || ''; detail = String(e?.message || '').slice(0, 160); } catch {}
          last = { reason: res.status === 401 ? 'openai_auth' : res.status === 429 ? 'openai_quota' : res.status === 403 ? 'openai_forbidden' : `openai_http_${res.status}${code ? '_' + code : ''}`, detail };
          if (res.status === 401 || res.status === 429) return json({ error: 'propimage_failed', ...last }, 502, cors);
          if (/does not exist|not found|do not have access/i.test(detail)) break;   // 這個模型不存在 → 換下一個
          continue;                                                              // 其他 400：可能是不支援去背，不帶 background 再試一次
        }
        const data = await res.json(), b64 = data?.data?.[0]?.b64_json;
        if (typeof b64 !== 'string' || b64.length < 100) { last = { reason: 'invalid_format', detail: '' }; continue; }
        const png = 'data:image/png;base64,' + b64;
        ctx.waitUntil(writeCache(env.CACHE, key, { png }));
        return json({ version: 1, source: 'openai', model, transparent, png }, 200, { ...cors, 'X-Cache': 'MISS' });
      }
    }
    return json({ error: 'propimage_failed', ...last }, 502, cors);
  } catch (err) {
    return json({ error: 'propimage_failed', reason: ctrl.signal.aborted ? 'timeout' : 'openai_network' }, 502, cors);
  } finally { clearTimeout(timer); }
}
