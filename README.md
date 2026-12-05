# Glitch Arena v3 — Neon Diorama

風格：**Highly Detailed Stylized 3D Isometric Diorama + 亞洲霓虹街景 + MOBA 斜俯視鏡頭**
技術：Three.js r180（CDN import map）、原生 JS / HTML / CSS，不需要 npm 或任何建置步驟。

## 執行方式
> ⚠️ Windows 上 `python -m http.server` 可能把 `.js` 以 `text/plain` 回傳，導致 ES module 載入失敗。請改用以下任一方式。

### 方法 1：VS Code Live Server
對 `index.html` 右鍵 → `Open with Live Server`。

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

## 可操控角色（Wind Hero）
- 操作：WASD / 方向鍵 移動、Shift 奔跑、Space 跳躍、1–3 攻擊、滑鼠滾輪縮放；手機用搖桿 + 「跳」按鈕
- Three.js 已改為本地版本 `vendor/three`（0.180.0），不再依賴 CDN；請用 `python serve.py 8000` 啟動
- `characters/config/characterConfig.js`：角色數值（速度、跳躍、碰撞半徑、攻擊、動畫名稱、GLB 路徑）
- `characters/core/`：`BaseCharacter`、`CharacterController`、`CharacterAnimator`（狀態機 + 交叉淡入）、`CharacterCollider`（沿用地圖碰撞 + 地形高度 + 擴充 Collider）
- `characters/heroes/WindHero.js`：程式化 Q 版角色模型與動作；`characters/weapons/WindGlaive.js`：可替換武器
- `systems/InputManager.js`、`systems/CameraController.js`：輸入與跟隨攝影機
- 換成 GLB：在設定檔填入 `model.glb`（需含 Idle/Walk/Run/Jump… 動畫與 `hand_R` 骨骼）；載入失敗會自動保留程式化模型
