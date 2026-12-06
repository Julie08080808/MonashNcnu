// 打包「組員的遊戲」（根目錄的 index.html）到 dist-game/，準備部署到 Cloudflare 讓手機打開。
// 只複製遊戲真的會用到的檔案（不含 node_modules、61MB 的模型原始下載包、測試檔）。
// 用法：npm run build:game
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'dist-game');
const COPY = [
  'index.html', 'demo.html', 'demo.js', 'maze-engine.js', 'style.css',
  'css', 'js', 'engine', 'characters', 'game', 'net', 'systems', 'ui', 'data',
  'vendor/three/build', 'vendor/three/LICENSE',
  'web/lib/image.js',
  ...['sedan', 'sedan-sports', 'hatchback-sports', 'taxi', 'suv', 'van', 'police', 'race'].map(n => `assets/models/cars/${n}.glb`), 'assets/models/cars/LICENSE-Kenney-CarKit.txt',
  'assets/models/mannequin.glb', 'assets/models/LICENSE-mannequin.txt',
  ...['Barbarian', 'Knight', 'Mage', 'Ranger', 'Rogue', 'Rogue_Hooded', 'Rig_Medium_General', 'Rig_Medium_MovementBasic'].map(n => `assets/models/kaykit/${n}.glb`), 'assets/models/kaykit/LICENSE-KayKit.txt',
];

// three.js 的 examples/jsm 有幾百個檔案，遊戲只用其中幾個：從遊戲程式裡找出 'three/addons/…'，
// 再順著它們彼此的 import 找出需要的檔案，只複製這些（其餘不打包，部署檔案變小）
const JSM = 'vendor/three/examples/jsm';
function usedAddons() {
  const need = new Set(), todo = [];
  const scan = file => { for (const m of fs.readFileSync(file, 'utf8').matchAll(/three\/addons\/([A-Za-z0-9_\/.\-]+\.js)/g)) todo.push(path.join(JSM, m[1])); };
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (/\.(js|html)$/.test(e.name)) scan(f); } };
  for (const rel of ['index.html', 'maze-engine.js', 'js', 'engine', 'characters', 'game', 'net', 'systems', 'ui']) { const f = path.join(root, rel); if (!fs.existsSync(f)) continue; fs.statSync(f).isDirectory() ? walk(f) : scan(f); }
  while (todo.length) {
    const rel = todo.pop().split(path.sep).join('/'); if (need.has(rel)) continue;
    const abs = path.join(root, rel); if (!fs.existsSync(abs)) { console.warn('三方檔案找不到：', rel); continue; } need.add(rel);
    for (const m of fs.readFileSync(abs, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+\.js)['"]/g)) todo.push(path.relative(root, path.resolve(path.dirname(abs), m[1])));
  }
  return [...need].sort();
}
COPY.push(...usedAddons());

fs.rmSync(out, { recursive: true, force: true });
let files = 0, bytes = 0;
for (const rel of COPY) {
  const from = path.join(root, rel);
  if (!fs.existsSync(from)) { console.warn('略過（找不到）：', rel); continue; }
  const to = path.join(out, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: src => { if (fs.statSync(src).isFile()) { files++; bytes += fs.statSync(src).size; } return true; } });
}
let ver = 'dev'; try { ver = require('child_process').execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); } catch {}
fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ ver, at: new Date().toISOString() }));
console.log(`完成：dist-game/（${files} 個檔案，${(bytes / 1e6).toFixed(1)} MB）`);
