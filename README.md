# Glitch Arena v3 — Neon Diorama

風格：**Highly Detailed Stylized 3D Isometric Diorama + 亞洲霓虹街景 + MOBA 斜俯視鏡頭**
技術：Three.js r180（CDN import map）、原生 JS / HTML / CSS，不需要 npm 或任何建置步驟。

## 執行方式
> ⚠️ Windows 上 `python -m http.server` 可能把 `.js` 以 `text/plain` 回傳，導致 ES module 載入失敗。請改用以下任一方式。

### 方法 1：VS Code Live Server
對 `index.html` 右鍵 → `Open with Live Server`（遊戲主入口：大廳 → 拍照 → 選角 → 道具 → 對戰 → 結算）。
- 多人測試：不同瀏覽器或手機直接開同一個網址；同一個瀏覽器開第二位玩家，網址加 `?profile=2`。
- Live Server 存檔會自動重新整理頁面（會離開房間），多人測試時先不要改檔案。
- `demo.html`：單機練習與 Bot 測試用。

### 方法 2：內附伺服器（正確 MIME、無快取）
```powershell
python serve.py 8000
```
然後開啟 `http://localhost:8000`。

## 操作
- 移動：WASD / 方向鍵，或手機左下搖桿
- 攻擊：1–3 鍵或技能按鈕（五行扇形攻擊）
- 走進「改造站」商店 → 觸發商店事件並傳送回出生點
- 右上「畫質」按鈕切換 高 / 低（手機自動選低畫質，偵測到卡頓也會自動降級）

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
- 照片 AI 辨識 `recognizeScene()` 仍為 stub，固定使用預設模板
- 未附 GLB 模型；`params.model` 指定的檔案不存在時使用程序化模型
- 三區融合地圖建置約 1–2 秒；高畫質約 430 draw calls

## 多人對戰流程（本機測試版）
- 開啟後先出現主選單：建立房間、加入房間（同一台電腦另開分頁輸入房號）、單人測試（自動 2 個 Bot）、自由練習。
- 流程：大廳 → 上傳場景照片 → 選角色 → 拍初始道具（≤3）→ 倒數 → 5 分鐘對戰 → 結算。操作：J 普攻、E 技能、Q/R/F 道具。
- 目前連的是假伺服器 `net/LocalServer.js`；規劃、訊息合約與暫定規則見 `docs/GAME_PLAN.md`。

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
