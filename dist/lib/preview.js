// 結果預覽畫面（「霓虹日落都市風」）
//
//   renderCity(canvas, maze, photo) → 把迷宮畫成 2.5D 斜俯視街區，小車沿最短路開到出口
//   makeSticker(photo)               → 把物品從照片裡摳出來，做成粗白邊的卡通貼紙
//
// 這只是 B 頁面上的「預覽」，讓玩家看到照片變成了什麼；遊戲裡真正的 3D 畫面由組員 A、C 負責。

// ═════════════════════ 街區 ═════════════════════

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} m MazeData（格式見需求 2.1）
 * @param {ImageBitmap|HTMLCanvasElement} photo 玩家拍的街景（牆面貼圖用）
 * @returns {{stop: () => void}}
 */
export function renderCity(canvas, m, photo) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const n = m.size.w;
  const pal = m.palette;
  const rand = seeded(m.seed);

  // 斜俯視投影：格子 (x, y) 高度 z → 畫面座標
  // 放大一點：左右兩個角可以超出畫面，城市才會填滿；hh 比例越大視角越高
  const tw = (W + 150) / n, hw = tw / 2, hh = tw * 0.3;
  const ox = W / 2, oy = H * 0.3;
  const P = (x, y, z = 0) => [ox + (x - y) * hw, oy + (x + y) * hh - z];

  // 每棟建築的高度：外圈矮一點，才看得到裡面的路；偶爾一棟高樓
  const heights = m.grid.map((row, y) => [...row].map((ch, x) => {
    if (ch !== '#') return 0;
    const border = x === 0 || y === 0 || x === n - 1 || y === n - 1;
    if (border) return tw * (0.35 + rand() * 0.2);
    return rand() < 0.06 ? tw * (1.3 + rand() * 0.5) : tw * (0.6 + rand() * 0.45);
  }));
  const zMax = Math.max(...heights.flat());
  const neonRoof = m.grid.map(row => [...row].map(() => rand() < 0.1 ? (rand() < 0.5 ? '#ff4fd8' : '#4ff3ff') : null));

  const tex = cartoonTexture(photo, 480, 200);
  const grain = noiseCanvas(160);

  // 從出口往外算距離 → 路線、建築長出來的順序
  const dist = bfsFrom(m.grid, m.exit);
  const maxD = Math.max(1, ...dist.flat());
  const runs = m.spawns.map(s => pathToExit(dist, s)).filter(p => p.length > 1);

  // ── 畫各個部分 ──
  function sky() {
    const g = ctx.createLinearGradient(0, 0, 0, H * 0.42);
    g.addColorStop(0, '#2b1d55');
    g.addColorStop(0.55, '#c24b7a');
    g.addColorStop(1, '#ffb46b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // 夕陽（有橫條紋）
    const sx = W * 0.72, sy = H * 0.2, sr = 62;
    const sg = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
    sg.addColorStop(0, '#fff3a8');
    sg.addColorStop(1, '#ff7a59');
    ctx.save();
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = sg; ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 5; i++) ctx.fillRect(sx - sr, sy + 8 + i * 11, sr * 2, 2 + i * 1.2);
    ctx.restore();
    // 遠方天際線
    const r2 = seeded(m.seed + 'sky');
    ctx.fillStyle = mix(pal.fog, '#3a2468', 0.6);
    for (let x = -10; x < W; x += 18 + r2() * 26) {
      const h = 30 + r2() * 90;
      ctx.fillRect(x, H * 0.37 - h, 14 + r2() * 26, h + 40);
    }
    palm(W * 0.1, H * 0.37, 1);
    palm(W * 0.9, H * 0.38, -1);
    // 地面
    const gg = ctx.createLinearGradient(0, H * 0.36, 0, H);
    gg.addColorStop(0, '#3b2a55');
    gg.addColorStop(1, '#141020');
    ctx.fillStyle = gg;
    ctx.fillRect(0, H * 0.36, W, H);
  }

  function palm(x, y, dir) {
    ctx.save();
    ctx.strokeStyle = '#2a1840';
    ctx.fillStyle = '#2a1840';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 14 * dir, y - 50, x + 6 * dir, y - 96); ctx.stroke();
    const tx = x + 6 * dir, ty = y - 96;
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.48;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.quadraticCurveTo(tx + Math.cos(a) * 28, ty + Math.sin(a) * 28 - 10, tx + Math.cos(a) * 46, ty + Math.sin(a) * 46 + 14);
      ctx.stroke();
    }
    ctx.restore();
  }

  function road() {
    // 柏油路面＋人行道邊
    const asphalt = mix(pal.floor, '#2a2833', 0.55);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m.grid[y][x] !== '.') continue;
      poly([P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)], asphalt, 'rgba(0,0,0,.25)');
    }
    // 分隔線（黃色虛線，連到相鄰的路）
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 214, 102, .8)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 4]);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m.grid[y][x] !== '.') continue;
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        if (m.grid[y + dy] && m.grid[y + dy][x + dx] === '.') {
          const a = P(x + .5, y + .5), b = P(x + dx + .5, y + dy + .5);
          ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  function building(x, y, z) {
    if (z < 0.5) return;
    // 左面（朝西南）：照片當壁畫，橫向依 x 取一段，整排連起來像一面大壁畫
    face(P(x, y + 1, z), [hw, hh], z, x / n, 1 / n, z / zMax, 0.12);
    // 右面（朝東南）：依 y 取一段，比較暗
    face(P(x + 1, y + 1, z), [hw, -hh], z, y / n, 1 / n, z / zMax, 0.32);
    // 屋頂
    const roof = mix(pal.wall, '#ffffff', 0.15);
    poly([P(x, y, z), P(x + 1, y, z), P(x + 1, y + 1, z), P(x, y + 1, z)], roof, 'rgba(20,10,30,.55)');
    if (neonRoof[y][x]) {
      ctx.save();
      ctx.shadowColor = neonRoof[y][x];
      ctx.shadowBlur = 8;
      ctx.strokeStyle = neonRoof[y][x];
      ctx.lineWidth = 1.5;
      outline([P(x, y, z), P(x + 1, y, z), P(x + 1, y + 1, z), P(x, y + 1, z)]);
      ctx.restore();
    }
  }

  // 一個牆面：把貼圖的一小段，貼到斜的平行四邊形上
  function face(origin, u, z, tx, tw2, hFrac, shade) {
    const [ex, ey] = origin;
    ctx.save();
    ctx.setTransform(u[0], u[1], 0, z, ex, ey);
    const sx = tx * tex.width, sw = Math.max(1, tw2 * tex.width);
    const sh = Math.max(1, hFrac * tex.height), sy = tex.height - sh;
    ctx.drawImage(tex, sx, sy, sw, sh, 0, 0, 1, 1);
    ctx.fillStyle = `rgba(30, 10, 50, ${shade})`;
    ctx.fillRect(0, 0, 1, 1);
    ctx.restore();
    ctx.strokeStyle = 'rgba(20,10,30,.6)';
    ctx.lineWidth = 1;
    outline([origin, [ex + u[0], ey + u[1]], [ex + u[0], ey + u[1] + z], [ex, ey + z]]);
  }

  function city(rise) {
    // 由後往前畫（x + y 小的先畫），前面的建築才會擋住後面
    for (let d = 0; d <= 2 * (n - 1); d++) {
      for (let x = Math.max(0, d - n + 1); x <= Math.min(n - 1, d); x++) {
        const y = d - x;
        const z = heights[y][x];
        if (z) building(x, y, z * rise(x, y));
      }
    }
  }

  function grade() {
    // 暖色調＋暗角
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(255, 140, 90, .35)');
    g.addColorStop(1, 'rgba(90, 60, 200, .35)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    const v = ctx.createRadialGradient(W / 2, H * 0.5, H * 0.3, W / 2, H * 0.5, H * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  function markers(now) {
    // 出生點：綠色地墊
    for (const s of m.spawns) {
      poly([P(s.x + .2, s.y + .2), P(s.x + .8, s.y + .2), P(s.x + .8, s.y + .8), P(s.x + .2, s.y + .8)], 'rgba(61, 220, 132, .85)');
    }
    // 錯位區：霓虹光圈，紅藍分色抖動
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const z of m.glitchZones) {
      const [cx, cy] = P(z.x + .5, z.y + .5);
      const a = 0.35 + 0.25 * Math.sin(now / 260 + z.x);
      const jitter = Math.random() < 0.15 ? (Math.random() - .5) * 8 : 0;
      for (const [col, off] of [['255, 60, 200', -2], ['60, 240, 255', 2]]) {
        ctx.strokeStyle = `rgba(${col}, ${a})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(cx + off + jitter, cy, (z.r + .5) * hw * 1.2, (z.r + .5) * hh * 1.2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(180, 80, 255, ${a * 0.35})`;
      ctx.beginPath(); ctx.ellipse(cx, cy, (z.r + .5) * hw * 1.2, (z.r + .5) * hh * 1.2, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // 出口：往上衝的光柱
    const [ex, ey] = P(m.exit.x + .5, m.exit.y + .5);
    const bh = 90 + Math.sin(now / 300) * 8;
    const bg = ctx.createLinearGradient(0, ey - bh, 0, ey);
    bg.addColorStop(0, 'rgba(255, 220, 120, 0)');
    bg.addColorStop(1, 'rgba(255, 120, 80, .85)');
    ctx.fillStyle = bg;
    ctx.fillRect(ex - 5, ey - bh, 10, bh);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.ellipse(ex, ey, hw * .55, hh * .55, 0, 0, Math.PI * 2); ctx.fill();
  }

  // 小車沿路線開
  const SPEED = 7; // 每秒幾格
  const car = { i: 0, start: 0 };
  function drive(now) {
    if (!runs.length) return;
    if (!car.start) car.start = now;
    const path = runs[car.i % runs.length];
    const total = path.length - 1;
    const steps = (now - car.start) / 1000 * SPEED;
    if (steps > total + 5) { car.i++; car.start = now; return; }
    const k = Math.min(total, steps), a = Math.floor(k), f = k - a;
    const [ax, ay] = path[a], [bx, by] = path[Math.min(total, a + 1)];
    const cx = ax + (bx - ax) * f, cy = ay + (by - ay) * f;
    // 開過的路：發光的軌跡
    ctx.save();
    ctx.strokeStyle = 'rgba(79, 243, 255, .75)';
    ctx.shadowColor = '#4ff3ff';
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    path.slice(0, a + 1).forEach(([x, y], i) => { const [px, py] = P(x + .5, y + .5); ctx[i ? 'lineTo' : 'moveTo'](px, py); });
    const [qx, qy] = P(cx + .5, cy + .5);
    ctx.lineTo(qx, qy);
    ctx.stroke();
    ctx.restore();
    // 車子：小方塊，車身＋車頂＋車燈
    const s = 0.28, h = tw * 0.22;
    const x0 = cx + .5 - s, y0 = cy + .5 - s, x1 = cx + .5 + s, y1 = cy + .5 + s;
    poly([P(x0, y1), P(x1, y1), P(x1, y1, h), P(x0, y1, h)], '#d63c7f');
    poly([P(x1, y0), P(x1, y1), P(x1, y1, h), P(x1, y0, h)], '#a82a62');
    poly([P(x0, y0, h), P(x1, y0, h), P(x1, y1, h), P(x0, y1, h)], '#ff6fb0', 'rgba(20,10,30,.6)');
    ctx.save();
    ctx.shadowColor = '#fff6c8';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#fff6c8';
    const [lx, ly] = P(cx + .5 + (bx - ax) * .4, cy + .5 + (by - ay) * .4, h * .5);
    ctx.beginPath(); ctx.arc(lx, ly, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function poly(pts, fill, stroke) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }
  function outline(pts) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
    ctx.closePath();
    ctx.stroke();
  }

  // ── 動畫：先蓋大樓（1.8 秒），之後把不動的部分存起來，只重畫會動的 ──
  const BUILD_MS = 1800;
  const t0 = performance.now();
  let still = null;
  let raf = 0;
  const frame = now => {
    const t = now - t0;
    if (t < BUILD_MS) {
      const p = t / BUILD_MS;
      sky();
      road();
      city((x, y) => {
        const d = dist[y] && dist[y][x] >= 0 ? dist[y][x] / maxD : (Math.abs(x - m.exit.x) + Math.abs(y - m.exit.y)) / (2 * n);
        const local = Math.max(0, Math.min(1, (p * 1.4 - d * 0.9) * 3));
        return easeOutBack(local);
      });
      grade();
    } else {
      if (!still) {
        sky(); road(); city(() => 1); grade();
        still = document.createElement('canvas');
        still.width = W; still.height = H;
        still.getContext('2d').drawImage(canvas, 0, 0);
      }
      ctx.drawImage(still, 0, 0);
      markers(now);
      drive(now);
    }
    // 底片顆粒
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = ctx.createPattern(grain, 'repeat');
    ctx.translate((Math.random() * 160) | 0, (Math.random() * 160) | 0);
    ctx.fillRect(-160, -160, W + 160, H + 160);
    ctx.restore();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return { stop: () => cancelAnimationFrame(raf) };
}

// 照片 → 卡通風貼圖（提高飽和、減少顏色層次）
function cartoonTexture(photo, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  const s = Math.max(w / photo.width, h / photo.height);
  x.drawImage(photo, (w - photo.width * s) / 2, (h - photo.height * s) / 2, photo.width * s, photo.height * s);
  const img = x.getImageData(0, 0, w, h);
  cartoonPixels(img.data, 6, 1.35);
  x.putImageData(img, 0, 0);
  return c;
}

// ═════════════════════ 物品貼紙 ═════════════════════

/**
 * 把物品從照片摳出來，做成粗白邊卡通貼紙。
 * 做法：照片四周的顏色當背景，從邊緣往內「淹水」，和背景很像的連在一起的區域都去掉。
 * 背景很花、摳不出來時，改用中間的圓形區域。
 * @param {ImageBitmap|HTMLCanvasElement} photo
 * @returns {HTMLCanvasElement} 透明背景的貼紙
 */
export function makeSticker(photo) {
  const max = 240;
  const s = Math.min(1, max / Math.max(photo.width, photo.height));
  const w = Math.max(8, Math.round(photo.width * s)), h = Math.max(8, Math.round(photo.height * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(photo, 0, 0, w, h);
  const img = x.getImageData(0, 0, w, h);
  const d = img.data;

  // 1. 背景色＝四周像素的平均
  let br = 0, bg = 0, bb = 0, cnt = 0;
  for (let i = 0; i < w; i++) for (const j of [0, h - 1]) { const k = (j * w + i) * 4; br += d[k]; bg += d[k + 1]; bb += d[k + 2]; cnt++; }
  for (let j = 0; j < h; j++) for (const i of [0, w - 1]) { const k = (j * w + i) * 4; br += d[k]; bg += d[k + 1]; bb += d[k + 2]; cnt++; }
  br /= cnt; bg /= cnt; bb /= cnt;

  // 2. 從邊緣淹水
  const TOL = 62;
  const isBg = new Uint8Array(w * h);
  const near = p => { const k = p * 4; return Math.hypot(d[k] - br, d[k + 1] - bg, d[k + 2] - bb) < TOL; };
  const stack = [];
  for (let i = 0; i < w; i++) stack.push(i, (h - 1) * w + i);
  for (let j = 0; j < h; j++) stack.push(j * w, j * w + w - 1);
  while (stack.length) {
    const p = stack.pop();
    if (isBg[p] || !near(p)) continue;
    isBg[p] = 1;
    const px = p % w, py = (p / w) | 0;
    if (px > 0) stack.push(p - 1);
    if (px < w - 1) stack.push(p + 1);
    if (py > 0) stack.push(p - w);
    if (py < h - 1) stack.push(p + w);
  }
  let kept = 0;
  for (let p = 0; p < w * h; p++) if (!isBg[p]) kept++;
  const ratio = kept / (w * h);
  if (ratio < 0.03 || ratio > 0.92) {
    // 摳不出來 → 用中間的圓
    const r = Math.min(w, h) * 0.38;
    for (let p = 0; p < w * h; p++) isBg[p] = Math.hypot(p % w - w / 2, ((p / w) | 0) - h / 2) > r ? 1 : 0;
  }

  // 3. 去背、卡通化、找出物品的範圍
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let p = 0; p < w * h; p++) {
    if (isBg[p]) { d[p * 4 + 3] = 0; continue; }
    const px = p % w, py = (p / w) | 0;
    if (px < minX) minX = px; if (px > maxX) maxX = px;
    if (py < minY) minY = py; if (py > maxY) maxY = py;
  }
  cartoonPixels(d, 5, 1.4);
  x.putImageData(img, 0, 0);

  // 4. 裁切＋加白邊
  const cw = maxX - minX + 1, ch = maxY - minY + 1;
  const B = 7;
  const out = document.createElement('canvas');
  out.width = cw + B * 2; out.height = ch + B * 2;
  const o = out.getContext('2d');
  for (let a = 0; a < 16; a++) {
    const t = a / 16 * Math.PI * 2;
    o.drawImage(c, minX, minY, cw, ch, B + Math.cos(t) * B, B + Math.sin(t) * B, cw, ch);
  }
  o.globalCompositeOperation = 'source-in';
  o.fillStyle = '#ffffff';
  o.fillRect(0, 0, out.width, out.height);
  o.globalCompositeOperation = 'source-over';
  o.drawImage(c, minX, minY, cw, ch, B, B, cw, ch);
  return out;
}

// ═════════════════════ 共用小工具 ═════════════════════

// 卡通化：每個顏色只留幾個層次，並提高飽和度
function cartoonPixels(d, levels, sat) {
  const step = 255 / (levels - 1);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i], g = d[i + 1], b = d[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    d[i] = Math.round(clamp(r) / step) * step;
    d[i + 1] = Math.round(clamp(g) / step) * step;
    d[i + 2] = Math.round(clamp(b) / step) * step;
  }
}

function bfsFrom(grid, start) {
  const n = grid.length;
  const dist = Array.from({ length: n }, () => Array(grid[0].length).fill(-1));
  const q = [[start.x, start.y]];
  dist[start.y][start.x] = 0;
  for (let i = 0; i < q.length; i++) {
    const [x, y] = q[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (grid[ny] && grid[ny][nx] === '.' && dist[ny][nx] < 0) { dist[ny][nx] = dist[y][x] + 1; q.push([nx, ny]); }
    }
  }
  return dist;
}

function pathToExit(dist, s) {
  const path = [[s.x, s.y]];
  let [x, y] = [s.x, s.y];
  while (dist[y][x] > 0) {
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [x + dx, y + dy])
      .find(([nx, ny]) => dist[ny] && dist[ny][nx] === dist[y][x] - 1);
    if (!next) break;
    [x, y] = next;
    path.push(next);
  }
  return path;
}

function noiseCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const img = x.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c;
}

function seeded(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function easeOutBack(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c = 1.6;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
}

function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

function mix(hex, target, t) {
  const a = [1, 3, 5].map(i => parseInt(String(hex).slice(i, i + 2), 16) || 0);
  const b = [1, 3, 5].map(i => parseInt(target.slice(i, i + 2), 16));
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
