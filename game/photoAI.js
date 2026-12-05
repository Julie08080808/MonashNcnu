// 拍照辨識：把照片縮小壓縮，送給你原本的 AI 後端（POST /api/weapon），拿回「物品名稱＋顏色」。
// AI 壞掉、斷網或太慢時，用照片的主色保底（名稱叫「神秘物品」），所以拍照一定有結果。
//   recognizeItem(file) → { ok:true, label:'水杯', color:'#2a72e5', element:'水', parts:[…]|null, source:'ai'|'fallback' }
//   parts＝AI 照著照片畫的物品向量圖（/api/sketch），對戰時掉在地上的道具就長這樣；畫不出來就是 null（改用名稱對應的簡單造型）
import { compressImage, PRESETS } from '../web/lib/image.js';
import { cleanParts } from './sketch.js';

const API_DEFAULT = 'https://glitch-street-api.jw0211910.workers.dev';
const TIMEOUT_MS = 30_000, SKETCH_TIMEOUT_MS = 30_000, PROPIMAGE_TIMEOUT_MS = 60_000;

export function apiBase() {
  const fromUrl = new URLSearchParams(location.search).get('api');
  return (fromUrl || API_DEFAULT).replace(/\/+$/, '');
}

export async function recognizeItem(file) {
  let img;
  try { img = await compressImage(file, PRESETS.item); }
  catch (err) { console.warn('[photoAI] 照片無法讀取', err); return { ok: false, reason: '照片無法讀取，請重拍' }; }
  const mainColor = img.colors?.[0] || '#c9b458';
  // AI 服務一次只吃得下一張：同時送兩個請求會被擋（quota）。所以排隊、先問名稱再要圖案，
  // 圖案偶爾會回壞格式或太忙，失敗就等一下再試（最多 3 次）
  const [word, sketch, pic] = await enqueue(async () => {
    let w = await post('/api/weapon', { image: img.base64, colors: img.colors }, TIMEOUT_MS);
    if (w && w.source !== 'ai') { await new Promise(ok => setTimeout(ok, 1500)); w = (await post('/api/weapon', { image: img.base64, colors: img.colors }, TIMEOUT_MS)) || w; }   // 名稱是備用猜測：再問一次
    // 優先：用「名稱＋顏色」請 OpenAI 畫一張寫實的去背圖（需要 Worker 設定 OPENAI_API_KEY）；失敗才用 AI 的簡單向量圖
    const label = String(w?.objectLabel || '').trim();
    let png = null;
    if (label) { const r = await post('/api/propimage', { label, color: img.colors?.[0] }, PROPIMAGE_TIMEOUT_MS); if (r?.png) png = await shrink(r.png, 144).catch(() => null); }
    let sk = null;
    if (!png) for (let i = 0; i < 3 && !sk; i++) {
      if (i) await new Promise(ok => setTimeout(ok, 1200 * i));
      sk = await post('/api/sketch', { image: img.base64, colors: img.colors }, SKETCH_TIMEOUT_MS);
    }
    return [w, sk, png];
  });
  const parts = cleanParts(sketch?.parts);
  if (!word) return { ok: true, label: '神秘物品', color: mainColor, element: '', parts, image: pic, source: 'fallback', colors: img.colors };
  return { ok: true, label: String(word.objectLabel || '神秘物品'), color: img.colors?.[0] || (/^#[0-9a-f]{6}$/i.test(word.color) ? word.color : mainColor), element: word.elementZh || '', parts, image: pic, source: word.source === 'ai' ? 'ai' : 'fallback', colors: img.colors };
}

let _q = Promise.resolve();
function enqueue(fn) { const r = _q.then(fn, fn); _q = r.catch(() => {}); return r; }

async function post(path, body, timeoutMs) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(apiBase() + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) { let why = ''; try { why = (await res.json()).reason || ''; } catch {} throw new Error('HTTP ' + res.status + (why ? ' ' + why : '')); }
    return await res.json();
  } catch (err) { console.warn('[photoAI]', path, '失敗', err); return null; }
  finally { clearTimeout(timer); }
}

/** 把 OpenAI 回來的大圖縮成 size×size 的 PNG（透明背景），才傳得過即時連線 */
function shrink(dataUrl, size) {
  return new Promise((ok, bad) => {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d');
      const k = Math.min(size / im.width, size / im.height); x.imageSmoothingQuality = 'high';
      x.drawImage(im, (size - im.width * k) / 2, (size - im.height * k) / 2, im.width * k, im.height * k);
      ok(c.toDataURL('image/png'));
    };
    im.onerror = bad; im.src = dataUrl;
  });
}
