// 照片辨識：先問組員 B 的 AI（ai/，Cloudflare Worker），失敗、斷網或太慢就用照片主色在手機上自己判斷，流程不會卡住。
//   analyzeScenePhoto(file) → { ok, reason?, spec: SceneSpec, colors, elements, source: 'ai'|'local' }
//   analyzeItemPhoto(file)  → { ok, reason?, element, objectLabel, weaponName, colors, source }
// element 是 8 元素：metal 金・wood 木・water 水・fire 火・earth 土・thunder 雷・light 光・dark 暗（ai/shared/colorRules.js）
import { DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { compressImage, PRESETS } from '../ai/lib/image.js';
import { requestScene, requestWeapon } from '../ai/lib/api.js';
import { cooldownRemaining } from '../ai/lib/cooldown.js';
import { colorToElement, ELEMENTS } from '../ai/shared/element.js';

const SCENE_AI_TIMEOUT_MS = 25000; // 場景照片階段只有 90 秒，AI 等太久就改用本機判斷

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

/** 場景照片 → SceneSpec。規則：照片裡至少要有兩種元素（AI：兩種以上物件；本機：兩種以上主色，各占 8% 以上）。 */
export async function analyzeScenePhoto(file) {
  const local = await dominantColors(file);
  const big = local.filter(c => c.share >= .08);
  let img = null;
  try { img = await compressImage(file, PRESETS.street); } catch (err) { console.warn('[recognition] 壓縮失敗', err); }
  if (img) {
    try {
      const ai = await requestScene({ image: img.base64, colors: img.colors }, { timeoutMs: SCENE_AI_TIMEOUT_MS });
      const kinds = [...new Set((ai.objects || []).map(o => o.name).filter(Boolean))];
      if (kinds.length < 2 && big.length < 2) return { ok: false, reason: `只辨識到 ${kinds.length} 種元素（${kinds.join('、') || '無'}），請拍包含至少兩種物件的照片`, colors: kinds, source: 'ai' };
      const type = templateFor(ai.sceneType, kinds, ai.indoor);
      const palette = (ai.palette || []).filter(h => /^#[0-9a-f]{6}$/i.test(h));
      const spec = specFor(type, palette[0], palette[1] || palette[0], ai.sceneType);
      const placed = photoObjects(ai.objects || [], spec);
      return { ok: true, spec, colors: kinds, elements: kinds.map(k => ({ kind: k })), sceneType: ai.sceneType, placed, templateType: type, source: 'ai' };
    } catch (err) {
      console.warn('[recognition] 場景 AI 失敗，改用本機判斷', err.reason || err.message);
    }
  }
  if (big.length < 2) return { ok: false, reason: `只辨識到 ${big.length} 種主要元素，請拍包含至少兩種物件/顏色的照片`, colors: big.map(c => c.name), source: 'local' };
  const score = { park: 0, city: 0, night_market: 0 };
  for (const c of big) {
    if (['green', 'brown', 'yellow'].includes(c.name)) score.park += c.share;
    else if (['blue', 'cyan', 'gray', 'white', 'black'].includes(c.name)) score.city += c.share;
    else score.night_market += c.share;
  }
  const type = Object.entries(score).sort((a, b) => b[1] - a[1])[0][0];
  const vivid = big.filter(c => !['gray', 'black', 'white', 'brown'].includes(c.name));
  return { ok: true, spec: specFor(type, vivid[0]?.hex, vivid[1]?.hex || vivid[0]?.hex), colors: big.map(c => c.name), elements: big.map(c => ({ kind: c.name, share: +c.share.toFixed(2) })), source: 'local' };
}

// AI 回傳的場景類型（中文，例如「夜市巷弄」「公園」「十字路口」）→ 我們的三個模板
const SCENE_WORDS = {
  night_market: ['夜市', '市場', '攤', '小吃', '商店街', '廟', '燈籠', '餐', '店'],
  park: ['公園', '森林', '樹', '草', '花', '山', '河', '湖', '海', '田', '庭園', '校園', '操場', '自然'],
  city: ['街', '路', '城市', '大樓', '十字路口', '車', '捷運', '車站', '辦公', '建築', '教室', '室內', '房間'],
};
function templateFor(sceneType = '', objects = [], indoor = false) {
  const text = [sceneType, ...objects].join(' ');
  let best = indoor ? 'city' : 'night_market', bestScore = 0;
  for (const [type, words] of Object.entries(SCENE_WORDS)) {
    const score = words.filter(w => text.includes(w)).length + (sceneType && words.some(w => sceneType.includes(w)) ? 2 : 0);
    if (score > bestScore) { best = type; bestScore = score; }
  }
  return best;
}
function specFor(type, accent, light, label) {
  const def = DEFAULT_TEMPLATES[type];
  return {
    ...structuredClone(def), sceneId: `photo_${type}`, label: label || undefined,
    theme: { ...def.theme, accentColor: brighten(accent) || def.theme.accentColor, lightColor: brighten(light, .35) || def.theme.lightColor },
  };
}
// AI 認出的物件（中文名稱）→ 場景引擎畫得出來的 3D 物件
const OBJECT_WORDS = [
  ['tree', ['樹', '椰子', '竹']], ['bush', ['草叢', '灌木', '草']], ['flowerbed', ['花圃', '花壇', '花']], ['hedge', ['樹籬', '圍籬', '籬笆', '欄杆', '柵欄']],
  ['planter', ['盆栽', '花盆', '植物', '盆']], ['rock', ['石頭', '岩', '石']], ['pond', ['池塘', '湖', '水池', '河']], ['fountain', ['噴水池', '噴泉']],
  ['gazebo', ['涼亭', '亭']], ['bench', ['長椅', '椅', '沙發']], ['stone_lantern', ['石燈']], ['lantern_string', ['燈串', '彩旗', '旗']],
  ['lantern', ['燈籠']], ['street_lamp', ['路燈', '燈']], ['traffic_light', ['紅綠燈', '號誌']], ['utility_pole', ['電線桿', '電線', '桿']],
  ['bus_stop', ['公車站', '站牌']], ['van', ['汽車', '貨車', '卡車', '公車', '計程車', '車']], ['scooter', ['機車', '摩托車', '腳踏車', '單車', '自行車']],
  ['traffic_cone', ['三角錐', '路障', '錐']], ['trash_bin', ['垃圾桶', '回收']], ['vending_machine', ['販賣機', '自動販賣', '冰箱']],
  ['stall', ['攤位', '攤販', '攤', '帳篷', '棚']], ['food_cart', ['推車', '餐車']], ['table_set', ['桌', '餐桌', '書桌', '課桌']],
  ['signboard', ['招牌', '看板', '海報', '黑板', '白板', '螢幕', '電視', '標誌', '牌']], ['a_frame', ['立牌', '菜單']],
  ['goods_rack', ['貨架', '書架', '櫃', '架']], ['crate_stack', ['箱', '紙箱', '包裹', '書包', '袋']], ['power_box', ['電箱', '配電', '機器', '冷氣']],
];
const BUILDING_WORDS = [['convenience', ['便利商店', '超商']], ['cafe', ['咖啡']], ['noodle', ['餐廳', '麵', '小吃店']], ['apartment', ['大樓', '公寓', '住宅', '房子', '建築', '樓']], ['shop', ['商店', '店', '屋']]];
/** 用「最長的符合關鍵字」決定：機車 → 機車（不是 車），樹籬 → 圍籬（不是 樹），噴水池 → 噴水池（不是 水池） */
const match = (name, table) => {
  let best = null, len = 0;
  for (const [type, words] of table) for (const w of words) if (w.length > len && name.includes(w)) { best = type; len = w.length; }
  return best;
};

/** 把照片裡的物件放進場景：同類型取代模板原本的數量並套照片顏色；回傳實際放了什麼（給玩家看） */
function photoObjects(objects, spec) {
  const placed = [], byType = new Map();
  for (const o of objects) {
    const name = String(o?.name || ''); if (!name) continue;
    const count = Math.max(1, Math.min(50, Number(o.count) || 1));
    const bld = match(name, BUILDING_WORDS);
    if (bld) { spec.buildings = [...(spec.buildings || [])]; spec.buildings.unshift({ variant: bld === 'shop' ? undefined : bld, type: 'shop' }); placed.push({ name, type: 'building', n: 1 }); continue; }
    const type = match(name, OBJECT_WORDS); if (!type) continue;
    const n = Math.max(2, Math.min(type === 'tree' ? 24 : 10, Math.round(count * 1.5)));
    const prev = byType.get(type);
    if (prev) { prev.quantity = Math.min(30, prev.quantity + n); continue; }
    const obj = { type, quantity: n, color: /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : undefined, fromPhoto: name };
    byType.set(type, obj); placed.push({ name, type, n });
  }
  if (byType.size) spec.objects = [...byType.values(), ...spec.objects.filter(o => !byType.has(o.type))];
  for (const p of placed) p.n = byType.get(p.type)?.quantity ?? p.n;
  return placed;
}

function brighten(hex, k = .2) {
  if (!hex) return null;
  const n = parseInt(hex.slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255], max = Math.max(...ch, 1);
  return '#' + ch.map(v => Math.min(255, Math.round(v / max * 255 * (1 - k) + 255 * k)).toString(16).padStart(2, '0')).join('');
}

/**
 * 道具照片 → 8 元素之一（由物品主色決定）＋ AI 認出的物品名稱。
 * B 的 requestWeapon 斷網、逾時會自己在手機產生結果，所以幾乎不會失敗；
 * 唯一的例外是拍照冷卻（8 秒）：回傳 ok:false 和剩幾秒。
 */
export async function analyzeItemPhoto(file, { onWait = () => {} } = {}) {
  let img = null;
  try { img = await compressImage(file, PRESETS.item); } catch (err) { console.warn('[recognition] 壓縮失敗', err); }
  if (img) {
    // 連拍時排隊：前一張還在冷卻（8 秒）就倒數等它，不用玩家重拍
    for (let left = cooldownRemaining(); left > 0; left = cooldownRemaining()) {
      onWait(Math.ceil(left / 1000));
      await new Promise(r => setTimeout(r, Math.min(left, 1000)));
    }
    onWait(0);
    try {
      const w = await requestWeapon({ image: img.base64, colors: img.colors });
      return { ok: true, element: w.element, objectLabel: w.objectLabel, weaponName: w.weaponName, colors: img.colors, source: w.source };
    } catch (err) {
      if (err.code === 'COOLDOWN') return { ok: false, reason: `拍照冷卻中，${Math.ceil(err.remainingMs / 1000)} 秒後再拍` };
      console.warn('[recognition] 道具辨識失敗，改用本機判斷', err);
    }
  }
  const top = (await dominantColors(file))[0];
  const element = (top && colorToElement(top.hex)) || null;
  if (!element) return { ok: false, reason: '辨識不到顏色，請重拍' };
  return { ok: true, element, objectLabel: ELEMENTS[element] ? `${ELEMENTS[element].zh}色物品` : '物品', weaponName: null, colors: [top.hex], source: 'local' };
}

// 合併場景照片搬到 game/scene.js（後端也要用，那個檔案不需要瀏覽器）；這裡保留轉出，舊的 import 不會壞
export { mergeSceneSpecs } from './scene.js';
