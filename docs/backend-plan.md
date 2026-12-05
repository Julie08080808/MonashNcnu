# 後端規劃：把遊戲伺服器從房主手機搬到雲端

給 C（後端）、A（前端／規則）、B（AI）看。

## 目前進度（已上線）

- 遊戲伺服器：`wss://glitch-street-game.eilujchang9280.workers.dev`（`server/`，Cloudflare Worker + Durable Objects）
- 網站 `index.html` 預設連這台；網址加 `?server=local` 改回房主分頁的 LocalServer，加 `?gameServer=ws://127.0.0.1:8787` 連本機的 `wrangler dev`
- 完成：M1～M6（WebSocket、伺服器自己產生地圖、全部階段與對戰、道具／場地道具／對戰中拍照、Supabase 驗證、斷線重連與重新整理回到對戰）
- 還沒做：M7 防作弊（移動速度、穿牆檢查）、M8 六人壓力測試、對戰結束由伺服器寫回資料庫（目前仍由房主分頁呼叫 `finish_game`）

**改遊戲規則只要改 `net/GameServer.js`**（還有 `data/rules.json`、`data/items.json`），雲端和 LocalServer 都吃同一份。
改完要重新部署伺服器：在 `server/` 執行 `npx wrangler deploy`；網站也要重新部署（前端畫面的部分）。

| 檔案 | 做什麼 |
|---|---|
| `net/GameServer.js` | 遊戲規則核心：階段、對戰、道具、場地道具、Bot、排名、重連補送狀態 |
| `net/LocalServer.js` | 在房主分頁跑 GameServer，訊息走 Supabase Realtime（demo.html、`?server=local`） |
| `server/src/GameRoom.js` | 在 Durable Object 跑 GameServer，訊息走 WebSocket |
| `server/src/auth.js` | 用玩家的 Supabase 登入憑證確認身分、確認在房間名單裡、讀房主 |
| `server/src/index.js` | 入口：`/room/<roomId>` 轉給那個房間的 Durable Object，`/health` 檢查用 |
| `net/NetClient.js` | `WebSocketClient`：連線、送登入憑證、心跳、斷線自動重連 |
| `js/game-adapter.js` | 決定連雲端還是 LocalServer |
| `js/game-app.js` | 重新整理頁面後自動回到原本的房間（對戰中也可以） |

以下是原本的規劃，保留給之後補 M7、M8 參考。

## 1. 為什麼要搬

現在的對戰伺服器（`net/LocalServer.js`）跑在**房主的手機分頁**裡：

```
玩家手機 ──Supabase Realtime──▶ 房主手機（算傷害、道具、Bot、計時）──Supabase Realtime──▶ 所有玩家
```

問題：

| 問題 | 原因 |
|---|---|
| 房主特別卡 | 房主手機要同時畫 3D 和當伺服器（每秒 10 次計算所有人） |
| 操作有延遲、別人會瞬移 | 每個訊息多繞一圈：玩家 → Supabase → 房主 → Supabase → 玩家 |
| 房主切到背景，整場停住 | 瀏覽器會暫停背景分頁的計時器 |
| 人多會被限流 | Supabase Broadcast 是「所有人都收到所有訊息」，6 人時一秒幾百則，Supabase 免費版有每秒訊息數上限（實際數字以 Supabase 官網為準） |
| 可以作弊 | 房主的手機就是裁判，改程式就能改血量 |

搬到雲端後：

```
玩家手機 ◀──WebSocket──▶ 遊戲伺服器（每個房間一個）
```

訊息只走一段、只送給需要的人，房主和其他玩家一樣輕鬆。

**注意：** 畫面本身的卡頓（每秒畫面張數低）是手機畫 3D 的負擔，搬後端不會改善，要另外靠減少場景物件、降低畫質。

## 2. 技術選擇：Cloudflare Workers + Durable Objects

建議用 **Durable Objects**（以下簡稱 DO），每個房間一個 DO，玩家用 WebSocket 直接連進去。

| 考量 | Durable Objects | 自架 Node.js（Render / Fly.io） |
|---|---|---|
| 語言 | JavaScript，可以直接重用 `LocalServer.js`、`rules.js` | JavaScript，一樣能重用 |
| 一個房間一台 | 內建：同一個房間 id 永遠連到同一個 DO | 要自己管房間對應 |
| 帳號 | A 已有 Cloudflare 帳號，B 的 AI 也在 Cloudflare | 要再開新服務 |
| 免費額度 | 免費方案可用（SQLite 型 DO）；一場 6 人 5 分鐘約幾百～一千次計費請求，比賽規模夠用 | 免費方案會休眠，第一個人連要等 30 秒以上 |
| 延遲 | 自動放在離第一個連線玩家近的機房 | 固定在選的地區 |

**不變的部分：**
- Supabase 繼續負責：匿名登入、大廳、`rooms` / `players` 資料表、`start_game` / `finish_game`。
- B 的 AI Worker 不變，前端照樣直接呼叫。
- 只有「對戰中的即時訊息」改走新伺服器，取代 Supabase Realtime 的 RoomBus。

## 3. 前後端分工

| 伺服器（C）負責，前端不能決定 | 前端（A）負責 |
|---|---|
| 房間階段：大廳 → 場景照片 → 選角 → 道具照片 → 倒數 → 對戰 → 結算 | 3D 畫面、動畫、特效、介面 |
| 合併場景、決定地圖種子、出生角落 | 搖桿／鍵盤輸入 |
| 血量、扣血、防禦、護盾、穿透、擊倒、復活 | **自己角色的移動**：先在手機上動，再回報位置（手感才不會延遲），伺服器只檢查合不合理 |
| 道具：辨識結果換道具、道具欄上限、使用效果、虛空之手 | 照片壓縮、呼叫 B 的 AI |
| 場地道具：生成、撿取、重生 | 其他人的位置用內插變平滑（已經有了） |
| 膠囊、Bot | 顯示結算 |
| 5 分鐘計時、排名 | |
| 斷線判定、重連 | |
| 對戰結束時寫回 Supabase（`finish_game`） | |

原則：**會影響勝負的都由伺服器算**，前端只送「我想做什麼」（移動、攻擊、用道具），結果以伺服器回傳為準。現在的 LocalServer 已經是這個設計，所以前端遊戲邏輯幾乎不用改。

## 4. 連線流程

```
1. 大廳（Supabase，現狀不變）：建房、加入、選角色預覽、房主按開始 → start_game
2. 每個玩家：
   wss://glitch-street-game.<帳號>.workers.dev/room/<roomId>?token=<Supabase access token>
3. Worker 收到連線：
   a. 用 Supabase 驗證 token → 拿到 user id
   b. 查 players 表：這個 user 是不是這個房間的人？不是就拒絕
   c. 轉給這個房間的 DO（idFromName(roomId)）
4. DO：第一個進來的連線讓房間開始；房主 = rooms.host_id（不是第一個連線的人）
5. 對戰結束：DO 用 service key 呼叫 finish_game，並把排名寫進資料庫
```

**安全：** Supabase 的 service key 只放在 Worker 的秘密變數（`wrangler secret put`），絕對不能進 Git 或前端。

## 5. 訊息格式

**直接沿用 `net/protocol.js`**，那份就是規格。每則訊息是 JSON：`{ t: 類型, d: 內容 }`。

要改的地方：

| 訊息 | 改動 |
|---|---|
| `join` | 不用再帶名字，伺服器從 Supabase `players` 表讀名字 |
| `ping` | WebSocket 有自己的連線狀態，可以拿掉；改成伺服器偵測斷線（`webSocketClose`） |
| `addBot` / `removeBot` | 正式版要不要 Bot 待定，先保留給測試用 |
| `state` | 加上伺服器時間 `ts`，前端用來算延遲 |
| `input` | 伺服器要檢查移動速度（見第 7 節） |
| 新增 `reconnect` | 斷線 30 秒內重新連回同一個房間，拿回角色和道具 |

送給誰也要分清楚（現在全部廣播）：
- 只給自己：`welcome`、`reject`、`status`（被減速）
- 給所有人：`room`、`scene`、`matchStart`、`state`、`hit`、`fx`、`eliminated`、`respawn`、`pickup`、`pickupSpawn`、`itemUsed`、`sealed`、`matchEnd`

## 6. 伺服器怎麼知道地圖的牆在哪

Bot 移動、場地道具位置、出生角落都需要知道哪裡能走。現在是房主手機把前端的碰撞資料借給 LocalServer（`attachWorld`）。

伺服器自己算：
1. 伺服器決定 `seed`，合併大家的場景照片（`mergeSceneSpecs`）。
2. 呼叫 `generateWorld(specs, seed)` → `buildCollision(world)`，結果和前端一模一樣（同樣的種子產生同樣的地圖）。
3. 出生角落用 `spawnSlots(world, valid)`（`game/rules.js`）。

**已確認可行（A 做完了）：**
- 共用檔案 `game/scene.js`：`mergeSceneSpecs`（從 `recognition.js` 搬過來）和 `buildServerWorld(specs, seed)`，回傳 `{ world, valid, ground, slots }`，可以直接交給 `attachWorld()`。
- 不需要瀏覽器：在 Node 和 Cloudflare 的本機執行環境（`wrangler dev`）都跑過，一張地圖 30～50 ms。
- 前後端結果一致：同一組 specs + seed，伺服器算出的出生角落、哪裡能走、地面高度，和瀏覽器裡 `engine.valid` / `collision.heightAt` 完全一樣。
- 檢查工具：`node tools/check-server-world.mjs`（Node 22.15 以上），三種情況都通過。
- 打包後約 756 KB（gzip 151 KB），免費方案上限 3 MB。

**打包設定：** 地圖程式會間接匯入 three.js（只用到數學，不畫圖）。瀏覽器靠 import map 找到它，Worker 要在 `server/wrangler.toml` 加：

```toml
[alias]
"three" = "../vendor/three/build/three.module.js"
"three/addons/geometries/RoundedBoxGeometry.js" = "../vendor/three/examples/jsm/geometries/RoundedBoxGeometry.js"
"three/addons/utils/BufferGeometryUtils.js" = "../vendor/three/examples/jsm/utils/BufferGeometryUtils.js"
```

（路徑相對於 `wrangler.toml`。之後地圖程式如果多匯入別的 `three/addons/...`，這裡也要加一行，否則打包會報錯並告訴你缺哪一個。）

**後端不能匯入的檔案：** `game/recognition.js`（照片處理）、`net/RoomBus.js` 和 `js/supabase-client.js`（前端的 Supabase 連線）、`maze-engine.js`（3D 畫面）。

## 7. 防作弊（最低限度）

現在已有：
- 攻擊距離超過 14 公尺 → 不算
- 傷害超過角色最大值（`maxRawDamage`）→ 不算

要新增：
- **移動速度：** 兩次 `input` 之間移動距離 ÷ 時間 > 角色跑步速度 × 1.5 → 拉回上一個位置
- **穿牆：** 新位置 `valid(x, z) === false` → 拉回
- **用道具：** 伺服器檢查真的有這個道具（現在已經是）
- **場景照片：** `spec` 由前端送來，伺服器要用 `normalizeSceneSpec` 清理，數量上限要限制

## 8. 檔案結構

```
server/
  wrangler.toml          Worker 名稱、DO 綁定、Supabase URL（秘密變數另外設）
  src/
    index.js             入口：驗證 token、查房間、轉給 DO
    GameRoom.js          Durable Object：從 net/LocalServer.js 移植
    auth.js              驗證 Supabase token、查 players 表
    supabase.js          呼叫 finish_game、寫排名
  test/
    room.test.js         模擬 2～6 人跑完一場
（共用，前後端同一份）
  game/scene.js          mergeSceneSpecs、buildServerWorld（伺服器產生地圖用）
  game/rules.js
  engine/world-generator.js
  characters/config/characterConfig.js
  data/rules.json, data/items.json
```

`GameRoom.js` 和 `LocalServer.js` 的差別：

| LocalServer（現在） | GameRoom（新） |
|---|---|
| `new RoomBus(roomId)` 收發訊息 | `ctx.acceptWebSocket(ws)`、`webSocketMessage()` |
| `_send(to, …)` 廣播再由前端過濾 | 直接對那位玩家的 WebSocket 送 |
| `attachWorld()` 由房主給碰撞 | `attachWorld(buildServerWorld(specs, seed))` |
| `setInterval` 每秒 10 次 | 對戰中照樣用 `setInterval`；沒人連線時停掉 |
| 玩家 id 是隨機字串 | 玩家 id = Supabase user id |

## 9. 前端要改的（A）

1. `net/NetClient.js` 的 `WebSocketClient` 已經有骨架，補上：帶 token 連線、斷線自動重連、收到 `state.ts` 時算延遲。
2. `game/GameSession.js`：`host()` 不再建立 `LocalServer`，所有人都用 `join()`；房主只是多了「開始」按鈕的權限。
3. `js/game-adapter.js`：拿掉「房主等人到齊再送 start」的程式，改由伺服器在所有人連上後自動開始。
4. 切換開關：網址 `?server=local` 時繼續用現在的 LocalServer（沒網路、後端壞掉時還能測），預設用新伺服器。
5. `game/GameSession.js` 的 `_onScene`：地圖改由伺服器給的 `seed` 產生（現在已經是）。

## 10. 階段與驗收

| 階段 | 內容 | 怎樣算完成 | 誰 |
|---|---|---|---|
| M1 | Worker + DO 架起來，WebSocket 能連、能回音 | 兩支手機連同一房，A 送的訊息 B 收得到 | ✓ 完成 |
| M2 | 在 Worker 裡跑 `generateWorld` + `buildCollision`（`game/scene.js` 的 `buildServerWorld`） | 同一個種子，伺服器和瀏覽器算出的出生點一樣 | ✓ 完成 |
| M3 | 移植大廳 → 選角 → 道具照片 → 倒數 | `?server=ws` 時能走到倒數 | ✓ 完成 |
| M4 | 對戰：位置同步、攻擊、扣血、擊倒、復活、計時、排名 | 2 人打完 5 分鐘，結算正確 | ✓ 完成 |
| M5 | 道具效果、場地道具、對戰中拍照、膠囊 | 9 種道具效果和現在的 LocalServer 一樣 | ✓ 完成 |
| M6 | Supabase 驗證、斷線重連、寫回 finish_game | 非房間成員連不進來；斷線 30 秒內回來保留道具 | ✓ 完成 |
| M7 | 防作弊（第 7 節） | 改前端送超大移動距離會被拉回 | C |
| M8 | 6 人壓力測試，前端預設改用新伺服器 | 6 支手機打完一場，延遲 < 150 ms、沒有斷線 | 全員 |

M1～M4 完成就能比賽用；M5 以後是補齊功能和防作弊。

## 11. 費用估算（免費方案）

- 每場 6 人、5 分鐘、每人每秒最多 10 次輸入：約 18,000 則進來的訊息。
- DO 的 WebSocket 訊息以 20 則算 1 次請求計費 → 約 900 次請求／場。
- 免費方案每天 10 萬次請求 → 每天可以跑一百場以上。
- 伺服器送出的訊息（`state` 等）不另外計費。

## 12. 待決定

- [ ] 正式版要不要 Bot？（人數不夠 2 人時補 Bot？）
- [ ] 斷線多久算離開？（現在 30 秒）
- [ ] 排名要不要存進資料庫做排行榜？
- [ ] 中途加入：對戰開始後還能進來嗎？（現在不行）
- [ ] C 要用 Durable Objects 還是自己熟悉的方案？（訊息格式不變，換方案不影響前端）
