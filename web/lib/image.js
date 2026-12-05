// B1 拍照與壓縮：共用函式（B2 街景、B3 物品都用這一份）
//
//   compressImage(file, { maxEdge, quality }) → 縮圖＋壓縮＋算主色
//   extractColors(canvas)                     → 最多 5 個主色，例如 ["#3a5f8c", …]
//
// 用法：
//   import { compressImage, PRESETS } from './lib/image.js';
//   const r = await compressImage(file, PRESETS.street);
//   fetch('/api/maze', { method: 'POST', body: JSON.stringify({ image: r.base64, colors: r.colors, glitchLevel }) });

// 預設值（B1-03、B1-04）。KB 用 1000 算，比 1024 嚴格一點，比較保險。
export const PRESETS = {
  street: { maxEdge: 1024, quality: 0.7, fallbackQuality: 0.5, maxBytes: 300 * 1000 },
  // subject：第一個主色取「物品本身」而不是背景，保底判斷五行才準（B4-05）
  item:   { maxEdge: 768,  quality: 0.7, fallbackQuality: 0.5, maxBytes: 150 * 1000, subject: true },
};

// B1-06：打不開時顯示的文字
export const UNSUPPORTED_MESSAGE = '請改用相簿選擇 JPG／PNG';

/**
 * 把照片縮小、轉正、壓成 JPEG，順便算主色。
 * @param {File|Blob} file 使用者選的照片
 * @param {object} options { maxEdge, quality, fallbackQuality?, maxBytes?, subject? }
 * @returns {Promise<{blob, base64, width, height, bytes, quality, colors, ms, originalBytes}>}
 *   base64 不含 "data:image/jpeg;base64," 開頭，可以直接放進 JSON 的 image 欄位。
 */
export async function compressImage(file, options = {}) {
  const start = performance.now();
  const {
    maxEdge = 1024,
    quality = 0.7,
    fallbackQuality = 0.5,
    maxBytes = Infinity,
  } = options;

  // 1. 解碼圖片，並依照 EXIF 轉正（B1-05）
  const source = await decodeImage(file);

  // 2. 算出縮小後的寬高，比例不變（B1-03）
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  let width = Math.max(1, Math.round(source.width * scale));
  let height = Math.max(1, Math.round(source.height * scale));

  let canvas, blob, usedQuality;
  // 3. 壓縮（B1-04）：先用 0.7，太大降到 0.5。
  //    極少數情況（例如滿是雜訊的照片）0.5 還是太大，就把尺寸再縮小 15% 重試，保證不超過上限。
  for (let attempt = 0; attempt < 6; attempt++) {
    canvas = drawToCanvas(source.image, width, height);
    usedQuality = quality;
    blob = await canvasToJpeg(canvas, quality);
    if (blob.size > maxBytes) {
      usedQuality = fallbackQuality;
      blob = await canvasToJpeg(canvas, fallbackQuality);
    }
    if (blob.size <= maxBytes) break;
    width = Math.max(1, Math.round(width * 0.85));
    height = Math.max(1, Math.round(height * 0.85));
  }
  source.close();

  // 4. 算主色（B1-10）：壓縮時本來就有 canvas，順便算
  const colors = extractColors(canvas, { subject: !!options.subject });
  const base64 = await blobToBase64(blob);

  return {
    blob,
    base64,
    width,
    height,
    bytes: blob.size,
    quality: usedQuality,
    colors,
    ms: Math.round(performance.now() - start),
    originalBytes: file.size,
  };
}

/**
 * 從 canvas 算出最多 5 個主色（B1-10）。
 * 做法：先縮成 64×64 小圖，把相近的顏色分到同一格，數哪幾格最多，太像的顏色只留一個。
 *
 * subject: true（物品模式用）→ 第一個顏色改成「物品本身的顏色」：
 *   拍物品時，畫面最多的顏色常常是背景（桌面、牆壁），保底用第一個主色判斷五行就會錯。
 *   所以先看四周邊緣最多的顏色（＝背景），再從畫面中間找「和背景不像」的最多顏色，放在第一個。
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{max?: number, subject?: boolean}} options
 * @returns {string[]} 例如 ["#3a5f8c", "#c9b458"]
 */
export function extractColors(canvas, { max = 5, subject = false } = {}) {
  const size = 64;
  const small = document.createElement('canvas');
  small.width = size;
  small.height = size;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  const all = rankColors(data, size, () => true);
  let ordered = all;

  if (subject) {
    const edge = 6;                         // 外圈 6 格（約 10%）當背景
    const lo = size / 4, hi = size * 3 / 4; // 中間一半當物品
    const background = rankColors(data, size, (x, y) => x < edge || y < edge || x >= size - edge || y >= size - edge)[0];
    // 中間的顏色分粗一點（同一個物品的漸層、反光算同一色），
    // 再依「數量 ×（0.35 + 鮮豔度）」排序：白標籤、灰陰影比較不會搶走物品本身的顏色
    const center = rankColors(data, size, (x, y) => x >= lo && x < hi && y >= lo && y < hi, 5, true)
      .filter(c => !background || colorDistance(c, background) >= 48);
    const main = center[0] || rankColors(data, size, (x, y) => x >= lo && x < hi && y >= lo && y < hi)[0];
    if (main) ordered = [main, ...all];
  }

  const picked = [];
  for (const color of ordered) {
    const tooClose = picked.some(p => colorDistance(p, color) < 48);
    if (!tooClose) picked.push(color);
    if (picked.length >= max) break;
  }
  return picked.map(toHex);
}

// 把符合條件的像素分組（shift=4：每個通道 16 段；shift=5：8 段），依數量由多到少排好，回傳每組的平均顏色
// preferVivid：排序時鮮豔的顏色加分
function rankColors(data, size, include, shift = 4, preferVivid = false) {
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue; // 透明的不算
    const p = i / 4;
    if (!include(p % size, Math.floor(p / size))) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> shift) << 16) | ((g >> shift) << 8) | (b >> shift);
    const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bucket.count++;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  const score = k => preferVivid ? k.count * (0.35 + saturation(k.r / k.count, k.g / k.count, k.b / k.count)) : k.count;
  return [...buckets.values()]
    .sort((a, b) => score(b) - score(a))
    .map(k => [k.r / k.count, k.g / k.count, k.b / k.count]);
}

// 鮮豔度 0～1（HSV 的 S）
function saturation(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

// ───────── 以下是內部小工具 ─────────

// 解碼圖片：先試 createImageBitmap（會自動依 EXIF 轉正），不支援就用 <img>
async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // 有些瀏覽器不支援這個選項，或不支援這種格式 → 改用 <img> 再試一次
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.style.imageOrientation = 'from-image'; // 現代瀏覽器預設就會依 EXIF 轉正
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = url;
    });
    if (!img.naturalWidth) throw new Error('decode failed');
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } catch {
    const err = new Error(UNSUPPORTED_MESSAGE);
    err.code = 'UNSUPPORTED_IMAGE';
    throw err;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawToCanvas(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  // JPEG 沒有透明，PNG 的透明部分先塗白色，不然會變黑
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, width, height);
  return canvas;
}

function canvasToJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('壓縮失敗'))), 'image/jpeg', quality);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function colorDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function toHex([r, g, b]) {
  return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
}
