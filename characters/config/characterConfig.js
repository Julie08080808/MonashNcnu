// Character definitions. Every playable character is data: the shared controller, animator, input and
// collision systems read these values, so a new hero only needs a config entry + a model builder.

export const STATES = Object.freeze({
  IDLE: 'IDLE', WALK: 'WALK', RUN: 'RUN', JUMP: 'JUMP', FALL: 'FALL',
  ATTACK: 'ATTACK', SKILL: 'SKILL', HIT: 'HIT', DEATH: 'DEATH',
});

export const WIND_HERO = {
  id: 'wind_hero',
  name: '風之遊俠',
  element: 'wind',
  model: {
    // 'procedural' builder used immediately (and as the fallback); set `glb` to a .glb path to upgrade.
    builder: 'windHero',
    glb: null,                 // e.g. 'assets/models/characters/wind_hero.glb'
    scale: 1,                  // uniform scale applied to the model (procedural model is ~1.7 units tall)
    height: 1.7,               // GLB models are normalised to this height
    yawOffset: 0,              // rotate a GLB whose forward axis is not +Z
    handBone: 'hand_R',        // GLB bone / node that receives the weapon
  },
  stats: { hp: 100, attack: 22, defense: 8, attackRange: 3, attackAngle: 110, attackCooldown: 520 },
  movement: {
    walkSpeed: 4.2,            // m/s
    runSpeed: 7.0,             // m/s while Shift is held
    acceleration: 26,          // m/s² towards the target velocity
    deceleration: 32,          // m/s² when no input
    airControl: .55,           // multiplier for acceleration while airborne
    turnSpeed: 13,             // exponential turn rate (higher = snappier)
    jumpHeight: 1.05,          // metres
    gravity: 28,               // m/s²
    stepHeight: .26,           // curbs / bed borders lower than this are stepped onto
    maxFall: 30,               // terminal velocity
  },
  collision: { radius: .32, height: 1.6 },
  weapon: { type: 'windGlaive', particles: 28 },
  skills: [
    { id: 'gale_slash', name: '疾風斬', element: 'wind', damage: 30, range: 4, cooldown: 4000 },
  ],
  // State -> clip name inside a GLB. The procedural model ships its own poses for the same states.
  animations: {
    IDLE: 'Idle', WALK: 'Walk', RUN: 'Run', JUMP: 'Jump', FALL: 'Fall',
    ATTACK: 'Attack', SKILL: 'Skill', HIT: 'Hit', DEATH: 'Death',
  },
  crossfade: .18,              // seconds
  runThreshold: .62,           // fraction of runSpeed above which RUN plays
  colors: {
    skin: '#f7dccb', hair: '#e4e9ee', hairShade: '#aeb9c4', eye: '#1fcfb4',
    hood: '#0f3b47', hoodInner: '#08222a', gold: '#d9a441', tunic: '#1c6f5c', tunicDark: '#134d42',
    teal: '#2fe0c4', leather: '#6b4128', leatherDark: '#4a2b1a', pants: '#ece0cb', metal: '#c9d3dc',
  },
};

export const CHARACTERS = { [WIND_HERO.id]: WIND_HERO };

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(over)) out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  return out;
}
/** Returns a fresh config object (safe to mutate) with optional overrides deep-merged in. */
export function getCharacterConfig(id = WIND_HERO.id, overrides = {}) {
  const base = CHARACTERS[id];
  if (!base) throw Error(`Unknown character "${id}"`);
  return merge(structuredClone(base), overrides);
}
