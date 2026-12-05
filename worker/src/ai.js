// 「問 AI」這一步（B2、B3）
//
// 使用 OpenAI 相容格式的 API（主辦提供的 gemma-4）。設定都從環境變數讀：
//   AI_BASE_URL  例如 https://code.vito1317.com/v1   （wrangler.toml）
//   AI_MODEL     例如 gemma-4                        （wrangler.toml）
//   AI_API_KEY   金鑰（本機放 .dev.vars；正式環境用 wrangler secret put，絕不寫進程式或 wrangler.toml）
//
// 其他開關：
//   FORCE_FALLBACK = error／timeout（B5-08）：假裝 AI 壞掉／太慢
//   MOCK_AI = on：不連網路，用假 AI 等 1.5 秒回固定答案（沒網路時測流程用）
//
// 失敗一律丟出帶有 err.reason 的錯誤，外面接到就走保底。
import { ELEMENTS, WEAPON_NAMES, colorToElement, isHexColor } from '../../shared/element.js';
import { paletteFromColors } from '../../shared/maze.js';
import { isLivingThing } from '../../shared/scene.js';

const MOCK_DELAY_MS = 1500;

// 讓 AI 只回 JSON 的說明（B2-03、B3-02、B3-03）
const PROMPTS = {
  // 元素已經由物品的顏色決定（shared/colorRules.js），AI 只負責認出物品、取一個符合元素的武器名稱
  weapon: `你是遊戲「Glitch Street」的武器鑑定師。請看照片中最主要的一個物品，把它變成一把武器。
只回傳一個 JSON 物件，不要任何其他文字、不要 markdown：
{"objectLabel":"物品名稱","weaponName":"武器名稱","confidence":0到1的數字}

objectLabel：這個物品是什麼，繁體中文，最多 8 個字。
weaponName：繁體中文，最多 8 個字，要有梗、像遊戲武器，而且要符合使用者告訴你的元素。
confidence：你對「這是什麼物品」有多少把握；看不清楚是什麼物品就給低於 0.4 的數字。
範例：黑色滑鼠、元素是暗 → {"objectLabel":"電腦滑鼠","weaponName":"暗影點擊爪","confidence":0.9}`,

  // 物品 → 簡單向量圖（/api/sketch）：網頁照著畫出物品的樣子
  sketch: `你是遊戲道具的插畫家。請看照片中最主要的一個物品，用簡單的幾何圖形把它畫成「扁平插畫圖示」。
畫布是 100×100，x 往右、y 往下。物品要置中，大約佔畫布的 80%，物品底部貼近 y=95。
只回傳一個 JSON 物件，不要任何其他文字、不要 markdown：
{"parts":[圖形, 圖形, ...]}

圖形照順序畫，後面的蓋在前面上面（先畫大的主體，再畫細節）：
方塊 {"t":"rect","x":左,"y":上,"w":寬,"h":高,"r":圓角,"c":"#rrggbb"}
橢圓 {"t":"ellipse","x":左,"y":上,"w":寬,"h":高,"c":"#rrggbb"}
三角形 {"t":"tri","p":[x1,y1,x2,y2,x3,y3],"c":"#rrggbb"}
線 {"t":"line","p":[x1,y1,x2,y2],"lw":粗細,"c":"#rrggbb"}
文字 {"t":"text","x":中心x,"y":中心y,"s":字的高度,"v":"文字","c":"#rrggbb"}

規則：最多 24 個圖形。顏色要和照片裡的物品一樣。物品上看得到的文字（招牌、標誌、包裝上的字）用文字圖形畫出來，最多 3 段，每段最多 12 個字。
不要畫背景、地板、陰影、人或動物。
範例（三角錐）：{"parts":[{"t":"tri","p":[50,8,22,88,78,88],"c":"#ff6a13"},{"t":"rect","x":38,"y":40,"w":24,"h":8,"r":0,"c":"#ffffff"},{"t":"rect","x":14,"y":86,"w":72,"h":9,"r":2,"c":"#e85a0c"}]}`,

  maze: `你是遊戲「Glitch Street」的美術設計。請看這張街景照片，替迷宮挑顏色和主題。
只回傳一個 JSON 物件，不要任何其他文字、不要 markdown：
{"palette":{"wall":"#rrggbb","floor":"#rrggbb","light":"#rrggbb","fog":"#rrggbb"},"themeTags":["…"],"landmarks":["…"]}

palette：都用 #rrggbb 格式。wall＝牆的顏色；floor＝地板，要比牆暗；light＝燈光，要亮；fog＝霧，要很暗。顏色要符合照片的氣氛。
themeTags：最多 3 個，繁體中文短詞，描述場景（例如「巷弄」「夜晚」「招牌」）。
landmarks：最多 5 個，繁體中文短詞，照片裡看得到的醒目東西（例如「紅色招牌」「機車」）。
如果照片太暗、太模糊、看不出內容，或明顯不是街道或建築的場景，就只回傳 {"error":"unclear"}。`,
};

// 場景描述（/api/scene，開發中）：給下一步「依照片蓋 3D 場景」用
PROMPTS.scene = `你是遊戲場景設計師。請仔細看這張照片，描述場景，讓 3D 美術可以照著重建。
只回傳一個 JSON 物件，不要任何其他文字、不要 markdown：
{"indoor":true或false,"sceneType":"場景類型","timeOfDay":"白天或傍晚或夜晚或不明","lighting":"光線描述","palette":["#rrggbb"],"objects":[{"name":"物件","count":數量,"color":"#rrggbb","position":"left或center或right","depth":"near或middle或far"}],"layout":"空間配置","mood":["氣氛"]}

sceneType：繁體中文，最多 10 個字（例如「教室」「夜市巷弄」「十字路口」）。
lighting：繁體中文，最多 30 個字，說明光源方向、顏色、強弱。
palette：照片的 3～5 個主色，都用 #rrggbb。
objects：最多 12 種主要物件，繁體中文名稱（最多 10 個字），count 是大約數量（1～50），color 用 #rrggbb，
  position 是物件在畫面的左／中／右，depth 是離鏡頭近／中／遠。
  不要列出人或任何動物，只描述建築、家具、物品和環境。
layout：繁體中文，最多 60 個字，描述空間形狀和物件的排列。
mood：最多 3 個繁體中文短詞。`;

const MAX_TOKENS = { weapon: 200, maze: 300, scene: 900, sketch: 1400 };

export function aiFailure(reason, message = reason) {
  const err = new Error(message);
  err.reason = reason;
  return err;
}

/**
 * 問 AI，最多等 timeoutMs（B2-06：20 秒；B3-05：5 秒）。時間到就取消請求，丟出 reason = "timeout"。
 * 回傳「已經檢查過格式」的答案。
 */
export async function askAI(kind, body, env, timeoutMs) {
  // 上游偶爾太忙（429 quota）、回壞格式、5xx：物品照片（weapon / sketch）自動重試，最多 2 次
  const retries = kind === 'sketch' ? 2 : kind === 'weapon' ? 1 : 0;
  for (let i = 0; ; i++) {
    try { return await askAIOnce(kind, body, env, timeoutMs); }
    catch (err) {
      const r = err && err.reason;
      if (i >= retries || !(r === 'quota' || r === 'invalid_format' || r === 'ai_network' || /^ai_http_5/.test(r || ''))) throw err;
      await sleep(1000 * (i + 1));
    }
  }
}

async function askAIOnce(kind, body, env, timeoutMs) {
  const controller = new AbortController();
  const answer = await withTimeout(callModel(kind, body, env, controller.signal), timeoutMs, 'timeout', () => controller.abort());
  if (kind === 'scene') return checkSceneAnswer(answer);
  if (kind === 'sketch') return checkSketchAnswer(answer);
  return kind === 'maze' ? checkMazeAnswer(answer) : checkWeaponAnswer(answer, body);
}

async function callModel(kind, body, env, signal) {
  const force = env.FORCE_FALLBACK;
  if (force === 'error') throw aiFailure('ai_error', 'FORCE_FALLBACK=error');
  if (force === 'timeout') return new Promise(() => {}); // 永遠不回答，讓外面逾時

  if (env.MOCK_AI === 'on') return mockAnswer(kind, body);
  if (!env.AI_API_KEY || !env.AI_BASE_URL || !env.AI_MODEL) throw aiFailure('ai_not_connected');

  let colorsHint = Array.isArray(body.colors) && body.colors.length
    ? `手機算出的主色（參考用）：${body.colors.filter(isHexColor).slice(0, 5).join(', ')}`
    : '';
  if (kind === 'weapon' && ELEMENTS[body.element]) colorsHint += `。這個物品的元素是「${ELEMENTS[body.element].zh}」。`;

  let res;
  try {
    res = await fetch(env.AI_BASE_URL.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.AI_MODEL,
        temperature: 0.3,
        max_tokens: MAX_TOKENS[kind],
        messages: [
          { role: 'system', content: PROMPTS[kind] },
          {
            role: 'user',
            content: [
              { type: 'text', text: `請只回傳 JSON。${colorsHint}` },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${body.image}` } },
            ],
          },
        ],
      }),
    });
  } catch (err) {
    if (signal.aborted) throw aiFailure('timeout');
    throw aiFailure('ai_network');
  }

  if (!res.ok) {
    // 錯誤內容可能帶有我們送出的資料，不讀也不記
    if (res.status === 429) throw aiFailure('quota');           // 額度用完／太頻繁
    if (res.status === 401 || res.status === 403) throw aiFailure('ai_auth');  // 金鑰錯誤
    throw aiFailure(`ai_http_${res.status}`);
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw aiFailure('invalid_format');
  }
  const choice = data && data.choices && data.choices[0];
  if (choice && choice.finish_reason === 'content_filter') throw aiFailure('blocked'); // 被安全過濾擋
  const text = choice && choice.message && choice.message.content;
  if (typeof text !== 'string' || !text.trim()) throw aiFailure('invalid_format');
  return parseJsonText(text);
}

// AI 有時會包 ```json ... ```，或前後多講話；只取第一個 { 到最後一個 }
function parseJsonText(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw aiFailure('invalid_format');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw aiFailure('invalid_format');
  }
}

async function mockAnswer(kind, body) {
  await sleep(MOCK_DELAY_MS);
  if (kind === 'maze') {
    return { palette: paletteFromColors(body.colors), themeTags: ['巷弄', '夜晚', '測試'], landmarks: ['假的紅色招牌'] };
  }
  if (kind === 'sketch') return { parts: [{ t: 'rect', x: 30, y: 20, w: 40, h: 75, r: 8, c: '#888888' }, { t: 'text', x: 50, y: 55, s: 10, v: '測試', c: '#ffffff' }] };
  const element = body.element || colorToElement(Array.isArray(body.colors) ? body.colors[0] : null) || 'earth';
  return { objectLabel: '測試物品', weaponName: WEAPON_NAMES[element][0], confidence: 0.9 };
}

// B2-03：顏色都要是 #rrggbb、標籤 ≤ 3 個、地標 ≤ 5 個；不對就走保底
function checkMazeAnswer(a) {
  if (a && a.error) throw aiFailure('unclear_image'); // AI 說看不清楚（全黑、模糊、不是街景）
  const p = a && a.palette;
  const ok = p && ['wall', 'floor', 'light', 'fog'].every(k => isHexColor(p[k]))
    && Array.isArray(a.themeTags) && a.themeTags.length <= 3 && a.themeTags.every(isShortText)
    && Array.isArray(a.landmarks) && a.landmarks.length <= 5 && a.landmarks.every(isShortText);
  if (!ok) throw aiFailure('invalid_format');
  return {
    palette: { wall: p.wall.toLowerCase(), floor: p.floor.toLowerCase(), light: p.light.toLowerCase(), fog: p.fog.toLowerCase() },
    themeTags: a.themeTags.map(s => s.trim()),
    landmarks: a.landmarks.map(s => s.trim()),
  };
}

// B3-03、B3-04：只收 objectLabel、weaponName（≤ 8 字）、confidence；元素由顏色決定（body.element）
// B4-03：confidence < 0.4 走保底
function checkWeaponAnswer(a, body) {
  if (!a || typeof a !== 'object') throw aiFailure('invalid_format');
  const element = body.element;
  const name = typeof a.weaponName === 'string' ? a.weaponName.trim() : '';
  const label = typeof a.objectLabel === 'string' ? a.objectLabel.trim() : '';
  const confidence = Number(a.confidence);
  const ok = element in ELEMENTS
    && [...name].length >= 1 && [...name].length <= 8
    && [...label].length >= 1 && [...label].length <= 8
    && Number.isFinite(confidence);
  if (!ok) throw aiFailure('invalid_format');
  if (confidence < 0.4) throw aiFailure('low_confidence');
  return { element, objectLabel: label, weaponName: name, confidence };
}

// 物品向量圖：圖形種類要對、座標夾在畫布附近、顏色不對就給灰色；最多 30 個圖形、3 段文字
function checkSketchAnswer(a) {
  const raw = a && Array.isArray(a.parts) ? a.parts : null;
  if (!raw) throw aiFailure('invalid_format');
  const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.max(-10, Math.min(110, n)) : d; };
  const color = c => (isHexColor(c) ? c.toLowerCase() : '#888888');
  let texts = 0;
  const parts = [];
  for (const p of raw.slice(0, 30)) {
    if (!p || typeof p !== 'object') continue;
    if (p.t === 'rect' || p.t === 'ellipse') {
      const w = num(p.w), h = num(p.h);
      if (w <= 0 || h <= 0) continue;
      parts.push({ t: p.t, x: num(p.x), y: num(p.y), w, h, r: p.t === 'rect' ? Math.max(0, num(p.r)) : 0, c: color(p.c) });
    } else if (p.t === 'tri' && Array.isArray(p.p) && p.p.length >= 6) {
      parts.push({ t: 'tri', p: p.p.slice(0, 6).map(v => num(v)), c: color(p.c) });
    } else if (p.t === 'line' && Array.isArray(p.p) && p.p.length >= 4) {
      parts.push({ t: 'line', p: p.p.slice(0, 4).map(v => num(v)), lw: Math.max(.5, Math.min(12, num(p.lw, 2))), c: color(p.c) });
    } else if (p.t === 'text' && typeof p.v === 'string' && p.v.trim() && texts < 3) {
      texts++;
      parts.push({ t: 'text', x: num(p.x, 50), y: num(p.y, 50), s: Math.max(3, Math.min(30, num(p.s, 8))), v: p.v.trim().slice(0, 12), c: color(p.c) });
    }
  }
  if (parts.filter(p => p.t !== 'text').length < 2) throw aiFailure('invalid_format');
  return { parts };
}

// 場景描述：格式要對，但數量太多就截斷、少了的欄位給預設值（這是給美術參考的，不需要太嚴格）
function checkSceneAnswer(a) {
  if (!a || typeof a !== 'object' || typeof a.indoor !== 'boolean') throw aiFailure('invalid_format');
  const text = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
  const palette = (Array.isArray(a.palette) ? a.palette : []).filter(isHexColor).map(c => c.toLowerCase()).slice(0, 5);
  const objects = (Array.isArray(a.objects) ? a.objects : []).slice(0, 12).map(o => ({
    name: text(o && o.name, 10),
    count: Math.max(1, Math.min(50, Math.round(Number(o && o.count) || 1))),
    color: isHexColor(o && o.color) ? o.color.toLowerCase() : null,
    position: ['left', 'center', 'right'].includes(o && o.position) ? o.position : 'center',
    depth: ['near', 'middle', 'far'].includes(o && o.depth) ? o.depth : 'middle',
  })).filter(o => o.name && !isLivingThing(o.name)); // 不要人或動物
  const scene = {
    indoor: a.indoor,
    sceneType: text(a.sceneType, 10),
    timeOfDay: ['白天', '傍晚', '夜晚', '不明'].includes(a.timeOfDay) ? a.timeOfDay : '不明',
    lighting: text(a.lighting, 30),
    palette,
    objects,
    layout: text(a.layout, 60),
    mood: (Array.isArray(a.mood) ? a.mood : []).map(m => text(m, 8)).filter(Boolean).slice(0, 3),
  };
  if (!scene.sceneType || palette.length < 2 || objects.length < 1) throw aiFailure('invalid_format');
  return scene;
}

function isShortText(s) {
  return typeof s === 'string' && s.trim().length >= 1 && s.length <= 20;
}

/** 等 promise，超過 ms 就丟出 reason 錯誤（onTimeout 可以順便取消請求） */
export function withTimeout(promise, ms, reason, onTimeout) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (onTimeout) onTimeout();
      reject(aiFailure(reason));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
