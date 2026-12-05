// 圖片辨識的「替身」（mock）。B 的辨識 API 完成前，用照片的主要顏色做簡單分析，讓整個流程能跑通。
// 換成正式版：把 analyzeScenePhoto / analyzeItemPhoto 改成呼叫 B 的 API，回傳格式保持一樣即可。
//   analyzeScenePhoto(file) → { ok, reason?, spec: SceneSpec, colors: [...], elements: [...] }
//   analyzeItemPhoto(file)  → { ok, colors: ['red', ...], features: ['cup', ...], confidence }
import { DEFAULT_TEMPLATES } from '../engine/world-generator.js';

const NAMED = [ // hue ranges → color names used by data/items.json
  ['red', 0, 15], ['orange', 15, 40], ['yellow', 40, 65], ['green', 65, 165], ['cyan', 165, 200],
  ['blue', 200, 250], ['purple', 250, 290], ['pink', 290, 340], ['red', 340, 361],
];

async function pixels(file, size = 40) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, size, size); bmp.close?.();
  return g.getImageData(0, 0, size, size).data;
}
function nameOf(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 510, d = max - min, s = max ? d / max : 0;
  if (l > .85 && s < .2) return 'white';
  if (l < .16) return 'black';
  if (s < .18) return 'gray';
  let h = 0;
  if (d) { h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360; }
  if (h > 15 && h < 45 && l < .45) return 'brown';
  return NAMED.find(([, a, z]) => h >= a && h < z)[0];
}
/** Dominant colors: [{ name, share, hex }] sorted by share. */
export async function dominantColors(file) {
  const d = await pixels(file), bins = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const n = nameOf(d[i], d[i + 1], d[i + 2]);
    const b = bins.get(n) || { name: n, count: 0, r: 0, g: 0, b: 0 }; b.count++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; bins.set(n, b);
  }
  const total = d.length / 4;
  return [...bins.values()].sort((a, b) => b.count - a.count).map(b => ({
    name: b.name, share: b.count / total,
    hex: '#' + [b.r, b.g, b.b].map(v => Math.round(v / b.count).toString(16).padStart(2, '0')).join(''),
  }));
}

/** Scene photo → SceneSpec. Mock rule: "≥2 元素" ≈ at least two colour groups each covering ≥8% of the photo. */
export async function analyzeScenePhoto(file) {
  const cols = await dominantColors(file);
  const big = cols.filter(c => c.share >= .08);
  if (big.length < 2) return { ok: false, reason: `只辨識到 ${big.length} 種主要元素，請拍包含至少兩種物件/顏色的照片`, colors: big };
  const score = { park: 0, city: 0, night_market: 0 };
  for (const c of big) {
    if (['green', 'brown', 'yellow'].includes(c.name)) score.park += c.share;
    else if (['blue', 'cyan', 'gray', 'white', 'black'].includes(c.name)) score.city += c.share;
    else score.night_market += c.share;
  }
  const type = Object.entries(score).sort((a, b) => b[1] - a[1])[0][0];
  const def = DEFAULT_TEMPLATES[type];
  const vivid = big.filter(c => !['gray', 'black', 'white', 'brown'].includes(c.name));
  const spec = {
    ...structuredClone(def), sceneId: `photo_${type}`,
    theme: { ...def.theme, accentColor: brighten(vivid[0]?.hex) || def.theme.accentColor, lightColor: brighten(vivid[1]?.hex || vivid[0]?.hex, .35) || def.theme.lightColor },
  };
  return { ok: true, spec, colors: big.map(c => c.name), elements: big.map(c => ({ kind: c.name, share: +c.share.toFixed(2) })), mock: true };
}
function brighten(hex, k = .2) {
  if (!hex) return null;
  const n = parseInt(hex.slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255], max = Math.max(...ch, 1);
  return '#' + ch.map(v => Math.min(255, Math.round(v / max * 255 * (1 - k) + 255 * k)).toString(16).padStart(2, '0')).join('');
}

/** Item photo → { colors, features }. The mock can only see colours; B's model will add object features. */
export async function analyzeItemPhoto(file) {
  const cols = (await dominantColors(file)).filter(c => c.share >= .1).slice(0, 3);
  return { ok: cols.length > 0, colors: cols.map(c => c.name), features: [], confidence: .4, mock: true };
}

/** 2–6 player photos → at most `max` regions (the map gets one 40 m region per spec). Same type photos merge. */
export function mergeSceneSpecs(specs, max = 3) {
  const out = [];
  for (const s of specs) {
    const same = out.find(o => o.sceneType === s.sceneType);
    if (same && (out.length >= max || specs.length > max)) { same.theme.lightColor = s.theme?.lightColor || same.theme.lightColor; continue; }
    if (out.length < max) out.push(structuredClone(s));
    else out[out.length - 1].theme.lightColor = s.theme?.lightColor || out[out.length - 1].theme.lightColor;
  }
  return out.length ? out : [structuredClone(DEFAULT_TEMPLATES.night_market)];
}
