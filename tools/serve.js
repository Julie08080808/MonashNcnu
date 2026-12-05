// 小型網頁伺服器：把 web/ 資料夾放到區網上，讓手機可以打開。
// 只用 Node 內建功能，不用另外下載任何東西。
// 用法：node tools/serve.js     （或 npm run web）
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.PORT) || 5173;
const ROOT = path.resolve(__dirname, '..', 'web');
// 手機和 Worker 共用的程式放在 shared/，網址 /shared/... 對應到這個資料夾
const SHARED = path.resolve(__dirname, '..', 'shared');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

http.createServer((req, res) => {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const isShared = urlPath.startsWith('/shared/');
  const base = isShared ? SHARED : ROOT;
  const file = path.join(base, isShared ? urlPath.slice('/shared'.length) : urlPath);
  // 安全：不准讀 web/、shared/ 以外的檔案
  if (!file.startsWith(base + path.sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('找不到：' + urlPath);
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store', // 改完程式，手機重新整理就看得到
    }).end(data);
  });
}).listen(PORT, '0.0.0.0', () => {
  console.log('測試頁已啟動，按 Ctrl+C 停止。');
  console.log(`  電腦：http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  手機：http://${net.address}:${PORT}   （手機要連同一個 Wi-Fi）`);
      }
    }
  }
});
