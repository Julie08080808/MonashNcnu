// 前後端訊息合約（A ↔ C）。LocalServer（假伺服器）與正式後端都要遵守這份格式。
// 每則訊息：{ t: 類型, d: 內容 }。座標單位公尺，時間毫秒。
//
// ── 客戶端 → 伺服器 ───────────────────────────────────────────────
//  join        { name, token? }                      加入房間（伺服器回 welcome）。雲端伺服器要 token（Supabase access token），名字改從 players 表讀
//                                                    已經在房間裡的人再送 join（重連）→ 伺服器補送 room、scene、matchStart
//  leave       {}
//  ping        {}                                    每 2 秒心跳；大廳 75 秒、其他階段 disconnectGraceSeconds 沒收到 → 視為離開
//  addBot      {} / removeBot {}                     （房主，大廳階段；只有假伺服器支援）
//  start       {}                                    房主開始（大廳 → 拍場景照）
//  scenePhoto  { spec, colors }                      B 辨識後的 SceneSpec
//  pickHero    { heroId }
//  itemPhoto   { element, objectLabel?, weaponName?, colors? }   B 的 AI 判斷的 8 元素（metal/wood/water/fire/earth/thunder/light/dark）
//              道具階段和對戰中（match）都能送；對戰中有 rules.matchPhoto.cooldownSeconds 冷卻，成功時回 itemUsed { gained }
//  fieldItems  { ids: [itemId], count }   房主設定場地道具（lobby～itemPhoto 階段）；room.field 會帶回目前設定
//                                                    伺服器依 data/items.json 找同元素道具；認不出 → fallback 通用道具
//                                                    每人 ≤ maxItems（光明寶盒是被動道具：不佔格、道具欄 +1）
//  removeItem  { index }
//  ready       { ready: true|false }
//  backToLobby {}                                    房主，結算後再來一局
//  input       { p:[x,y,z], yaw, g, s }              約 10 次/秒（rules.netTickHz）；倒下期間不用送
//  attack      { kind:'attack'|'element'|'skill', element?, dir:[x,y,z] }   只用來讓別人播動畫
//  hits        { hits:[{ id, raw, element }] }       客戶端判定命中、伺服器檢查後扣血
//  effect      { kind:'shield'|'heal'|'slow'|'seal', value?, ms?, targets?, target? }
//  useItem     { index }
//
// ── 伺服器 → 客戶端 ───────────────────────────────────────────────
//  welcome     { id, roomId, host:boolean }
//  reject      { reason }
//  room        { roomId, phase, hostId, deadline, players:[{ id, name, bot, heroId, ready, sceneDone, items, passives, maxItems }] }
//  scene       { specs, seed }                       所有人用同一 seed 產生同一張地圖
//  matchStart  { startAt, durationMs, invulnerableMs, respawn:{ delayMs, invulnerableMs }|null, players:[{ id, name, heroId, slot, hp, items }], capsules:[{ id, spot, hp, maxHp }] }
//  state       { remainingMs, players:[{ id, p, yaw, g, hp }], capsules:[{ id, hp }] }
//  fx          { id, kind, element?, dir }           其他人的攻擊動畫
//  hit         { from, to, damage, hp, kind? }           damage < 0 = 回血；kind:'lightning' = 雷鳴結晶
//  status      { kind:'slow'|'speedBoost', value, ms }   只送給受影響的玩家
//  eliminated  { id, by, at, reason, respawnInMs?, kills?, deaths? }
//                                                    reason 'hp' + respawnInMs：倒下，幾秒後復活（kills = 擊倒者目前擊倒數、deaths = 倒下者目前倒下數）
//                                                    reason 'left' / 'disconnected'：離開這場，不會復活
//  respawn     { id, slot, hp, invulnerableMs }       復活：在 slot 角落出現（座標用 spawnSlots 算），有無敵時間
//  pickup      { id, by, item, icon, items, maxItems }  有人撿走場地道具（by 的道具欄更新）
//  pickupSpawn { id, itemId, pos, color }             場地道具重生在新位置；matchStart.pickups 是開場時的全部場地道具
//  sealed      { from, target, item, items? }         虛空之手 / 夜咒者技能：刪除 target 的一個未使用道具（item null = 沒東西可刪）
//  itemUsed    { id, index, item, items, note? }      index -1 = 沒有用掉道具（例如膠囊掉落、範圍內沒有敵人）
//  matchEnd    { reason:'timeUp'|'lastStanding'|'allOut', ranking:[{ id, name, heroId, rank, alive, hp, kills, deaths, damageDealt, survivedMs }] }
//              可以復活，所以比賽打滿 matchSeconds；只有其他人都離開才提早結束。排名：擊倒多 → 倒下少 → 傷害多（rules.ranking）
//
// 出生點：伺服器只給 slot 編號（0–5），座標由客戶端用 game/rules.js 的 spawnSlots(world) 算（同 seed → 同結果）。
// 膠囊：spot = world.enemySpots 的索引。

export const PHASES = ['lobby', 'scenePhoto', 'heroSelect', 'itemPhoto', 'countdown', 'match', 'result'];
export const PHASE_LABELS = { lobby: '大廳', scenePhoto: '上傳場景照片', heroSelect: '選擇角色', itemPhoto: '拍攝初始道具', countdown: '準備開始', match: '對戰中', result: '結算' };
