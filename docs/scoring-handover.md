# 正式戰績交接

## 開發與部署

- 開發分支為 `scoring-refactor`，正式入口為 `index.html`。使用原有靜態伺服器。單機 `demo.html` 保留記憶體計分。
- 審核 [scoring_rpc.sql](../sql/scoring_rpc.sql) 後，由維護者在對應 Supabase 專案的 SQL Editor 執行。Migration 依賴已上線的 `rooms`、`players`、`match_logs` 和原有 RPC。未對遠端執行。請用新房間驗證，避免不同前端版本在同一局混用。
- Migration 新增 `players.damage_dealt`、`max_hp`、`eliminated_at`，以及兩個流程欄位 `combat_client_id` 和 `combat_started_at`。前者保存經 Auth 綁定的對戰 ID，後者同時標記正式參賽名單、一次性初始化與實際對戰期限。現有六名英雄共用 `data/rules.json` 的 100 HP。合法攻擊及回血值都是整數。
- `combat_events` 保存會改變正式戰績的事件和原始入帳快照。新增 publication 前會檢查既有設定，只處理 `combat_events`。原有 `rooms` 和 `match_logs` 結構及歷史 SQL 檔維持不變。

## RPC 介面

| RPC | 回傳 | 呼叫權限與目的 |
| --- | --- | --- |
| `bind_combat_player(p_room_id uuid)` | `text` | 已登入房間成員為自己的 `players` 紀錄取得固定對戰 ID |
| `resolve_combat_player(p_room_id uuid, p_client_id text)` | `jsonb` | 房主讀取經綁定的 `players.id`、暱稱及房主標記 |
| `initialize_combat(p_room_id uuid, p_player_ids uuid[])` | `jsonb` | 房主鎖定正式參賽名單與實際開始時間。重試回原狀態 |
| `record_combat_hit(p_room_id uuid, p_event_id uuid, p_attacker_id uuid, p_victim_id uuid, p_damage integer, p_target_type text, p_target_entity_id text)` | `jsonb` | 房主保存 `player`、`capsule`、`heal` 或 `departure`。重試回原入帳快照 |
| `finalize_match(p_room_id uuid, p_reason text)` | `jsonb` | 成員可於期限屆滿後送 `TIME_UP`。房主可送符合存活人數的 `LAST_STANDING`、`ALL_OUT`，或沿用開發用 `HOST_TEST` |
| `finish_game(p_room_id uuid)` | `boolean` | 原接口轉呼叫正式結算，仍保留房主提前結束與歷史已結束房間的相容性 |

`record_combat_hit` 的玩家 ID 使用 `players.id`。膠囊的 `p_victim_id` 為 NULL，`p_target_entity_id` 使用既有 `capN`，傳入房主已扣除溢出量的實際傷害。回血的攻擊者與目標欄位都指同一位回血玩家，`p_damage` 在此代表請求回血量，回傳 `healed` 且傷害及擊殺不變。離場事件傳入同一位玩家與 0，保存既有離場淘汰，無擊殺加成。

## 資料流與權限

- `GameSession` 在送出命中時為每個目標建立 UUID。房主 `LocalServer._applyHit()` 沿用原公式，透過序列佇列提交。RPC 先鎖房間，再鎖玩家並原子化更新 HP、Damage、Kills、淘汰時間與事件。正式瀏覽器用 RPC 快照更新角色。補血、道具及膠囊獎勵與原本規則相同。
- 暫時性失敗最多嘗試三次，同一事件始終使用同一 UUID。若回覆可能遺失，會讀回完全相同的事件。仍無法確認時會顯示錯誤並暫停入帳。超過對戰期限而被資料庫拒絕的事件會顯示未入帳，已確認的戰績可正常結算。
- `game-app.js` 使用原來的 `players` 房間訂閱與版本檢查刷新正式玩家狀態。HUD 和即時榜單以正式玩家 ID 及原本 `rankPlayers()` 呈現。結算 RPC 按相同排序原子寫入結果及房間狀態，各端從 `match_logs` 讀取同一結果。存活者平手共享名次，並列第一時 `winner_id` 為 NULL。同一毫秒淘汰使用正式玩家 ID 的固定輸入順序。
- 正式 RPC 採用空 `search_path` 並驗證 `auth.uid()`、房間及房主身分。成員才可讀 `combat_events`，前端角色無法直接寫事件、計分欄位或 `match_logs`。保留玩家的 `element`、`item_name`、`x`、`z` 更新權限。
- 既有 `rooms`、`players`、`match_logs` 的跨房間 SELECT 政策維持原樣，仍有跨房間讀取風險。RoomBus 封包的對戰 ID 可被冒用，房主也可能送出不實結果。RPC 可驗證資料庫身分與資料一致性，物理命中仍由原有客戶端／房主流程裁決。正式連線需使用獨立登入，現有對戰重連流程未擴充為房主遷移。
- 舊版提前結束仍可透過相容 RPC 關房。從未初始化正式戰績的房間只保存未啟用計分的結束紀錄，歷史已結束且無紀錄的房間不補造資料。

## 驗證方式

- 本機 PostgreSQL fixture 驗證 Migration、房主與一般成員權限、跨房拒絕、玩家及膠囊計分、補血、5 HP 溢出傷害、重試、淘汰與歷史 RPC 相容性。
- JavaScript 離線測試驗證原本計分路徑、正式佇列、失敗時不假裝成功、HUD、HP 比例與淘汰時間排序、舊查詢回應保護。
- Chrome 雙視窗透過本機 Supabase 測試替身與 PostgreSQL 進入同一局，執行實際普攻，確認資料庫傷害事件、雙端 HP／Damage 更新、單筆結算及一致的結果畫面。這不等同於正式 Supabase 驗證。另以全新 Chrome 設定檔確認獨立 Demo 可載入。
- 正式環境待驗證：套用 Migration 後使用兩個獨立 Supabase 登入進入同一新房間，驗證攻擊、補血、正式 HUD 與雙方一致的結算。以非房主及其他房間成員驗證權限，並確認只有一筆 `match_logs`。
