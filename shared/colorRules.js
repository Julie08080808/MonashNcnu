// 顏色 → 元素（8 種）：依「1.2 RGB 顏色辨識範圍」表
//
//   classifyColor('#e6c832') → { element: 'metal', zh: '金', matches: [...], nearest: ... }
//
// 武器的元素由這份表決定（shared/element.js 的 colorToElement 會呼叫它），開發頁的小工具也用它。
// 這是初步辨識門檻，之後仍需要透過實際手機拍照調整。

export const ELEMENTS8 = [
  //  key       中文  R            G            B            代表色
  { key: 'metal',   zh: '金', r: [170, 255], g: [145, 255], b: [0, 145],   color: '#e6c832' },
  { key: 'wood',    zh: '木', r: [0, 155],   g: [75, 255],  b: [0, 155],   color: '#3e9a3a' },
  { key: 'water',   zh: '水', r: [0, 150],   g: [40, 220],  b: [120, 255], color: '#2a72e5' },
  { key: 'fire',    zh: '火', r: [155, 255], g: [0, 150],   b: [0, 110],   color: '#e83c24' },
  { key: 'earth',   zh: '土', r: [65, 180],  g: [35, 140],  b: [15, 110],  color: '#946234' },
  { key: 'thunder', zh: '雷', r: [90, 230],  g: [0, 145],   b: [120, 255], color: '#9b3fe8' },
  { key: 'light',   zh: '光', r: [220, 255], g: [220, 255], b: [220, 255], color: '#ffffff' },
  { key: 'dark',    zh: '暗', r: [0, 40],    g: [0, 40],    b: [0, 40],    color: '#1a1a1a' },
];

const inRange = (v, [lo, hi]) => v >= lo && v <= hi;

/** 這個顏色符合哪些元素的 RGB 範圍（含額外條件） */
function matchesOf([r, g, b]) {
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  return ELEMENTS8.filter(e => {
    if (!inRange(r, e.r) || !inRange(g, e.g) || !inRange(b, e.b)) return false;
    if (e.key === 'thunder') return r - g >= 30 && b - g >= 40;     // 紫色額外條件
    if (e.key === 'light' || e.key === 'dark') return spread <= 30;  // 白、黑：R G B 差距不超過 30
    return true;
  });
}

/**
 * @param {string} hex '#rrggbb'
 * @returns {{element: string|null, zh: string, matches: string[], nearest: string, rgb: number[]}|null}
 *   element 為 null 代表不在任何範圍內（無法判定），nearest 是最接近的元素
 */
export function classifyColor(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(String(hex))) return null;
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const dist = e => {
    const c = [1, 3, 5].map(i => parseInt(e.color.slice(i, i + 2), 16));
    return Math.hypot(rgb[0] - c[0], rgb[1] - c[1], rgb[2] - c[2]);
  };
  const byDistance = [...ELEMENTS8].sort((a, b) => dist(a) - dist(b));
  const matches = matchesOf(rgb);
  // 有額外條件的（暗、光、雷）優先；其他重疊時選最接近代表色的
  const special = matches.find(e => ['dark', 'light', 'thunder'].includes(e.key));
  const pick = special || [...matches].sort((a, b) => dist(a) - dist(b))[0] || null;
  return {
    element: pick ? pick.key : null,
    zh: pick ? pick.zh : '無法判定',
    matches: matches.map(e => e.zh),
    nearest: byDistance[0].zh,
    rgb,
  };
}
