// 前後端訊息合約（A ↔ C）。LocalServer（假伺服器）與正式後端都要遵守這份格式。
// 每則訊息：{ t: 類型, d: 內容 }。座標單位公尺，時間毫秒。
//
// ── 客戶端 → 伺服器 ───────────────────────────────────────────────
//  join        { name }                              加入房間（伺服器回 welcome）
//  leave       {}
//  ping        {}                                    每 2 秒心跳；大廳 75 秒、其他階段 disconnectGraceSeconds 沒收到 → 視為離開
//  addBot      {} / removeBot {}                     （房主，大廳階段；只有假伺服器支援）
//  start       {}                                    房主開始（大廳 → 拍場景照）
//  scenePhoto  { spec, colors }                      B 辨識後的 SceneSpec
//  pickHero    { heroId }
//  itemPhoto   { photo:{label,color,element} }       拍照 AI 辨識的物品；對戰時變成隨機掉落的道具（舊格式 { colors, features } 仍可用）
//  removeItem  { index }
//  ready       { ready: true|false }
//  backToLobby {}                                    房主，結算後再來一局
//  input       { p:[x,y,z], yaw, g, s }              約 15 次/秒
//  attack      { kind:'attack'|'element'|'skill', element?, dir:[x,y,z] }   只用來讓別人播動畫
//  hits        { hits:[{ id, raw, element }] }       客戶端判定命中、伺服器檢查後扣血
//  effect      { kind:'shield'|'heal'|'slow'|'seal', value?, ms?, targets?, target? }
//  useItem     { index }
//  pickup      { id }                                撿起地上的場景道具（伺服器檢查距離、是否已被撿走）
//  throw       { dir:[x,y,z] }                       把手上的道具丟出去（伺服器算飛行和命中，打到人／建築造成傷害，落地消失）
//  drop        {}                                    放下手上的道具
//  propSwing   { b:[建築id…] }                       用道具揮擊一次（伺服器扣耐久；b＝客戶端認為打到的建築，伺服器檢查距離後自己算傷害）
//
// ── 伺服器 → 客戶端 ───────────────────────────────────────────────
//  welcome     { id, roomId, host:boolean }
//  reject      { reason }
//  room        { roomId, phase, hostId, deadline, players:[{ id, name, bot, heroId, ready, sceneDone, items }] }
//  scene       { specs, seed }                       所有人用同一 seed 產生同一張地圖
//  matchStart  { startAt, durationMs, players:[{ id, name, heroId, slot, hp }], capsules:[{ id, spot, hp, maxHp }] }
//  state       { remainingMs, players:[{ id, p, yaw, g, hp }], capsules:[{ id, hp }] }
//  fx          { id, kind, element?, dir }           其他人的攻擊動畫
//  hit         { from, to, damage, hp }
//  status      { kind:'slow'|'speedBoost', value, ms }   只送給受影響的玩家
//  eliminated  { id, by, at }
//  sealed      { from, target, item }
//  itemUsed    { id, index, item }
//  propArt     { art:{ 道具id: [向量圖形…] } }          拍照道具的圖案（開始時送一次）
//  building    { id, hp, max, by }                   建築被打到後的血量（hp=0 → 倒塌，所有人都要讓它倒、地方變可走）
//  props       { props:[{ id, kind, pos, held, dur, fly, label?, color? }] }   場景道具全部狀態（held＝拿著它的玩家 id 或 null，dur＝剩幾次）
//  matchEnd    { reason:'lastStanding'|'timeUp'|'allOut', ranking:[{ id, name, heroId, rank, alive, hp, kills, damageDealt, survivedMs }] }
//
// 出生點：伺服器只給 slot 編號（0–5），座標由客戶端用 game/rules.js 的 spawnSlots(world) 算（同 seed → 同結果）。
// 膠囊：spot = world.enemySpots 的索引。

export const PHASES = ['lobby', 'scenePhoto', 'heroSelect', 'itemPhoto', 'countdown', 'match', 'result'];
export const PHASE_LABELS = { lobby: '大廳', scenePhoto: '上傳場景照片', heroSelect: '選擇角色', itemPhoto: '拍攝初始道具', countdown: '準備開始', match: '對戰中', result: '結算' };
