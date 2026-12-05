# ai/ — 組員 B 的拍照辨識（前端部分）

從分支 `b-camera-ai-v2`（commit 5467c5c）複製過來，檔案內容不修改，之後 B 更新時直接覆蓋即可：

| 這裡 | B 的分支 |
| --- | --- |
| `ai/lib/image.js` | `web/lib/image.js` 照片縮小壓縮、算主色 |
| `ai/lib/api.js` | `web/lib/api.js` 呼叫 Worker（`/api/scene`、`/api/weapon`），含逾時與斷網保底 |
| `ai/lib/cooldown.js` | `web/lib/cooldown.js` 拍道具冷卻 8 秒 |
| `ai/shared/element.js` | `shared/element.js` 顏色 → 8 元素 |
| `ai/shared/colorRules.js` | `shared/colorRules.js` 8 元素 RGB 範圍表 |

`ai/config.js` 是我們自己的：設定 Worker 網址。

遊戲只透過 `game/recognition.js` 使用這些檔案（`analyzeScenePhoto`、`analyzeItemPhoto`）。
