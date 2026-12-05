// B4 迷宮保底：用演算法畫迷宮＋BFS 檢查（B4-04、B4-06）
//
//   fallbackMaze({ colors, glitchLevel, reason }) → 完整的 MazeData（格式見需求 2.1）
//   generateMaze({ ... })                         → 只畫迷宮（之後接 Gemini 時 B2 也用它）
//   canReachExit(grid, spawns, exit)              → BFS：每個出生點都走得到出口嗎？
//
// 這個檔案不能用到 document、window 等瀏覽器專用的東西，因為 Worker 也要用。

import { isHexColor } from './element.js';

// 迷宮大小（決定 #3：先用 21×21，之後改這個數字就好；必須是奇數）
export const MAZE_SIZE = 21;
export const CELL_SIZE = 4;
const MIN_SPAWNS = 8;
const MAX_TRIES = 3;

export const DEFAULT_PALETTE = { wall: '#c9b458', floor: '#6b5d3a', light: '#fff6c8', fog: '#3a3420' };

// B4-06 最後防線：內建地圖（和 mock/maze.json 同一張，已用 BFS 檢查過）
export const BUILTIN_GRID = [
  '#####################',
  '#...........#...#...#',
  '#.##.####.#.#.#.#.#.#',
  '#.#.......#...#...#.#',
  '#.#.##.##########.#.#',
  '#...#...........#...#',
  '#######.#.#.###.#.###',
  '#.....#...#.#...#...#',
  '###.#.###.###.#.#.#.#',
  '#...#...#.#...#...#.#',
  '#.#####.#.#.#######.#',
  '#...#.....#.#...#...#',
  '#.#.#######.#.#.#.#.#',
  '#.#.......#...#...#.#',
  '#.#######.#####.#.#.#',
  '#.......#.....#.#.#.#',
  '###.#.#.#####.#.###.#',
  '#...........#.#.#...#',
  '#.#.###.###.#.#.#.#.#',
  '#.......#...#.....#.#',
  '#####################',
];

/**
 * 迷宮保底（B4-04）：用手機送來的主色當顏色，演算法畫迷宮，BFS 檢查。
 * 重試 3 次都不行，或中途出錯 → 內建地圖（B4-06）。這個函式不會丟出錯誤。
 */
export function fallbackMaze({ colors, glitchLevel, reason, random = Math.random } = {}) {
  const level = clampGlitch(glitchLevel);
  const base = { palette: paletteFromColors(colors), themeTags: [], landmarks: [] };
  try {
    for (let i = 0; i < MAX_TRIES; i++) {
      const maze = generateMaze({ ...base, glitchLevel: level, seed: randomSeed(random) });
      if (canReachExit(maze.grid, maze.spawns, maze.exit)) {
        return { ...maze, source: 'fallback', fallbackReason: reason };
      }
    }
  } catch {
    // 掉到下面的內建地圖
  }
  return builtinMaze({ glitchLevel: level, reason, palette: base.palette });
}

/** B4-06：內建地圖 */
export function builtinMaze({ glitchLevel = 50, reason = 'builtin', palette = DEFAULT_PALETTE } = {}) {
  const size = BUILTIN_GRID.length;
  return {
    version: 1,
    source: 'fallback',
    fallbackReason: reason,
    seed: 'builtin0',
    glitchLevel: clampGlitch(glitchLevel),
    size: { w: size, h: size },
    cellSize: CELL_SIZE,
    grid: [...BUILTIN_GRID],
    spawns: defaultSpawns(size),
    exit: { x: size - 2, y: size - 2 },
    palette,
    themeTags: [],
    landmarks: [],
    glitchZones: [{ x: 5, y: 7, r: 2, type: 'warp' }, { x: 15, y: 5, r: 2, type: 'tear' }, { x: 11, y: 15, r: 1, type: 'loop' }],
  };
}

/**
 * 畫一座迷宮（B2-04 規則）：錯位程度越高 → 錯位區越多、走廊越歪、岔路越多。
 * source／fallbackReason 由呼叫的人補上。
 */
export function generateMaze({ glitchLevel = 50, seed, palette = DEFAULT_PALETTE, themeTags = [], landmarks = [], size = MAZE_SIZE }) {
  if (size % 2 === 0 || size < 9) throw new Error('迷宮大小必須是 ≥ 9 的奇數');
  const level = clampGlitch(glitchLevel);
  const rand = seededRandom(seed);
  const g = Array.from({ length: size }, () => Array(size).fill('#'));

  // 1. 用 DFS 在奇數格子上挖出迷宮（每一格都連得到）
  //    錯位程度低 → 比較常「繼續往同方向走」，走廊直；高 → 常轉彎，走廊歪
  const keepStraight = 0.6 * (1 - level / 100);
  const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]];
  const stack = [{ x: 1, y: 1, dir: null }];
  g[1][1] = '.';
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options = dirs.filter(([dx, dy]) => {
      const nx = cur.x + dx, ny = cur.y + dy;
      return nx > 0 && ny > 0 && nx < size - 1 && ny < size - 1 && g[ny][nx] === '#';
    });
    if (!options.length) { stack.pop(); continue; }
    let pick = options[Math.floor(rand() * options.length)];
    if (cur.dir && options.includes(cur.dir) && rand() < keepStraight) pick = cur.dir;
    const [dx, dy] = pick;
    g[cur.y + dy / 2][cur.x + dx / 2] = '.';
    g[cur.y + dy][cur.x + dx] = '.';
    stack.push({ x: cur.x + dx, y: cur.y + dy, dir: pick });
  }

  // 2. 多打通幾面牆，做出環路（錯位程度越高越多）
  const loops = 4 + Math.round(level / 10);
  for (let opened = 0, tries = 0; opened < loops && tries < 500; tries++) {
    const x = 1 + Math.floor(rand() * (size - 2));
    const y = 1 + Math.floor(rand() * (size - 2));
    if (g[y][x] !== '#') continue;
    const horiz = g[y][x - 1] === '.' && g[y][x + 1] === '.' && g[y - 1][x] === '#' && g[y + 1][x] === '#';
    const vert = g[y - 1][x] === '.' && g[y + 1][x] === '.' && g[y][x - 1] === '#' && g[y][x + 1] === '#';
    if (horiz || vert) { g[y][x] = '.'; opened++; }
  }

  const spawns = defaultSpawns(size);
  const exit = { x: size - 2, y: size - 2 };

  // 3. 錯位區：1～6 個，放在走道上，不壓到出生點和出口
  const zoneCount = 1 + Math.round(level / 20);
  const types = ['warp', 'tear', 'loop'];
  const glitchZones = [];
  const avoid = [...spawns, exit];
  for (let tries = 0; glitchZones.length < zoneCount && tries < 300; tries++) {
    const x = 1 + Math.floor(rand() * (size - 2));
    const y = 1 + Math.floor(rand() * (size - 2));
    if (g[y][x] !== '.') continue;
    if (avoid.some(p => Math.abs(p.x - x) + Math.abs(p.y - y) < 3)) continue;
    if (glitchZones.some(z => Math.abs(z.x - x) + Math.abs(z.y - y) < 4)) continue;
    glitchZones.push({ x, y, r: 1 + Math.floor(rand() * 2), type: types[Math.floor(rand() * types.length)] });
  }

  return {
    version: 1,
    source: null,
    fallbackReason: null,
    seed,
    glitchLevel: level,
    size: { w: size, h: size },
    cellSize: CELL_SIZE,
    grid: g.map(row => row.join('')),
    spawns,
    exit,
    palette,
    themeTags,
    landmarks,
    glitchZones,
  };
}

/** BFS（B2-05）：從出口往外走，看每個出生點是不是都碰得到 */
export function canReachExit(grid, spawns, exit) {
  const h = grid.length, w = grid[0].length;
  const open = (x, y) => x >= 0 && y >= 0 && x < w && y < h && grid[y][x] === '.';
  if (!open(exit.x, exit.y) || spawns.length < MIN_SPAWNS) return false;
  const seen = Array.from({ length: h }, () => Array(w).fill(false));
  const queue = [[exit.x, exit.y]];
  seen[exit.y][exit.x] = true;
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (open(nx, ny) && !seen[ny][nx]) { seen[ny][nx] = true; queue.push([nx, ny]); }
    }
  }
  return spawns.every(p => open(p.x, p.y) && seen[p.y][p.x]);
}

/** 用手機的主色組出迷宮顏色；沒有可用的顏色就用預設 */
export function paletteFromColors(colors) {
  const valid = (Array.isArray(colors) ? colors : []).filter(isHexColor);
  if (!valid.length) return { ...DEFAULT_PALETTE };
  const byLight = [...valid].sort((a, b) => luminance(a) - luminance(b));
  const wall = valid[0];
  let floor = mix(valid[1] || valid[0], '#000000', 0.45);
  if (Math.abs(luminance(wall) - luminance(floor)) < 40) floor = mix(wall, '#000000', 0.6); // 牆和地板要分得出來
  return {
    wall,
    floor,
    light: mix(byLight[byLight.length - 1], '#ffffff', 0.6),
    fog: mix(byLight[0], '#000000', 0.8),
  };
}

// ───────── 內部小工具 ─────────

// 8 個出生點：四個角、四邊中間（都是奇數格，DFS 一定會挖到）
function defaultSpawns(size) {
  const a = 1, b = size - 2, m = (size - 1) / 2 % 2 === 1 ? (size - 1) / 2 : (size - 1) / 2 + 1;
  return [
    { x: a, y: a }, { x: b, y: a }, { x: a, y: b }, { x: m, y: a },
    { x: a, y: m }, { x: b, y: m }, { x: m, y: b }, { x: m, y: m },
  ];
}

function clampGlitch(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 50;
}

function randomSeed(random) {
  return Array.from({ length: 8 }, () => Math.floor(random() * 16).toString(16)).join('');
}

// 同一個 seed 一定畫出同一座迷宮（mulberry32）
function seededRandom(seed) {
  let h = 1779033703;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 3432918353), h = (h << 13) | (h >>> 19);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function mix(hex, target, t) {
  const a = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const b = [1, 3, 5].map(i => parseInt(target.slice(i, i + 2), 16));
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
