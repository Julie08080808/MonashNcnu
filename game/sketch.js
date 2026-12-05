// AI 畫的物品向量圖（/api/sketch）：檢查資料、畫到 canvas。
// cleanParts 不用 DOM，所以房主的伺服器端（net/LocalServer.js）也能用來檢查別人傳來的圖。
const HEX = /^#[0-9a-f]{6}$/i;
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.max(-10, Math.min(110, n)) : d; };
const col = c => (HEX.test(c) ? String(c).toLowerCase() : '#888888');

/** 把不可信的資料整理成安全的圖形清單（最多 30 個、文字最多 3 段每段 12 字）。沒有足夠圖形就回傳 null。 */
export function cleanParts(raw) {
  if (!Array.isArray(raw)) return null;
  const out = []; let texts = 0;
  for (const p of raw.slice(0, 30)) {
    if (!p || typeof p !== 'object') continue;
    if (p.t === 'rect' || p.t === 'ellipse') {
      const w = num(p.w), h = num(p.h); if (w <= 0 || h <= 0) continue;
      out.push({ t: p.t, x: num(p.x), y: num(p.y), w, h, r: p.t === 'rect' ? Math.max(0, num(p.r)) : 0, c: col(p.c) });
    } else if (p.t === 'tri' && Array.isArray(p.p) && p.p.length >= 6) out.push({ t: 'tri', p: p.p.slice(0, 6).map(v => num(v)), c: col(p.c) });
    else if (p.t === 'line' && Array.isArray(p.p) && p.p.length >= 4) out.push({ t: 'line', p: p.p.slice(0, 4).map(v => num(v)), lw: Math.max(.5, Math.min(12, num(p.lw, 2))), c: col(p.c) });
    else if (p.t === 'text' && typeof p.v === 'string' && p.v.trim() && texts < 3) { texts++; out.push({ t: 'text', x: num(p.x, 50), y: num(p.y, 50), s: Math.max(3, Math.min(30, num(p.s, 8))), v: p.v.trim().slice(0, 12).replace(/[<>&]/g, ''), c: col(p.c) }); }
  }
  return out.filter(p => p.t !== 'text').length >= 2 ? out : null;
}

const shade = (hex, t) => {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return 'rgb(' + v.map(n => Math.round(t < 0 ? n * (1 + t) : n + (255 - n) * t)).join(',') + ')';
};

/** 把 100×100 的向量圖畫滿 size×size 的 canvas（透明背景），加上細的深色邊和光影讓它比較立體。 */
export function drawSketch(ctx, parts, size = 256) {
  const k = size / 100;
  ctx.save(); ctx.clearRect(0, 0, size, size); ctx.scale(k, k); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const p of parts) {
    ctx.beginPath();
    if (p.t === 'rect') { if (ctx.roundRect) ctx.roundRect(p.x, p.y, p.w, p.h, Math.min(p.r, p.w / 2, p.h / 2)); else ctx.rect(p.x, p.y, p.w, p.h); }
    else if (p.t === 'ellipse') ctx.ellipse(p.x + p.w / 2, p.y + p.h / 2, p.w / 2, p.h / 2, 0, 0, Math.PI * 2);
    else if (p.t === 'tri') { ctx.moveTo(p.p[0], p.p[1]); ctx.lineTo(p.p[2], p.p[3]); ctx.lineTo(p.p[4], p.p[5]); ctx.closePath(); }
    if (p.t === 'rect' || p.t === 'ellipse' || p.t === 'tri') {
      const g = ctx.createLinearGradient(0, 0, 100, 100);
      g.addColorStop(0, shade(p.c, .25)); g.addColorStop(.5, p.c); g.addColorStop(1, shade(p.c, -.3));
      ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = shade(p.c, -.55); ctx.lineWidth = 1; ctx.stroke();
    } else if (p.t === 'line') { ctx.moveTo(p.p[0], p.p[1]); ctx.lineTo(p.p[2], p.p[3]); ctx.strokeStyle = p.c; ctx.lineWidth = p.lw; ctx.stroke(); }
    else if (p.t === 'text') { ctx.fillStyle = p.c; ctx.font = `900 ${p.s}px system-ui, "PingFang TC", "Noto Sans TC", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.v, p.x, p.y, 95); }
  }
  ctx.restore();
}
