# Glitch Street（錯位街區）

> **Create Your World in One Picture**：一張照片，變出你的遊戲世界

用手機拍一張照片，AI 就會把它變成遊戲裡的東西：

- 📷 拍**街景或房間**，變成**迷宮**或 **3D 場景**
- 📷 拍一個**物品**（杯子、湯匙、植物……），依照它的顏色變成**元素武器**（金、木、水、火、土、雷、光、暗）

---

## 🧭 先看懂整體流程

```
 ① 手機拍照
      ↓
 ② 手機把照片縮小、壓縮，並找出照片裡的主要顏色
      ↓
 ③ 手機把照片送到「後端」（放在雲端的程式）
      ↓
 ④ 後端去問 AI：「這張照片裡有什麼？」
      ↓
 ⑤ 後端把 AI 的回答整理好，回傳給手機
      ↓
 ⑥ 手機把迷宮、場景或武器畫出來

 ✋ 如果 AI 壞掉、網路斷了或回答太慢，就改用「保底規則」自動產生結果，遊戲照樣能玩。
```

**為什麼要有「後端」，不讓手機直接問 AI？**
因為問 AI 需要一把**金鑰**（就像密碼）。如果把金鑰放在手機的網頁裡，任何人都能把它偷走。所以金鑰只放在雲端的後端，由後端代替手機去問 AI。

---

## 📁 資料夾在放什麼

這個專案全部都用 **JavaScript** 寫，但分成好幾個部分。

```
Game/
├── web/         ① 手機上看到的網頁（畫面）
├── worker/      ② 後端：在雲端幫忙問 AI
├── shared/      ③ 共用規則：① 和 ② 都會用到
├── tools/       🔧 小工具：開啟測試網站、打包
├── dist/        📦 打包好的成品（自動產生，不要手動修改！）
├── mock/        🧪 假資料，給其他組員先拿去測試
├── resources/   📄 需求文件、手機測試清單
├── package.json        專案的「說明書」：有哪些指令、用了哪些套件
├── wrangler.toml       後端的設定（部署到 Cloudflare 用）
└── wrangler.web.toml   網頁的設定（部署到 Cloudflare 用）
```

### ① `web/`：手機畫面

網頁由 3 種語言組成：

- **HTML**：畫面上有**什麼東西**（按鈕、圖片、文字）
- **CSS**：東西**長什麼樣子**（顏色、大小、位置）。這個專案的 CSS 直接寫在每個 `.html` 檔裡面的 `<style>` 區塊，所以沒有獨立的 `.css` 檔。
- **JavaScript（.js）**：按下按鈕之後**會發生什麼事**

| 檔案 | 做什麼 |
|---|---|
| `index.html` | **主遊戲頁**：拍照、看武器、看場景 |
| `scene.html` | 把房間照片變成 3D 場景的頁面 |
| `dev.html` | 開發者測試頁（測顏色辨識、冷卻時間等），玩家不會看到 |
| `config.js` | 記錄後端的網址 |
| `lib/image.js` | 把照片**縮小、壓縮**，並找出最多 5 個主要顏色 |
| `lib/api.js` | 把照片**送給後端**；如果斷網，就在手機上自己產生武器 |
| `lib/cooldown.js` | 拍完一次要等 **8 秒**才能再拍（重新整理頁面也跳不過） |
| `lib/scene3d.js` | 用 three.js **蓋出 3D 房間**，鏡頭會慢慢繞著房間轉 |
| `lib/toys.js` | 把物品**畫出來**（杯子、瓶子、植物、石頭……） |
| `scenes/classroom.json` | 一個做好的教室場景範例 |
| `three/` | **three.js**：別人寫好的 3D 繪圖工具，直接複製進來用 |

### ② `worker/`：後端（在雲端執行）

「Worker」是 Cloudflare 提供的一種小型後端程式，會一直在網路上等待手機送照片過來。

| 檔案 | 做什麼 |
|---|---|
| `src/index.js` | **總指揮**：收到照片後依序做：安全檢查 → 檢查照片太不太大 → 看看以前有沒有答過 → 問 AI → 回傳結果。**任何一步失敗都改用保底結果** |
| `src/ai.js` | 實際**問 AI** 的程式 |
| `src/cache.js` | **快取**：同一張照片 24 小時內再送一次，就直接拿上次的答案，不用再問 AI（又快又省錢） |
| `src/cors.js` | **門禁**：只讓我們自己的網頁使用這個後端 |

後端提供 4 個「窗口」（API）：

| 窗口 | 送進去 | 拿回來 |
|---|---|---|
| `/api/maze` | 街景照片 | 迷宮地圖 |
| `/api/weapon` | 物品照片 | 武器資料 |
| `/api/scene` | 房間照片 | 3D 場景描述 |
| `/api/sketch` | 物品照片 | 用簡單圖形畫成的物品插畫 |

### ③ `shared/`：手機和後端共用的規則

同一套規則只寫一次，手機和後端都拿來用，兩邊的結果才會一致。

| 檔案 | 做什麼 |
|---|---|
| `colorRules.js` | **顏色對應元素**，例如黃色是「金」、綠色是「木」、藍色是「水」 |
| `element.js` | 每種元素武器的**攻擊力、距離**，以及 AI 失敗時用的**保底武器** |
| `maze.js` | 用程式**自動畫迷宮**，並檢查每個出生點都走得到出口 |
| `scene.js` | 把照片裡的**人和動物拿掉**，不放進遊戲場景 |

### 🔧 `tools/`：小工具

| 檔案 | 做什麼 |
|---|---|
| `serve.js` | 在你的電腦開一個**測試網站**，讓手機可以連進來 |
| `build-web.js` | **打包**：把 `web/` 和 `shared/` 複製到 `dist/`，準備上線 |
| `vendor.js` | 把 three.js 複製到 `web/three/`（通常不用執行） |

> ⚠️ **只改 `web/` 和 `shared/`，不要改 `dist/`！**
> `dist/` 是打包工具自動複製出來的。你改了它，下次打包時就會被蓋掉。

---

## ▶️ 怎麼在自己電腦上跑起來

### 第 0 步：準備（只要做一次）

1. 安裝 [Node.js](https://nodejs.org/)（選 LTS 版本）
2. 在 Game 資料夾開啟終端機，輸入：
   ```powershell
   npm install
   ```
3. 跟組長拿 **`.dev.vars`** 檔案（裡面是 AI 金鑰），放在 Game 資料夾裡

> 🔒 **`.dev.vars` 絕對不能上傳到 GitHub！** 專案已經設定好自動擋住它，但也請不要把它傳給組員以外的人。

### 第 1 步：開兩個終端機

**終端機 A**：啟動後端（負責問 AI）
```powershell
npm run dev
```

**終端機 B**：啟動網頁
```powershell
npm run web
```

### 第 2 步：打開網頁

- **電腦**：瀏覽器打開 `http://localhost:5173`
- **手機**：手機和電腦連**同一個 Wi-Fi**，打開終端機 B 印出來的「手機：」那個網址（例如 `http://192.168.1.23:5173`）

要停止的話，在終端機按 `Ctrl + C`。

### 沒網路、或 AI 壞掉時怎麼測？

```powershell
npm run dev -- --var MOCK_AI:on            # 用假 AI，不需要網路
npm run dev -- --var FORCE_FALLBACK:error  # 假裝 AI 壞掉，測保底
```

---

## 🚀 上線（部署）

```powershell
npm run deploy:api   # 上傳後端
npm run deploy:web   # 打包網頁並上傳
```

正式網址：https://glitch-street.jw0211910.workers.dev

---

## 📖 名詞小字典

| 名詞 | 白話解釋 |
|---|---|
| 前端 | 使用者看得到的畫面（`web/`） |
| 後端 | 在雲端執行、使用者看不到的程式（`worker/`） |
| API | 前端和後端之間的「窗口」，前端把東西送進去，後端把結果回傳 |
| JSON | 程式之間傳遞資料的格式，長得像 `{ "name": "火焰劍" }` |
| 保底（fallback） | AI 失敗時改用固定規則產生結果，保證遊戲能玩 |
| 快取（cache） | 把答過的答案存起來，下次直接拿來用 |
| 金鑰（API key） | 使用 AI 的密碼，絕對不能公開 |
| 部署 | 把程式放到網路上，讓大家都能使用 |
| `npm run ...` | 執行 `package.json` 裡事先寫好的指令 |

更詳細的需求請看 [resources/requirements.md](resources/requirements.md)，手機測試步驟請看 [resources/B-手機測試清單.md](resources/B-手機測試清單.md)。


---

# 🎮 遊戲主體（組員的部分）

> 以下是組員寫的遊戲本體說明（根目錄的 `index.html`、`engine/`、`characters/`、`net/` 等）。
> 上面 B 組員負責的是「手機拍照 + AI」，放在 `web/`、`worker/`、`shared/`。

## Glitch Arena v3 — Neon Diorama

風格：**Highly Detailed Stylized 3D Isometric Diorama + 亞洲霓虹街景 + MOBA 斜俯視鏡頭**
技術：Three.js r180（CDN import map）、原生 JS / HTML / CSS，不需要 npm 或任何建置步驟。

## 執行方式
> ⚠️ Windows 上 `python -m http.server` 可能把 `.js` 以 `text/plain` 回傳，導致 ES module 載入失敗。請改用以下任一方式。

### 方法 1：VS Code Live Server
對 `index.html` 右鍵 → `Open with Live Server`（遊戲主入口：大廳 → 拍照 → 選角 → 道具 → 對戰 → 結算）。
- 多人測試：不同瀏覽器或手機直接開同一個網址；同一個瀏覽器開第二位玩家，網址加 `?profile=2`。
- Live Server 存檔會自動重新整理頁面（會離開房間），多人測試時先不要改檔案。

### 方法 2：內附伺服器（正確 MIME、無快取）
```powershell
python serve.py 8000
```
然後開啟 `http://localhost:8000`。

## 操作（目前版本）
| 動作 | 電腦 | 手機 |
|---|---|---|
| 移動 / 奔跑 / 跳 | WASD、Shift、Space | 左下搖桿、跳躍鈕 |
| 出拳（普攻） | J | 普攻鈕 |
| 撿起 / 丟出 / 使用道具 | G / K / E | 畫面上的按鈕 |
| 上下車（汽車、機車；機車可坐後座） | F | 「上車」鈕 |
| 進店轉輪盤 | R | 「進入…店」鈕 |

電腦版是全螢幕，沒有搖桿和按鈕，進對戰時會有按鍵教學。想看整體架構（誰是伺服器、資料夾分工、對戰流程）請讀 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 架構
| 檔案 | 說明 |
|---|---|
| `maze-engine.js` | 遊戲引擎：正交 MOBA 鏡頭、玩家、碰撞、攻擊、商店、遮擋淡出、點光源池、畫質模式 |
| `engine/world-generator.js` | SceneSpec 正規化（容錯/別名/中文）、街區佈局、碰撞格、連通性檢查 → WorldSpec v3 |
| `engine/building-factory.js` | 參數化建築工廠（11 種 preset：麵店、茶飲、炸雞、藥局、旅館、便利商店、KTV…） |
| `engine/asset-factory.js` | 細節道具（攤位、餐車、燈籠串、販賣機、機車、廂型車、電線桿、噴泉、涼亭…） |
| `engine/ground-factory.js` | 地面：磁磚、柏油、路緣、水溝、斑馬線、標線、人孔蓋、水漬、花圃 |
| `engine/materials.js` | 程序化貼圖、調色盤材質、窗戶/海報圖集、霓虹招牌 |
| `engine/batcher.js` | 靜態合併（依區塊＋材質），陰影代理盒 |
| `engine/theme-manager.js` / `post-fx.js` | 夜間光照、ACES、Bloom |
| `engine/model-library.js` | 選用 GLB 載入；失敗時保留程序化模型 |
| `data/templates/*.json` | `night_market`、`city`、`park` 三個 SceneSpec 模板 |

## SceneSpec 範例
```json
{
  "sceneType": "night_market",
  "buildings": [{ "type": "noodle", "quantity": 2 }],
  "objects": [
    { "type": "stall", "quantity": 4 },
    { "type": "van", "quantity": 1, "params": { "model": "assets/models/van.glb" } }
  ]
}
```
未知的場景類型、物件或空資料都會自動退回預設模板，問題記錄在 `world.meta.issues`。

## 目前限制
- 地圖：每場把「夜市、城市、公園」三張模板接成一張 120×40 的長地圖（`data/templates/*.json`），不是用拍的場景照片生成。
- 角色用 KayKit 模型、汽車用 Kenney Car Kit（皆為 CC0，授權檔在 `assets/models/`）。
- 房主的瀏覽器分頁就是伺服器：房主離開，整場結束；玩家位置由各自送出，沒有防外掛。
- 三區融合地圖建置約 1–2 秒；高畫質約 430 draw calls。

## 多人對戰流程
- 大廳（`index.html`）：建立房間（6 位數房號）、加入房間（留空＝加入最新的房間）。
- 流程：大廳 → 選角色 → 房主拍初始道具（最多 5 個，3 分鐘）→ 準備開始倒數 → 對戰 → 結算（再玩一次／返回主畫面）。
- 伺服器邏輯在 `net/LocalServer.js`（跑在房主分頁），訊息合約與規則見 `docs/GAME_PLAN.md`。

## 六大角色與選角畫面
- 開場會出現「選擇角色」畫面；遊戲中按 **C**、右上角色標籤或「選擇角色」按鈕可隨時更換（保留目前位置，HP 回滿），選擇會記在 localStorage（`ga-hero`）
- 選角畫面：6 張角色卡（縮圖即時算繪）、可拖曳旋轉的 3D 預覽、普攻 / 技能示範、武器 / 普攻 / 技能 / 優缺點、五項能力條 + 五角雷達圖（其他角色以淡線疊圖比較）；← → 或 1–6 切換、Enter 確認、Esc 關閉
- 操作：WASD / 方向鍵 移動、Shift 奔跑、Space 跳躍、**J 普攻**、**E 專屬技能**（按鈕上有冷卻遮罩）、1–3 五行攻擊、滾輪縮放
- 角色資料：`characters/config/characterConfig.js` 的 `ROSTER`（依《六大角色設定總覽 V1.0》）；五項能力 0–100 由 `deriveGameplay()` 換算成實際數值：
  - 移速 = 2.4 + 速度 × 0.026 m/s（奔跑 × 1.65）
  - 普攻傷害 = 攻擊 × 0.3；承受傷害 = 1 − 防禦 / 200
  - 攻擊距離 = 1.6 + 射程 × 0.045 m；控制強度 = 控制 / 100（影響護盾時間、回復量、減速時間）
- 專屬技能（`maze-engine.js` 的 `skill()`）：靈光斬（直線範圍）、冰壁守護（護盾減傷 50%）、落雷箭（落點延遲雷擊）、爆炎重擊（近身爆炸）、生命綻放（回復 + 範圍減速）、虛空封印（移除最近敵人 `items` 中的一個道具；道具系統尚未實作，目前只顯示提示）
- 模型：`characters/heroes/ChibiHero.js` 依各角色的 `look`（兜帽、髮型、面具、披風、配色…）程式化生成；武器在 `characters/weapons/`（靈刃長杖、寒晶巨盾、雷鳴長弓、熾焰拳套、森息法杖、虛印魔書），由 `weapon.type` 指定
- 新增角色：在 `ROSTER` 加一筆（id、stats、weapon、skill、look），必要時在 `characters/weapons/index.js` 註冊新武器、在 `GRIPS` 加持握動作、在 `skill()` 加技能效果

## 角色系統架構
- 操作：WASD / 方向鍵 移動、Shift 奔跑、Space 跳躍、1–3 攻擊、滑鼠滾輪縮放；手機用搖桿 + 「跳」按鈕
- Three.js 已改為本地版本 `vendor/three`（0.180.0），不再依賴 CDN；請用 `python serve.py 8000` 啟動
- `characters/config/characterConfig.js`：角色數值（速度、跳躍、碰撞半徑、攻擊、動畫名稱、GLB 路徑）
- `characters/core/`：`BaseCharacter`、`CharacterController`、`CharacterAnimator`（狀態機 + 交叉淡入）、`CharacterCollider`（沿用地圖碰撞 + 地形高度 + 擴充 Collider）
- `characters/heroes/ChibiHero.js`：程式化 Q 版角色模型與動作；`characters/weapons/`：可替換武器
- `systems/InputManager.js`、`systems/CameraController.js`：輸入與跟隨攝影機
- 換成 GLB：在設定檔填入 `model.glb`（需含 Idle/Walk/Run/Jump… 動畫與 `hand_R` 骨骼）；載入失敗會自動保留程式化模型
