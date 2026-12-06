// 後室：用種子產生的黃色迷宮（伺服器和畫面都用同一份，所以牆在哪兩邊看到的一樣）。不使用 three.js。
// 迷宮放在地圖外很遠的地方（ORIGIN），進去時畫面把真正的地圖藏起來、碰撞換成這個迷宮。
export const BACK = { N: 8, CELL: 4, WALL: .4, ORIGIN: [300, 0], MS: 90000, MONSTERS: 3 };

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function generateBackrooms(seed = 1) {
  const { N, CELL, WALL, ORIGIN } = BACK, rand = rng(seed), [ox, oz] = ORIGIN;
  const open = Array.from({ length: N }, () => Array.from({ length: N }, () => ({ E: false, S: false })));   // E＝和右邊(+x)相通、S＝和下面(+z)相通
  const link = (i, j, k, l) => { if (k === i + 1) open[i][j].E = true; else if (k === i - 1) open[k][l].E = true; else if (l === j + 1) open[i][j].S = true; else open[k][l].S = true; };
  const seen = Array.from({ length: N }, () => Array(N).fill(false)), stack = [[0, 0]]; seen[0][0] = true;
  while (stack.length) {   // 深度優先挖出迷宮
    const [i, j] = stack[stack.length - 1];
    const nb = [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < N && b < N && !seen[a][b]);
    if (!nb.length) { stack.pop(); continue; }
    const [a, b] = nb[Math.floor(rand() * nb.length)]; link(i, j, a, b); seen[a][b] = true; stack.push([a, b]);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {   // 多打通一些牆：有環、比較像後室的大廳，不是死胡同
    if (i < N - 1 && !open[i][j].E && rand() < .22) open[i][j].E = true;
    if (j < N - 1 && !open[i][j].S && rand() < .22) open[i][j].S = true;
  }
  const walls = [], T = WALL;   // 牆：{ x, z, w, d } 中心點＋大小
  for (let i = 0; i <= N; i++) for (let j = 0; j < N; j++) if (i === 0 || i === N || !open[i - 1][j].E) walls.push({ x: ox + i * CELL, z: oz + (j + .5) * CELL, w: T, d: CELL + T });
  for (let j = 0; j <= N; j++) for (let i = 0; i < N; i++) if (j === 0 || j === N || !open[i][j - 1].S) walls.push({ x: ox + (i + .5) * CELL, z: oz + j * CELL, w: CELL + T, d: T });
  const center = (i, j) => [ox + (i + .5) * CELL, oz + (j + .5) * CELL];
  const cellOf = (x, z) => [Math.max(0, Math.min(N - 1, Math.floor((x - ox) / CELL))), Math.max(0, Math.min(N - 1, Math.floor((z - oz) / CELL)))];
  const nbrs = (i, j) => { const o = []; if (i < N - 1 && open[i][j].E) o.push([i + 1, j]); if (i > 0 && open[i - 1][j].E) o.push([i - 1, j]); if (j < N - 1 && open[i][j].S) o.push([i, j + 1]); if (j > 0 && open[i][j - 1].S) o.push([i, j - 1]); return o; };
  const bfs = (si, sj) => { const d = Array.from({ length: N }, () => Array(N).fill(-1)), prev = {}; d[si][sj] = 0; const q = [[si, sj]]; for (let h = 0; h < q.length; h++) { const [i, j] = q[h]; for (const [a, b] of nbrs(i, j)) if (d[a][b] < 0) { d[a][b] = d[i][j] + 1; prev[a + ',' + b] = [i, j]; q.push([a, b]); } } return { d, prev }; };
  const from0 = bfs(0, 0);
  let exit = [N - 1, N - 1], best = -1; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (from0.d[i][j] > best) { best = from0.d[i][j]; exit = [i, j]; }
  const far = []; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (from0.d[i][j] >= 5 && !(i === exit[0] && j === exit[1])) far.push([i, j]);
  const monsterCells = []; for (let k = 0; k < BACK.MONSTERS && far.length; k++) monsterCells.push(far.splice(Math.floor(rand() * far.length), 1)[0]);
  const bounds = { minX: ox, minZ: oz, maxX: ox + N * CELL, maxZ: oz + N * CELL };
  /** 圓形(半徑 r)有沒有和牆重疊：true＝可以站 */
  const valid = (x, z, r = .37) => {
    if (x < bounds.minX + r || z < bounds.minZ + r || x > bounds.maxX - r || z > bounds.maxZ - r) return false;
    for (const w of walls) if (x > w.x - w.w / 2 - r && x < w.x + w.w / 2 + r && z > w.z - w.d / 2 - r && z < w.z + w.d / 2 + r) return false;
    return true;
  };
  /** 從 (x,z) 走向 (tx,tz) 的下一個路點（沿著迷宮的路，不穿牆） */
  const nextWaypoint = (x, z, tx, tz) => {
    const [si, sj] = cellOf(x, z), [ti, tj] = cellOf(tx, tz);
    if (si === ti && sj === tj) return [tx, tz];
    const { prev } = bfs(ti, tj);   // 從目標往外找，prev[格] ＝ 往目標方向的下一格
    const nx = prev[si + ',' + sj]; return nx ? center(nx[0], nx[1]) : null;
  };
  return { seed, walls, bounds, valid, center, cellOf, nbrs, nextWaypoint, entrance: center(0, 0), exit: center(exit[0], exit[1]), exitCell: exit, monsterCells: monsterCells.map(([i, j]) => center(i, j)), size: N * CELL };
}
