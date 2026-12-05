// 地圖相關、前後端共用的純函式（不用瀏覽器：沒有 DOM、canvas、WebGL），C 的後端可以直接 import。
//   mergeSceneSpecs  大家的場景照片 → 最多 3 區的地圖規格
//   buildServerWorld 伺服器自己產生地圖與碰撞：同一組 specs + seed，結果和每台手機上的畫面完全一樣
// 注意：world-generator.js 會間接 import three.js（只用到數學，不會畫圖）。後端打包時要把 'three' 指到
// vendor/three/build/three.module.js（wrangler.toml 的 [alias]，見 docs/backend-plan.md）。
import { generateWorld, buildCollision, DEFAULT_TEMPLATES } from '../engine/world-generator.js';
import { WorldCollision } from '../characters/core/CharacterCollider.js';
import { spawnSlots } from './rules.js';

/** 2–6 player photos → at most `max` regions (the map gets one 40 m region per spec). Same type photos merge. */
export function mergeSceneSpecs(specs, max = 3) {
  const out = [];
  for (const s of specs) {
    const same = out.find(o => o.sceneType === s.sceneType);
    if (same && (out.length >= max || specs.length > max)) { same.theme.lightColor = s.theme?.lightColor || same.theme.lightColor; continue; }
    if (out.length < max) out.push(structuredClone(s));
    else out[out.length - 1].theme.lightColor = s.theme?.lightColor || out[out.length - 1].theme.lightColor;
  }
  return out.length ? out : [structuredClone(DEFAULT_TEMPLATES.night_market)];
}

/**
 * 伺服器用：產生地圖並回傳 LocalServer.attachWorld() 需要的東西。
 * valid(x, z, r) 能不能站、ground(x, z) 地面高度、slots 6 個出生角落 —— 和前端 engine.valid / collision.heightAt 同一套算法。
 */
export function buildServerWorld(specs, seed) {
  const world = generateWorld(specs, seed);
  const collision = new WorldCollision(world, buildCollision(world));
  const valid = (x, z, r) => collision.isFree(x, z, r);
  return { world, valid, ground: (x, z) => collision.heightAt(x, z), slots: spawnSlots(world, valid) };
}
