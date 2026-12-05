// 檢查「後端可以自己產生地圖」：在 Node（沒有瀏覽器）裡跑 game/scene.js，確認
//   1. 不需要 DOM / canvas / WebGL 就能產生地圖和碰撞
//   2. 同一組 specs + seed，每次結果都一樣（前後端算出來的出生點、能不能走才會一致）
//   3. 產生一張地圖要多久（伺服器每場只做一次）
// 用法（Node 22.15 以上）：node tools/check-server-world.mjs
// 瀏覽器那邊的對照：在 demo.html 的主控台跑同樣的 specs + seed，spawnSlots 的結果要和這裡印出來的一樣。
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// 瀏覽器靠 index.html 的 import map 找到 three；Node 沒有，這裡做一樣的對應（後端打包用 wrangler 的 [alias]）
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: pathToFileURL(root + 'vendor/three/build/three.module.js').href, shortCircuit: true };
    if (spec.startsWith('three/addons/')) return { url: pathToFileURL(root + 'vendor/three/examples/jsm/' + spec.slice(13)).href, shortCircuit: true };
    return next(spec, ctx);
  },
});

if (typeof document !== 'undefined' || typeof window !== 'undefined') throw Error('這個檢查要在沒有瀏覽器的環境跑');

const { buildServerWorld, mergeSceneSpecs } = await import('../game/scene.js');
const { DEFAULT_TEMPLATES } = await import('../engine/world-generator.js');
await import('../game/rules.js');
await import('../characters/config/characterConfig.js');

// 模擬一張辨識過的照片（recognition.js 的 photoObjects 會產生這種規格）
const photo = {
  ...structuredClone(DEFAULT_TEMPLATES.night_market), sceneId: 'photo_night_market',
  theme: { ...DEFAULT_TEMPLATES.night_market.theme, accentColor: '#ff6699', lightColor: '#ffe08a' },
  objects: [{ type: 'stall', quantity: 6, color: '#ff3366' }, { type: 'scooter', quantity: 9 }, { type: 'signboard', quantity: 8, color: '#ffcc00' }, ...DEFAULT_TEMPLATES.night_market.objects],
};
const cases = [
  { name: '兩個模板', specs: [DEFAULT_TEMPLATES.park, DEFAULT_TEMPLATES.city], seed: 20261205 },
  { name: '照片 + 模板', specs: mergeSceneSpecs([photo, DEFAULT_TEMPLATES.park, DEFAULT_TEMPLATES.city]), seed: 42 },
  { name: '6 人合併成 3 區', specs: mergeSceneSpecs([photo, photo, DEFAULT_TEMPLATES.park, DEFAULT_TEMPLATES.park, DEFAULT_TEMPLATES.city, DEFAULT_TEMPLATES.city]), seed: 7 },
];

const fingerprint = ({ world, valid, ground, slots }) => {
  const { width, depth } = world.worldSize, h = createHash('sha1');
  h.update(JSON.stringify(slots));
  for (let x = .5; x < width; x += 1.3) for (let z = .5; z < depth; z += 1.1) h.update(valid(x, z, .4) ? '1' : '0').update(ground(x, z).toFixed(3));
  return h.digest('hex').slice(0, 12);
};

let failed = false;
for (const c of cases) {
  const t0 = performance.now();
  const a = buildServerWorld(structuredClone(c.specs), c.seed);
  const ms = performance.now() - t0;
  const b = buildServerWorld(structuredClone(c.specs), c.seed);
  const same = fingerprint(a) === fingerprint(b);
  failed ||= !same || a.slots.length !== 6;
  console.log(`${same ? 'OK ' : 'NG '} ${c.name}：${a.world.worldSize.width}×${a.world.worldSize.depth} m、${a.world.objects.length} 個物件、${Math.round(ms)} ms、指紋 ${fingerprint(a)}${same ? '' : '（兩次結果不同！）'}`);
  console.log(`    出生角落 ${JSON.stringify(a.slots)}`);
}
console.log(failed ? '\n有問題：見上面標 NG 的項目' : '\n全部通過：後端可以自己產生和前端一樣的地圖');
process.exit(failed ? 1 : 0);
