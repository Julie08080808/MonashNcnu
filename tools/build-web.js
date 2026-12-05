// 打包網頁，準備部署到 Cloudflare Pages。
// 把 web/ 和 shared/ 複製到 dist/（shared 放在 dist/shared/，網頁裡 ../shared/... 的路徑才對得上），
// 並把 Worker 的正式網址寫進 dist/config.js。
//
// 用法：npm run build:web -- https://glitch-street-api.xxx.workers.dev
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const api = (process.argv[2] || '').trim().replace(/\/+$/, '');

if (!/^https:\/\/[^\s'"]+$/.test(api)) {
  console.error('請在後面加上 Worker 的網址，例如：npm run build:web -- https://glitch-street-api.xxx.workers.dev');
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'web', 'three', 'three.module.js'))) {
  console.error('找不到 web/three/three.module.js，請先執行 npm run vendor');
  process.exit(1);
}

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, 'web'), dist, { recursive: true });
fs.cpSync(path.join(root, 'shared'), path.join(dist, 'shared'), { recursive: true });
fs.writeFileSync(path.join(dist, 'config.js'),
  `// 由 tools/build-web.js 自動產生\nexport const API_BASE = '${api}';\n`);

let files = 0, bytes = 0;
(function count(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) count(p); else { files++; bytes += fs.statSync(p).size; }
  }
})(dist);
console.log(`完成：dist/（${files} 個檔案，${(bytes / 1e6).toFixed(1)} MB），API = ${api}`);
