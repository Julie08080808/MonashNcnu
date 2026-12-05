// 把 three.js 從 node_modules 複製到 web/three/，手機打開網頁時就不用連外網。
// 用法：npm run vendor（裝好或升級 three 之後跑一次）
const fs = require('fs');
const path = require('path');

const from = path.resolve(__dirname, '..', 'node_modules', 'three', 'build');
const to = path.resolve(__dirname, '..', 'web', 'three');
fs.mkdirSync(to, { recursive: true });
for (const f of ['three.module.js', 'three.core.js']) {
  fs.copyFileSync(path.join(from, f), path.join(to, f));
  console.log('複製', f);
}
fs.copyFileSync(path.resolve(from, '..', 'LICENSE'), path.join(to, 'three.LICENSE'));
console.log('完成：web/three/');
