// 物品 → 畫出來的物品（寫實一點的光影，沒有表情）
//
//   toyFor(weapon, color) → { type, color }   依 AI 給的物品名稱挑造型，顏色用照片裡物品的顏色
//   drawToy(ctx, toy, now)                   在 (0, 0) 畫出物品：底部中心在原點、往上長，高度約 200
//
// 造型：bottle 水壺／瓶子、cup 杯子、utensil 湯匙刀叉、plant 植物、lighter 打火機、candle 蠟燭、rock 石頭

const KEYWORDS = [
  ['cup', /杯|馬克|碗/],
  ['bottle', /瓶|壺|罐|保溫|水|飲料|液/],
  ['utensil', /匙|叉|刀|筷|剪|鑰匙|硬幣|金屬|鐵|鋼|銀/],
  ['plant', /植|葉|花|草|盆栽|樹|木|竹|紙|書|筆/],
  ['lighter', /打火機|火柴|發熱|電池|手機/],
  ['candle', /蠟燭|燈|光|火/],
  ['rock', /石|磚|陶|土|布|衣|沙|泥|岩/],
];
const BY_ELEMENT = { metal: 'utensil', wood: 'plant', water: 'bottle', fire: 'candle', earth: 'rock' };

export function toyFor(weapon, color) {
  const label = String(weapon.objectLabel || '');
  const hit = KEYWORDS.find(([, re]) => re.test(label));
  return { type: hit ? hit[0] : (BY_ELEMENT[weapon.element] || 'rock'), color: color || weapon.color };
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {{type: string, color: string}} toy
 * @param {number} now 時間（毫秒），火焰跳動、蒸氣、葉子搖擺用
 */
export function drawToy(c, toy, now) {
  const col = toy.color;
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.lineWidth = 2.5;
  c.strokeStyle = shade(col, -0.55);
  (DRAW[toy.type] || DRAW.rock)(c, col, now);
  c.restore();
}

// 圓柱形的光影：左邊亮、中間本色、右邊暗
function body(c, col, x0 = -70, x1 = 70) {
  const g = c.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, shade(col, -0.25));
  g.addColorStop(0.22, shade(col, 0.35));
  g.addColorStop(0.45, col);
  g.addColorStop(1, shade(col, -0.45));
  return g;
}

const DRAW = {
  bottle(c, col, now) {
    fill(c, () => c.roundRect(-34, -150, 68, 150, 18), body(c, col, -34, 34));
    fill(c, () => { c.moveTo(-34, -132); c.quadraticCurveTo(-34, -168, -16, -172); c.lineTo(16, -172); c.quadraticCurveTo(34, -168, 34, -132); }, body(c, col, -34, 34));
    fill(c, () => c.roundRect(-22, -200, 44, 32, 8), body(c, '#2b2f36', -22, 22));
    // 標籤＋反光
    c.save(); c.globalAlpha = .85; fill(c, () => c.rect(-34, -100, 68, 38), body(c, shade(col, .55), -34, 34)); c.restore();
    highlight(c, -20, -140, 115);
    contact(c, 40);
  },
  cup(c, col) {
    c.save(); c.lineWidth = 12; c.strokeStyle = shade(col, -.2); c.beginPath(); c.ellipse(46, -70, 26, 30, 0, -1.4, 1.4); c.stroke(); c.restore();
    fill(c, () => { c.moveTo(-52, -140); c.lineTo(52, -140); c.lineTo(42, 0); c.lineTo(-42, 0); c.closePath(); }, body(c, col, -52, 52));
    fill(c, () => c.ellipse(0, -140, 52, 12, 0, 0, Math.PI * 2), shade(col, -.5));
    c.save(); c.fillStyle = 'rgba(90, 50, 30, .9)'; c.beginPath(); c.ellipse(0, -138, 44, 8, 0, 0, Math.PI * 2); c.fill(); c.restore();
    highlight(c, -36, -128, 100);
    contact(c, 46);
  },
  utensil(c, col) {
    const metal = mixHex(col, '#d8dbe2', .5);
    fill(c, () => c.roundRect(-9, -120, 18, 120, 9), body(c, metal, -9, 9));
    const g = c.createRadialGradient(-12, -180, 4, 0, -165, 55);
    g.addColorStop(0, '#ffffff'); g.addColorStop(.35, metal); g.addColorStop(1, shade(metal, -.45));
    fill(c, () => c.ellipse(0, -165, 38, 52, 0, 0, Math.PI * 2), g);
    contact(c, 22);
  },
  plant(c, col, now) {
    const sway = Math.sin(now / 600) * .05;
    c.save();
    c.translate(0, -78);
    c.rotate(sway);
    for (const [a, len] of [[-.9, 70], [-.35, 92], [.25, 88], [.85, 68]]) {
      c.save(); c.rotate(a);
      fill(c, () => c.ellipse(0, -len / 2 - 10, 20, len / 2, 0, 0, Math.PI * 2), body(c, col, -20, 20));
      c.strokeStyle = shade(col, -.4); c.lineWidth = 2; c.beginPath(); c.moveTo(0, -12); c.lineTo(0, -len); c.stroke();
      c.restore();
    }
    c.restore();
    fill(c, () => { c.moveTo(-46, -82); c.lineTo(46, -82); c.lineTo(36, 0); c.lineTo(-36, 0); c.closePath(); }, body(c, '#b8603a', -46, 46));
    fill(c, () => c.roundRect(-52, -92, 104, 20, 6), body(c, '#9c4c2a', -52, 52));
    contact(c, 42);
  },
  lighter(c, col, now) {
    flame(c, 0, -150, now, 1);
    fill(c, () => c.roundRect(-30, -150, 60, 26, 5), body(c, '#b9bcc6', -30, 30));
    fill(c, () => c.roundRect(-36, -128, 72, 128, 14), body(c, col, -36, 36));
    highlight(c, -24, -118, 100);
    contact(c, 40);
  },
  candle(c, col, now) {
    flame(c, 0, -150, now, 1.1);
    c.save(); c.strokeStyle = '#222'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, -140); c.lineTo(0, -126); c.stroke(); c.restore();
    fill(c, () => c.roundRect(-34, -128, 68, 128, 10), body(c, col, -34, 34));
    fill(c, () => { c.moveTo(-34, -118); c.quadraticCurveTo(-22, -96, -14, -118); c.quadraticCurveTo(6, -86, 14, -118); c.quadraticCurveTo(26, -100, 34, -118); c.lineTo(34, -128); c.lineTo(-34, -128); c.closePath(); }, shade(col, .3));
    contact(c, 38);
  },
  rock(c, col) {
    const g = c.createLinearGradient(-60, -130, 60, 0);
    g.addColorStop(0, shade(col, .3)); g.addColorStop(.5, col); g.addColorStop(1, shade(col, -.5));
    fill(c, () => { c.moveTo(-70, 0); c.lineTo(-80, -60); c.lineTo(-48, -112); c.lineTo(10, -128); c.lineTo(62, -98); c.lineTo(80, -40); c.lineTo(64, 0); c.closePath(); }, g);
    c.save(); c.strokeStyle = shade(col, -.45); c.lineWidth = 3;
    c.beginPath(); c.moveTo(30, -110); c.lineTo(18, -86); c.lineTo(32, -70); c.stroke();
    c.beginPath(); c.moveTo(-58, -30); c.lineTo(-40, -20); c.stroke();
    c.restore();
    contact(c, 76);
  },
};

function fill(c, path, style) {
  c.beginPath();
  path();
  c.fillStyle = style;
  c.fill();
  c.stroke();
}

// 左側的長條反光
function highlight(c, x, y, h) {
  const g = c.createLinearGradient(x, 0, x + 10, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(.5, 'rgba(255,255,255,.7)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.save(); c.fillStyle = g; c.beginPath(); c.roundRect(x, y, 10, h, 5); c.fill(); c.restore();
}

// 物品底部和地面接觸的陰影
function contact(c, w) {
  const g = c.createRadialGradient(0, 2, 0, 0, 2, w * 1.3);
  g.addColorStop(0, 'rgba(0,0,0,.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.save(); c.globalCompositeOperation = 'destination-over'; c.fillStyle = g;
  c.beginPath(); c.ellipse(0, 2, w * 1.3, 10, 0, 0, Math.PI * 2); c.fill(); c.restore();
}

function flame(c, x, y, now, s) {
  const f = 1 + Math.sin(now / 70) * .08 + Math.sin(now / 37) * .05;
  c.save();
  c.translate(x, y);
  c.scale(s, s * f);
  c.shadowColor = '#ffb347';
  c.shadowBlur = 25;
  c.fillStyle = '#ff7a1a';
  c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(-26, -8, -20, -40, 0, -62); c.bezierCurveTo(20, -40, 26, -8, 0, 0); c.fill();
  c.fillStyle = '#ffe9a0';
  c.beginPath(); c.moveTo(0, -4); c.bezierCurveTo(-12, -8, -9, -26, 0, -38); c.bezierCurveTo(9, -26, 12, -8, 0, -4); c.fill();
  c.restore();
}

function shade(hex, amt) {
  return amt < 0 ? mixHex(hex, '#000000', -amt) : mixHex(hex, '#ffffff', amt);
}

function mixHex(hex, target, t) {
  const a = [1, 3, 5].map(i => parseInt(String(hex).slice(i, i + 2), 16) || 0);
  const b = [1, 3, 5].map(i => parseInt(target.slice(i, i + 2), 16));
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
