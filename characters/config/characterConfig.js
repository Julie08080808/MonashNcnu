// Character roster (六大角色設定總覽 V1.0). Every playable character is data: the shared controller,
// animator, input and collision systems read these values, and ChibiHero builds the model from `look`.
// Gameplay numbers (speeds, damage, range…) are derived from the five 0–100 abilities in `stats`.

export const STATES = Object.freeze({
  IDLE: 'IDLE', WALK: 'WALK', RUN: 'RUN', JUMP: 'JUMP', FALL: 'FALL',
  ATTACK: 'ATTACK', SKILL: 'SKILL', HIT: 'HIT', DEATH: 'DEATH',
});

export const STAT_KEYS = ['attack', 'defense', 'speed', 'range', 'control'];
export const STAT_LABELS = { attack: '攻擊', defense: '防禦', speed: '速度', range: '射程', control: '控制' };

/* ------------------------------------------------------------------ shared defaults */
// 寫實人形模特兒（Quaternius Universal Animation Library，CC0）。
// true＝6 個角色都用這個身體；false＝回到原本程式拼出來的 Q 版小人（一秒切回）。
const USE_MANNEQUIN = true;
// KayKit Adventurers（CC0）：6 個有造型的角色（騎士、法師、遊俠、蠻族、盜賊、兜帽盜賊），動作來自同骨架的 Rig_Medium 動作檔。
// true＝6 位英雄各用一個 KayKit 角色；false＝回到上面的寫實模特兒。
const USE_KAYKIT = true;
const KK = 'assets/models/kaykit/';
const MANNEQUIN_GLB = 'assets/models/mannequin.glb';

const BASE = {
  model: {
    builder: 'chibi',
    glb: USE_MANNEQUIN ? MANNEQUIN_GLB : null, // 載入成功就取代程式拼的小人；失敗會自動留著小人
    animGlbs: USE_KAYKIT ? [KK + 'Rig_Medium_General.glb', KK + 'Rig_Medium_MovementBasic.glb'] : [],   // 額外載入的動作檔（動作和角色骨架同名即可套用）
    scale: 1, height: USE_KAYKIT ? 1.55 : 1.7, yawOffset: 0, handBone: USE_KAYKIT ? 'handslotr' : USE_MANNEQUIN ? 'hand_r' : 'hand_R',
    // 幫模特兒穿衣服（依部位上色）。設成 null 就用模型原本的橘色。
    hideWeapon: USE_MANNEQUIN,   // true＝手上不拿法杖、拳套、弓等（空手；之後會拿撿起來的物品）
    outfit: USE_MANNEQUIN && !USE_KAYKIT ? { skin: '#d9a982', top: '#2f4a6b', pants: '#2b2d33', shoes: '#15161a', joints: '#2b2d33' } : null,
  },
  movement: {
    acceleration: 26, deceleration: 32, airControl: .55, turnSpeed: 13,
    jumpHeight: 1.05, gravity: 28, stepHeight: .26, maxFall: 30,
  },
  collision: { radius: .32, height: 1.6 },
  hp: 100,
  // 遊戲狀態 → 模型裡的動作名稱（模特兒的名稱見 preview-character.html）
  animations: USE_KAYKIT ? {
    IDLE: 'Idle_A', WALK: 'Walking_A', RUN: 'Running_A', JUMP: 'Jump_Start', FALL: 'Jump_Idle',
    ATTACK: 'Throw', SKILL: 'Use_Item', HIT: 'Hit_A', DEATH: 'Death_A',   // 免費包沒有近戰動作，攻擊用「揮臂丟擲」
  } : USE_MANNEQUIN ? {
    IDLE: 'Idle_Loop', WALK: 'Walk_Loop', RUN: 'Jog_Fwd_Loop', JUMP: 'Jump_Start', FALL: 'Jump_Loop',
    ATTACK: 'Punch_Jab', SKILL: 'Spell_Simple_Shoot', HIT: 'Hit_Chest', DEATH: 'Death01',
  } : {
    IDLE: 'Idle', WALK: 'Walk', RUN: 'Run', JUMP: 'Jump', FALL: 'Fall',
    ATTACK: 'Attack', SKILL: 'Skill', HIT: 'Hit', DEATH: 'Death',
  },
  crossfade: .1,   // 動畫切換的漸變秒數：越小反應越快（原本 .18）
  runThreshold: .62,
};

/* ------------------------------------------------------------------ the six heroes */
export const ROSTER = [
  {
    id: 'aero', name: '靈刃使', englishName: 'Aero', role: 'balanced', roleLabel: '均衡型',
    color: '#27BFAF', element: 'wind',
    weapon: { type: 'windGlaive', name: '靈刃長杖', grip: 'staff' },
    normalAttack: { name: '弧形刃光', shape: 'arc', angle: 110 },
    skill: { id: 'spirit_slash', name: '靈光斬', desc: '直線範圍傷害', cooldown: 5000 },
    strengths: '能力均衡，適合新手', weakness: '沒有特別突出的單項能力',
    stats: { attack: 75, defense: 60, speed: 72, range: 68, control: 55 },
    look: {
      colors: {
        skin: '#f7dccb', hair: '#e4e9ee', eye: ['#08403d', '#14a892', '#7af7e2'], brow: '#9aa6b2',
        hood: '#0f3b47', hoodInner: '#08222a', trim: '#d9a441', accent: '#2fe0c4', accentCloth: '#22a08d',
        tunic: '#1c6f5c', tunicDark: '#134d42', leather: '#6b4128', leatherDark: '#4a2b1a', pants: '#ece0cb',
        glove: '#6b4128', boots: '#6b4128', bootTrim: '#4a2b1a', metal: '#c9d3dc', cape: ['#103f4b', '#0b2c36'], capeBorder: '#d9a441',
      },
      hood: 'pointed', emblem: 'chevron', hair: 'swept', mark: 'wind', collar: 'capelet',
      skirt: 'tunic', sleeves: 'long', pants: 'puffy', boots: 'leather', pouch: true,
      cape: { length: .74, top: .34, bottom: .64, pattern: 'band' },
    },
  },
  {
    id: 'glacia', name: '霜盾衛', englishName: 'Glacia', role: 'tank', roleLabel: '防禦型',
    color: '#399DEB', element: 'ice',
    weapon: { type: 'frostShield', name: '寒晶巨盾', grip: 'shield' },
    normalAttack: { name: '巨盾撞擊', shape: 'arc', angle: 80 },
    skill: { id: 'ice_wall', name: '冰壁守護', desc: '展開護盾、減傷', cooldown: 9000 },
    strengths: '防禦最高', weakness: '移動慢、射程短',
    stats: { attack: 50, defense: 95, speed: 38, range: 30, control: 72 },
    look: {
      colors: {
        skin: '#f7dccb', hair: '#e3e8f0', eye: ['#0b2f5c', '#2a86d6', '#9fe0ff'], brow: '#97a3b5',
        hood: '#1b3e7a', hoodInner: '#0c1b38', trim: '#d6b25a', accent: '#5cc8ff', accentCloth: '#2f78c9',
        tunic: '#1d2333', tunicDark: '#141a28', leather: '#4e3a2c', leatherDark: '#2c2420', pants: '#1f2431',
        glove: '#22262f', boots: '#5d6573', bootTrim: '#c3ccd8', metal: '#c7d2de', cape: ['#1f4787', '#152f5f'], capeBorder: '#eef4ff',
        fur: '#f1f4f8', scarf: '#2c72c9', tabard: '#2766b8',
      },
      hood: 'tall', hoodFur: true, emblem: 'snow', hair: 'swept', mark: 'frost', collar: 'pauldrons', scarf: true,
      skirt: 'tabard', tabardIcon: 'snow', sleeves: 'long', pants: 'dark', boots: 'armored', pouch: false,
      cape: { length: .78, top: .4, bottom: .74, pattern: 'runes', fur: true },
    },
  },
  {
    id: 'volt', name: '雷羽獵手', englishName: 'Volt', role: 'ranged', roleLabel: '遠程爆發型',
    color: '#A855F7', element: 'thunder',
    weapon: { type: 'thunderBow', name: '雷鳴長弓', grip: 'bow' },
    normalAttack: { name: '紫色雷箭', shape: 'line', width: .7 },
    skill: { id: 'thunder_arrow', name: '落雷箭', desc: '命中後觸發雷擊', cooldown: 6000 },
    strengths: '射程最遠', weakness: '防禦最低',
    stats: { attack: 88, defense: 42, speed: 70, range: 92, control: 58 },
    look: {
      colors: {
        skin: '#f7dccb', hair: '#e6e2ef', streak: '#9b5cf0', eye: ['#2c0d52', '#8a45e8', '#dcb8ff'], brow: '#a39bb4',
        hood: '#1e1630', hoodInner: '#0e0a18', trim: '#d9b56a', accent: '#b56cff', accentCloth: '#6b33b8',
        tunic: '#1e1a2b', tunicDark: '#14111d', leather: '#3a2e3e', leatherDark: '#231b27', pants: '#1c1826',
        glove: '#1d1a24', boots: '#22202b', bootTrim: '#d9b56a', metal: '#cfc8dd', cape: ['#5b2aa0', '#3a1a6e'], capeBorder: '#d9b56a',
        scarf: '#6f35c4', tabard: '#3c2470',
      },
      hood: 'pointed', emblem: 'bolt', hair: 'swept', streak: true, mark: 'bolt', collar: 'none', scarf: true,
      skirt: 'tabard', tabardIcon: 'bolt', sleeves: 'short', pants: 'dark', boots: 'armored', pouch: true,
      cape: { length: .62, top: .32, bottom: .6, pattern: 'band' },
    },
  },
  {
    id: 'pyra', name: '炎拳徒', englishName: 'Pyra', role: 'fighter', roleLabel: '近戰爆發型',
    color: '#F25D38', element: 'fire',
    weapon: { type: 'flameGauntlets', name: '熾焰拳套', grip: 'fists' },
    normalAttack: { name: '連續揮拳', shape: 'arc', angle: 90 },
    skill: { id: 'blaze_smash', name: '爆炎重擊', desc: '近戰範圍爆炸', cooldown: 6500 },
    strengths: '攻擊與速度最高', weakness: '射程最短、控制較低',
    stats: { attack: 93, defense: 48, speed: 74, range: 22, control: 40 },
    look: {
      colors: {
        skin: '#f7d6c2', hair: '#eeeaea', streak: '#d23a2a', eye: ['#5a0e06', '#e2441f', '#ffc06a'], brow: '#a8a0a0',
        hood: '#2a1d22', hoodInner: '#160f12', trim: '#c9965a', accent: '#ff7a2a', accentCloth: '#c7352a',
        tunic: '#221c22', tunicDark: '#161216', leather: '#4a3226', leatherDark: '#2b1d17', pants: '#231d24',
        glove: '#2a2124', boots: '#2b2328', bootTrim: '#c9965a', metal: '#bfc4cc', cape: ['#b8261f', '#7e1713'], capeBorder: '#2a1d22',
        scarf: '#c8231c', tabard: '#2a1d22', strap: '#d9d6dc',
      },
      hood: 'none', hair: 'spiky', streak: true, horns: true, mask: 'pyra', mark: 'flame', collar: 'none', scarf: true,
      skirt: 'tabard', tabardIcon: 'flame', sleeves: 'none', pants: 'dark', boots: 'armored', pouch: true,
      cape: { length: .55, top: .3, bottom: .62, pattern: 'flame' },
    },
  },
  {
    id: 'sylva', name: '森語使', englishName: 'Sylva', role: 'support', roleLabel: '恢復輔助型',
    color: '#70AD42', element: 'wood',
    weapon: { type: 'vineStaff', name: '森息法杖', grip: 'staff' },
    normalAttack: { name: '種子彈', shape: 'line', width: .6 },
    skill: { id: 'life_bloom', name: '生命綻放', desc: '回血、敵人減速', cooldown: 8000 },
    strengths: '恢復能力強', weakness: '基礎攻擊較低',
    stats: { attack: 52, defense: 58, speed: 60, range: 76, control: 80 },
    look: {
      colors: {
        skin: '#f8ddcc', hair: '#eceff0', streak: '#8fd16a', eye: ['#173d12', '#4fae2f', '#c6f59a'], brow: '#a4aca2',
        hood: '#1f5a2c', hoodInner: '#0f2e17', trim: '#d8bb72', accent: '#8dff5a', accentCloth: '#3f8f3a',
        tunic: '#2f7a3a', tunicDark: '#f1ead8', leather: '#6b4a2e', leatherDark: '#4a3220', pants: '#f4efe4',
        glove: '#f8ddcc', boots: '#6b4a2e', bootTrim: '#d8bb72', metal: '#d8bb72', cape: ['#4f9a3c', '#2e6a2a'], capeBorder: '#d8bb72',
        leaf: '#6cc04a',
      },
      hood: 'tall', emblem: 'leaf', flower: true, hair: 'long', streak: true, mark: 'leaf', collar: 'leafCollar',
      skirt: 'leafRobe', sleeves: 'wide', pants: 'bare', boots: 'leather', pouch: true,
      cape: { length: .68, top: .34, bottom: .7, pattern: 'leaf' },
    },
  },
  {
    id: 'noctis', name: '夜咒者', englishName: 'Noctis', role: 'disruptor', roleLabel: '戰術干擾型',
    color: '#9290A7', element: 'void',
    weapon: { type: 'voidGrimoire', name: '虛印魔書', grip: 'book' },
    normalAttack: { name: '黑白能量彈', shape: 'line', width: .6 },
    skill: { id: 'void_seal', name: '虛空封印', desc: '移除敵方一個尚未使用的道具', cooldown: 10000 },
    strengths: '控制最高', weakness: '正面戰鬥能力普通',
    stats: { attack: 64, defense: 50, speed: 66, range: 80, control: 90 },
    look: {
      colors: {
        skin: '#f5ddd0', hair: '#e8e8ee', eye: ['#2a2836', '#7d7a92', '#e4e2ee'], brow: '#9c9aa8',
        hood: '#17151d', hoodInner: '#0a090d', trim: '#d9d8e2', accent: '#c7b6ff', accentCloth: '#efeef4',
        tunic: '#1b1921', tunicDark: '#efeef4', leather: '#2a2730', leatherDark: '#18161c', pants: '#1b1921',
        glove: '#f5ddd0', boots: '#1d1b22', bootTrim: '#d9d8e2', metal: '#d9d8e2', cape: ['#1b1921', '#111015'], capeBorder: '#efeef4',
      },
      hood: 'pointed', emblem: 'crown', hair: 'swept', mask: 'noctis', mark: 'void', collar: 'capelet',
      skirt: 'robe', sleeves: 'wide', pants: 'dark', boots: 'armored', pouch: true,
      cape: { length: .78, top: .36, bottom: .78, pattern: 'runes' },
    },
  },
];

// 每位英雄對應的 KayKit 角色
if (USE_KAYKIT) { const KK_OF = { aero: 'Rogue', glacia: 'Knight', volt: 'Ranger', pyra: 'Barbarian', sylva: 'Mage', noctis: 'Rogue_Hooded' }; for (const h of ROSTER) h.model = { ...(h.model || {}), glb: KK + KK_OF[h.id] + '.glb' }; }

export const CHARACTERS = Object.fromEntries(ROSTER.map(c => [c.id, c]));
const ALIASES = { wind_hero: 'aero' };
export const DEFAULT_CHARACTER = 'aero';

/* ------------------------------------------------------------------ stat → gameplay mapping */
/** Turns the five 0–100 abilities into concrete gameplay numbers (tweak balance here). */
export function deriveGameplay(stats) {
  const walk = 2.4 + stats.speed * .026;                  // speed 38 → 3.4 m/s … 74 → 4.3 m/s
  return {
    movement: { walkSpeed: +walk.toFixed(2), runSpeed: +(walk * 1.65).toFixed(2) },
    combat: {
      damage: Math.round(stats.attack * .3),               // attack 93 → 28 per hit
      damageTakenMultiplier: +(1 - stats.defense / 200).toFixed(3), // defense 95 → takes 52.5%
      range: +(1.6 + stats.range * .045).toFixed(2),       // range 22 → 2.6 m … 92 → 5.7 m
      controlPower: stats.control / 100,                   // scales slow / shield / seal effects
      attackCooldown: 520,
    },
  };
}

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(over)) out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  return out;
}

/** Fresh, fully-resolved config for a character (safe to mutate), with optional overrides merged in. */
export function getCharacterConfig(id = DEFAULT_CHARACTER, overrides = {}) {
  const def = CHARACTERS[ALIASES[id] || id];
  if (!def) throw Error(`Unknown character "${id}"`);
  const g = deriveGameplay(def.stats);
  const cfg = merge(structuredClone(BASE), structuredClone(def));
  cfg.movement = { ...cfg.movement, ...g.movement };
  cfg.combat = g.combat;
  cfg.weapon = { particles: 28, ...cfg.weapon };
  return merge(cfg, overrides);
}
