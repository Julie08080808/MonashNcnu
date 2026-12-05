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

const MOCK_DELAY_MS = 1500;

// 讓 AI 只回 JSON 的說明（B2-03、B3-02、B3-03）
const PROMPTS = {
  weapon: `你是遊戲「Glitch Street」的武器鑑定師。請看照片中最主要的一個物品，把它變成一把五行武器。
只回傳一個 JSON 物件，不要任何其他文字、不要 markdown：
{"element":"metal 或 wood 或 water 或 fire 或 earth","objectLabel":"物品名稱","weaponName":"武器名稱","confidence":0到1的數字}

五行判斷：先看材質。金屬→metal；植物、木頭、紙→wood；液體、玻璃→water；會發光或發熱→fire；陶土、石頭、布料→earth。
看不出材質才看顏色：白或銀→metal、綠→wood、藍或黑→water、紅或橘→fire、黃或棕→earth。
objectLabel：繁體中文，最多 8 個字。
weaponName：繁體中文，最多 8 個字，要有梗、像遊戲武器。
confidence：你對這個判斷有多少把握；看不清楚是什麼物品就給低於 0.4 的數字。
範例：寶特瓶 → {"element":"water","objectLabel":"寶特瓶","weaponName":"深淵水刃","confidence":0.9}`,

  maze: `你是遊戲「Glitch Street」的美術設計。請看這張街景照片，替迷宮挑顏色和主題。
只回傳一個 JSON 物件，不要任何其他文字、不要 markdown：
{"palette":{"wall":"#rrggbb","floor":"#rrggbb","light":"#rrggbb","fog":"#rrggbb"},"themeTags":["…"],"landmarks":["…"]}

palette：都用 #rrggbb 格式。wall＝牆的顏色；floor＝地板，要比牆暗；light＝燈光，要亮；fog＝霧，要很暗。顏色要符合照片的氣氛。
themeTags：最多 3 個，繁體中文短詞，描述場景（例如「巷弄」「夜晚」「招牌」）。
landmarks：最多 5 個，繁體中文短詞，照片裡看得到的醒目東西（例如「紅色招牌」「機車」）。
如果照片太暗、太模糊、看不出內容，或明顯不是街道或建築的場景，就只回傳 {"error":"unclear"}。`,
};

const MAX_TOKENS = { weapon: 200, maze: 300 };

// AI 可能用中文回五行，順便接受
const ZH_ELEMENT = { 金: 'metal', 木: 'wood', 水: 'water', 火: 'fire', 土: 'earth' };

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
  const controller = new AbortController();
  const answer = await withTimeout(callModel(kind, body, env, controller.signal), timeoutMs, 'timeout', () => controller.abort());
  return kind === 'maze' ? checkMazeAnswer(answer) : checkWeaponAnswer(answer);
}

async function callModel(kind, body, env, signal) {
  const force = env.FORCE_FALLBACK;
  if (force === 'error') throw aiFailure('ai_error', 'FORCE_FALLBACK=error');
  if (force === 'timeout') return new Promise(() => {}); // 永遠不回答，讓外面逾時

  if (env.MOCK_AI === 'on') return mockAnswer(kind, body);
  if (!env.AI_API_KEY || !env.AI_BASE_URL || !env.AI_MODEL) throw aiFailure('ai_not_connected');

  const colorsHint = Array.isArray(body.colors) && body.colors.length
    ? `手機算出的主色（參考用）：${body.colors.filter(isHexColor).slice(0, 5).join(', ')}`
    : '';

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
  const element = colorToElement(Array.isArray(body.colors) ? body.colors[0] : null) || 'earth';
  return { element, objectLabel: '測試物品', weaponName: WEAPON_NAMES[element][0], confidence: 0.9 };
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

// B3-03、B3-04：只收 element、objectLabel、weaponName（≤ 8 字）、confidence；
// B4-03：confidence < 0.4 走保底
function checkWeaponAnswer(a) {
  if (!a || typeof a !== 'object') throw aiFailure('invalid_format');
  const element = ZH_ELEMENT[a.element] || (typeof a.element === 'string' ? a.element.trim().toLowerCase() : '');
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
