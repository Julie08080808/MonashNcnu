import { MazeEngine, generateWorld, DEFAULT_TEMPLATES } from './maze-engine.js';
import { CharacterSelect } from './ui/CharacterSelect.js';
import { CHARACTERS, DEFAULT_CHARACTER } from './characters/config/characterConfig.js';
import { RoomUI } from './ui/RoomUI.js';
import { GameSession } from './game/GameSession.js';
import { loadRules } from './game/rules.js';
let session = null; // multiplayer session (null = sandbox / menu)

const $ = id => document.getElementById(id);
const notice = $('notice'), status = $('status');
let engine, photoURL, seed = 20261205;

const HELP = 'WASD / 方向鍵 移動 · Shift 奔跑 · Space 跳躍 · J 普攻 · E 技能 · 1–3 五行 · C 換角';
let savedHero = DEFAULT_CHARACTER;
try { const h = localStorage.getItem('ga-hero'); if (CHARACTERS[h]) savedHero = h; } catch {}
const labels = { night_market: '霓虹夜市', city: '霓虹都市', park: '幻光公園', classroom: '霓虹教室' };

function onEvent(e) {
  session?.onEngineEvent(e);
  if (session?.active && e.type === 'attack' && !e.hits.length) return;
  if (e.type === 'region') $('zone').textContent = labels[e.region?.type] || e.region?.id || '三區融合';
  if (e.type === 'attack') status.textContent = (e.name ? `${e.name}！` : '') + (e.hits.length ? `命中 ${e.hits.length} 名敵人 · 傷害 ${e.hits.map(h => h.damage).join(', ')}` : '靠近敵人並面向對方');
  if (e.type === 'skill') {
    if (e.ready === false) status.textContent = `${e.name} 冷卻中（${(e.remaining / 1000).toFixed(1)} 秒）`;
    else status.textContent = `${e.name}！` + (e.hits?.length ? ` 命中 ${e.hits.length} 名 · 傷害 ${e.hits.map(h => h.damage).join(', ')}` : '') + (e.note ? ` · ${e.note}` : '');
  }
  if (e.type === 'hero') { showHero(e.config); status.textContent = `已切換為 ${e.config.name}（${e.config.roleLabel}）· ${HELP}`; }
  if (e.type === 'shop') status.textContent = '進入改造站，已傳送回出生點';
  if (e.type === 'quality') { $('quality').dataset.active = e.quality; $('qualityLabel').textContent = e.label; }
  if (e.type === 'loaded') console.info('[Glitch Arena] world built', e.stats, e.issues);
  if (e.type === 'characterLoad') {
    if (e.phase === 'loading' || e.phase === 'progress') status.textContent = `載入角色模型… ${Math.round((e.progress || 0) * 100)}%`;
    else if (e.phase === 'fallback') { status.textContent = '角色模型載入失敗，已使用程式化角色模型'; console.warn('[character]', e.error); }
    else if (e.phase === 'ready') status.textContent = HELP;
  }
}

// Template JSON is the primary source; if a file is missing or broken we fall back to the built-in copy.
async function loadTemplateSpec(name) {
  try {
    const r = await fetch(`data/templates/${name}.json`, { cache: 'no-cache' });
    if (!r.ok) throw Error(r.status);
    return await r.json();
  } catch (err) {
    console.warn(`[templates] ${name}.json 讀取失敗，使用內建模板`, err);
    return DEFAULT_TEMPLATES[name] || DEFAULT_TEMPLATES.night_market;
  }
}

async function generate() {
  const value = $('template').value;
  const names = value === 'mixed' ? ['night_market', 'city', 'park'] : [value];
  const specs = await Promise.all(names.map(loadTemplateSpec));
  load(generateWorld(specs, seed++));
}

function load(world) {
  notice.hidden = false; notice.textContent = '建構場景中…';
  // let the notice paint before the (synchronous) world build
  requestAnimationFrame(() => setTimeout(() => {
    try {
      engine.loadMap(world);
      engine.addPlayer({ id: 'me', position: world.spawnPoints[0], local: true });
      showHero(engine.localConfig);
      const spots = (world.enemySpots?.length ? world.enemySpots : world.spawnPoints.slice(1)).filter(p => engine.valid(p[0], p[2]));
      spots.slice(0, 6).forEach((pos, i) => engine.addPlayer({ id: `rival${i}`, position: pos, element: ['metal', 'water', 'wood', 'earth', 'fire', 'metal'][i], local: false }));
      notice.hidden = true;
      const warn = world.meta?.issues?.length ? ` · ${world.meta.issues[0]}` : '';
      status.textContent = HELP + warn;
    } catch (err) {
      notice.textContent = '場景載入失敗：' + err.message;
      console.error(err);
    }
  }, 0));
}

try {
  engine = new MazeEngine($('game'), { onEvent, theme: { name: 'stylized-neon' }, quality: localStorage.getItem('ga-quality') || 'auto', hero: savedHero });
  await generate(); // background map behind the menu (also the sandbox map)
} catch (e) {
  notice.textContent = '載入失敗：' + e.message;
  throw e;
}

$('reload').onclick = () => generate().catch(e => status.textContent = e.message);
$('reset').onclick = () => engine.reset();

/* ---- character select (角色選擇) + normal attack / skill ---- */
function showHero(cfg) {
  if (!cfg) return;
  document.documentElement.style.setProperty('--hero', cfg.color);
  $('heroName').textContent = `${cfg.name} ${cfg.englishName}`;
  $('atkName').textContent = cfg.normalAttack.name;
  $('skillName').textContent = cfg.skill.name;
  $('atk').title = `普攻：${cfg.normalAttack.name} (J)`;
  $('skill').title = `${cfg.skill.name}：${cfg.skill.desc} · 冷卻 ${cfg.skill.cooldown / 1000} 秒 (E)`;
}
const picker = new CharacterSelect({
  current: savedHero,
  onOpen: () => engine.inputs.setEnabled(false),
  onClose: () => engine.inputs.setEnabled(true),
  onConfirm: (id, changed) => { if (changed) engine.setHero(id); },
});
const openPicker = () => { if (session?.active) return; jx = jy = 0; move(); picker.open(); };
$('pick').onclick = $('heroBtn').onclick = openPicker;
$('atk').onpointerdown = e => { e.preventDefault(); engine.attack(); };
$('skill').onpointerdown = e => { e.preventDefault(); engine.skill(); };
(function cooldownUI() {
  const k = engine.skillCooldown?.() || 0;
  $('skill').style.setProperty('--cd', k.toFixed(3)); $('skill').classList.toggle('cooling', k > 0);
  requestAnimationFrame(cooldownUI);
})();
/* ---- main menu → multiplayer room (假伺服器 / 之後換 C 的後端) or the offline sandbox ---- */
const { rules, items } = await loadRules();
const ui = new RoomUI({ stage: $('game'), onZone: z => $('zone').textContent = z });
function startSession() {
  session = new GameSession({ engine, ui, rules, items, onStatus: onEvent });
  document.body.classList.add('room-mode');
  status.textContent = 'J 普攻 · E 技能 · Q/R/F 道具 · Shift 奔跑 · Space 跳躍';
  return session;
}
engine.inputs.setEnabled(false);
ui.showMenu({
  onHost: async name => { await startSession().host(name); },
  onJoin: async (code, name) => { if (!/^\d{4}$/.test(String(code).trim())) throw Error('請輸入 4 位數房號'); try { await startSession().join(code, name); } catch (e) { session = null; document.body.classList.remove('room-mode'); throw e; } },
  onSolo: async name => { await startSession().host(name, { bots: 2 }); },
  onSandbox: () => { engine.inputs.setEnabled(true); picker.open(); }, // 開場先選角色（預設為上次選擇；Esc / Enter 直接出戰）
});
$('quality').onclick = () => {
  const next = engine.quality === 'high' ? 'low' : 'high';
  localStorage.setItem('ga-quality', next);
  engine.setQuality(next);
};

document.querySelectorAll('[data-element]').forEach(b => b.onclick = () => { engine.attack({ element: b.dataset.element }); b.blur(); });
for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => b.blur()); // keep Space for jumping

$('json').onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    load(d.worldSize ? d : generateWorld(Array.isArray(d) ? d : [d], seed++));
  } catch (err) {
    status.textContent = '匯入失敗（改用預設模板）：' + err.message;
    load(generateWorld([DEFAULT_TEMPLATES.night_market], seed++));
  }
  e.target.value = '';
};

// Photo -> (future) AI recognition -> SceneSpec. Until a recogniser is connected, or whenever it fails,
// the default template for the currently selected scene is used.
async function recognizeScene(/* file */) {
  return null; // hook: return a SceneSpec object from your AI service here
}
$('photo').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  if (photoURL) URL.revokeObjectURL(photoURL);
  photoURL = URL.createObjectURL(f);
  $('preview').src = photoURL;
  $('photoPanel').hidden = false;
  let spec = null;
  try { spec = await recognizeScene(f); } catch (err) { console.warn('[recognize] failed', err); }
  if (spec) { load(generateWorld([spec], seed++)); status.textContent = '已依照片辨識結果生成場景'; }
  else {
    const name = $('template').value === 'mixed' ? 'night_market' : $('template').value;
    load(generateWorld([await loadTemplateSpec(name)], seed++));
    status.textContent = '尚未連接 AI 辨識，已改用預設模板：' + labels[name];
  }
  e.target.value = '';
};

// Keyboard movement / run / jump is handled by systems/InputManager.js inside the engine.
// Here: attack hotkeys + the on-screen joystick (analog input) + jump button.
let joy = $('joystick'), knob = $('knob'), jx = 0, jy = 0, pointer = null;
function move() { engine.setMovement(jx, jy); }
window.addEventListener('keydown', e => {
  const k = e.key;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || picker.isOpen || session?.picker.isOpen || e.ctrlKey || e.metaKey || e.altKey) return;
  if (session?.active && session.phase !== 'match') return;
  const slot = { q: 0, r: 1, f: 2, g: 3, v: 4 }[k.toLowerCase()];
  if (slot != null && session?.active && !e.repeat) { session.useItem(slot); return; }
  if (['1', '2', '3'].includes(k)) {
    e.preventDefault();
    if (!e.repeat) engine.attack({ element: ['fire', 'water', 'wood'][+k - 1] });
  }
  const lk = k.toLowerCase();
  if (lk === 'j' && !e.repeat) engine.attack();
  if (lk === 'e' && !e.repeat) engine.skill();
  if (lk === 'c' && !e.repeat) openPicker();
});
window.addEventListener('blur', () => { jx = jy = 0; move(); });
$('jump').onpointerdown = e => { e.preventDefault(); engine.jump(); };
function drag(e) {
  const r = joy.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2, k = Math.min(1, 32 / Math.max(1, Math.hypot(x, y)));
  jx = x * k / 32; jy = y * k / 32; knob.style.transform = `translate(calc(-50% + ${x * k}px),calc(-50% + ${y * k}px))`; move();
}
joy.onpointerdown = e => { e.preventDefault(); pointer = e.pointerId; joy.setPointerCapture(pointer); drag(e); };
joy.onpointermove = e => { if (e.pointerId === pointer) drag(e); };
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) joy.addEventListener(t, () => { pointer = null; jx = jy = 0; knob.style.transform = 'translate(-50%,-50%)'; move(); });

window.__gameReady = true;
window.glitchArena = { get engine() { return engine; }, get session() { return session; }, generateWorld }; // debug handle
