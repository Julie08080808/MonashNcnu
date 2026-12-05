// index.html 的遊戲畫面：B 的大廳（資料庫 rooms / players）開始遊戲後，在這裡跑完整的多人流程
//   上傳場景照片 → 選角 → 拍道具 → 倒數 → 對戰 → 結算（和 demo.html 同一套 GameSession / LocalServer）
// 房主（資料庫的 host）的分頁負責跑 LocalServer，其他人用房間 id 自動連進來；訊息走 Supabase Realtime（net/RoomBus.js）。
// 對戰結束時呼叫 onMatchOver(summary)，由 game-app.js 的房主呼叫 finish_game，大家一起進入結算畫面。
import { GAME_SERVER_URL } from "./config.js";
import { supabase } from "./supabase-client.js";
import { WebSocketClient } from "../net/NetClient.js";

/** 用哪個遊戲伺服器：雲端（預設）或房主分頁的 LocalServer（?server=local 或沒設定 GAME_SERVER_URL） */
function serverUrl() {
    const q = new URLSearchParams(location.search);
    if (q.get("server") === "local") return null;
    const custom = q.get("gameServer");
    if (custom && /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(custom)) return custom;
    return GAME_SERVER_URL && !GAME_SERVER_URL.includes("REPLACE_ME") ? GAME_SERVER_URL : null;
}

const DEFAULT_MAP = Object.freeze({ template: "night_market", seed: 20261205 });
const MAP_URL = new URL("../data/templates/night_market.json", import.meta.url);
const HELP = "WASD / 方向鍵移動 · Shift 奔跑 · Space 跳躍 · J 普攻 · E 技能 · 1–3 元素 · Q/R/F（G/V）道具";
const ELEMENTS = ["fire", "water", "wood"];
const AUTO_START_WAIT_MS = 12000; // 房主最多等其他人連進來這麼久就自動開始（至少要 2 人）

let activeMatch = null;
let lastSummary = null;

function bindControls(arena, engine, signal, { canAct, useItem }) {
    const bind = (target, type, listener) => target.addEventListener(type, listener, { signal });
    const click = (selector, action) => {
        const button = arena.querySelector(selector);
        bind(button, "click", () => {
            button.blur();
            if (canAct() || /zoom|quality/.test(selector)) action();
        });
    };

    click("#atk", () => engine.attack());
    click("#skill", () => engine.skill());
    click("#jump", () => engine.jump());
    click("#zoom-in", () => engine.cameraCtl.zoomBy(0.85));
    click("#zoom-out", () => engine.cameraCtl.zoomBy(1.18));
    click("#quality", () => engine.setQuality(engine.quality === "high" ? "low" : "high"));
    for (const element of ELEMENTS) {
        click(`[data-element="${element}"]`, () => engine.attack({ element }));
    }

    bind(window, "keydown", event => {
        if (event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
            || event.target?.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName)) return;

        if (!canAct()) return;
        const key = event.key.toLowerCase();
        const slot = { q: 0, r: 1, f: 2, g: 3, v: 4 }[key];
        if (slot !== undefined) return useItem(slot);
        if (key === "j") engine.attack();
        if (key === "e") engine.skill();
        if (["1", "2", "3"].includes(key)) engine.attack({ element: ELEMENTS[Number(key) - 1] });
    });

    const joystick = arena.querySelector("#joystick");
    const knob = arena.querySelector("#knob");
    let pointer = null;
    const move = event => {
        const bounds = joystick.getBoundingClientRect();
        const x = event.clientX - bounds.left - bounds.width / 2;
        const y = event.clientY - bounds.top - bounds.height / 2;
        const radius = bounds.width * 0.3;
        const scale = Math.min(1, radius / Math.max(1, Math.hypot(x, y)));
        engine.setMovement(x * scale / radius, y * scale / radius);
        knob.style.transform = `translate(calc(-50% + ${x * scale}px), calc(-50% + ${y * scale}px))`;
    };
    const release = () => {
        const captured = pointer;
        pointer = null;
        if (captured !== null && joystick.hasPointerCapture(captured)) joystick.releasePointerCapture(captured);
        knob.style.removeProperty("transform");
        engine.setMovement(0, 0);
    };
    bind(joystick, "pointerdown", event => {
        if (pointer !== null) return;
        event.preventDefault();
        pointer = event.pointerId;
        joystick.setPointerCapture(pointer);
        move(event);
    });
    bind(joystick, "pointermove", event => {
        if (event.pointerId === pointer) move(event);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        bind(joystick, type, event => {
            if (event.pointerId === pointer) release();
        });
    }
    bind(window, "blur", release);
    signal.addEventListener("abort", release, { once: true });
}

export function initializeGame(options) {
    const key = `${options.roomId}:${Date.parse(options.startedAt)}`;
    if (activeMatch?.key === key) return activeMatch.ready;
    destroyGame();

    const match = { key, controller: new AbortController(), engine: null, controls: null, session: null, ui: null, timers: [] };
    activeMatch = match;
    match.ready = loadGame(match, options).catch(error => {
        if (activeMatch !== match) return;
        destroyGame();
        throw error;
    });
    return match.ready;
}

/** 把伺服器的 ranking 轉成結算畫面（game-app.js renderResult）用的格式 */
function toSummary(ranking = [], myId = null) {
    return ranking.map(p => ({
        rank: p.rank, id: p.id, isMe: p.id === myId, name: p.name, heroId: p.heroId, alive: p.alive, hp: p.hp,
        kills: p.kills, deaths: p.deaths ?? 0, damage: p.damageDealt, downAt: p.survivedMs
    }));
}

async function loadGame(match, { container, roomId, roomCode, userId, nickname, isHost, mapData, heroId, playerIds = [], onMatchOver, onTimer }) {
    const arena = container.closest(".arena");
    const notice = arena.querySelector("#notice");
    const status = arena.querySelector("#gameplay-status");
    const controls = match.controls = arena.querySelector("#arena-controls");
    const { signal } = match.controller;
    controls.inert = true;
    notice.hidden = false;
    notice.textContent = "正在載入遊戲…";

    const map = mapData?.template ? mapData : DEFAULT_MAP;
    const [{ MazeEngine, generateWorld }, { loadRules }, { GameSession }, { RoomUI }, response] = await Promise.all([
        import("../maze-engine.js"),
        import("../game/rules.js"),
        import("../game/GameSession.js"),
        import("../ui/RoomUI.js"),
        fetch(MAP_URL, { signal })
    ]);
    if (!response.ok) throw new Error(`無法讀取地圖（HTTP ${response.status}）。`);
    const [sceneSpec, { rules, items }] = await Promise.all([response.json(), loadRules()]);
    if (signal.aborted) return;

    let session = null;
    const showHero = cfg => {
        if (!cfg) return;
        arena.querySelector("#heroName").textContent = `${cfg.name} ${cfg.englishName}`;
        arena.querySelector("#atkName").textContent = cfg.normalAttack.name;
        arena.querySelector("#skillName").textContent = cfg.skill.name;
        arena.style.setProperty("--hero-color", cfg.color);
    };
    const engine = match.engine = new MazeEngine(container, {
        theme: { name: "stylized-neon" },
        hero: heroId,
        onEvent(event) {
            session?.onEngineEvent(event);
            if (event.type === "quality") arena.querySelector("#qualityLabel").textContent = event.label;
            if (event.type === "hero") showHero(event.config);
            if (session?.phase !== "match") return;
            if (event.type === "attack" && event.hits?.length) status.textContent = `${event.name || "攻擊"}！命中 ${event.hits.length}`;
            if (event.type === "skill") {
                status.textContent = event.ready === false
                    ? `${event.name} 冷卻中（${(event.remaining / 1000).toFixed(1)} 秒）`
                    : `${event.name}！${event.note ? " · " + event.note : ""}`;
            }
        }
    });
    // 背景先放一張地圖，等大家上傳場景照片後換成融合後的地圖
    engine.loadMap(generateWorld([sceneSpec], map.seed));
    engine.inputs.setEnabled(false);

    const ui = match.ui = new RoomUI({ stage: container, onZone: z => { arena.querySelector("#zone").textContent = z; }, embedded: { code: roomCode } });
    // 對戰中（且還活著）才打開下方的操作按鈕；計時同步到上方的「剩餘時間」
    match.timers.push(setInterval(() => { controls.inert = !(session?.phase === "match" && session.alive); }, 250));
    const setTimer = ui.hud.setTimer.bind(ui.hud);
    ui.hud.setTimer = ms => { setTimer(ms); onTimer?.(ms); };

    const cloud = serverUrl();
    const netFactory = cloud
        ? () => new WebSocketClient(`${cloud}/room/${roomId}`, { getToken: async () => (await supabase.auth.getSession()).data.session?.access_token })
        : null;
    session = match.session = new GameSession({
        engine, ui, rules, items, netFactory,
        preferredHero: heroId,
        onStatus: event => { if (event.type === "hero") showHero(event.config); },
        onMatchEnd: result => {
            lastSummary = toSummary(result.ranking, session.me);
            controls.inert = true;
            onMatchOver?.(lastSummary);
        },
        onLeave: () => { ui.toast("等待房主結束這一局…"); }
    });

    // 手機：點 HUD 的道具格就能使用
    container.addEventListener("click", event => {
        const slot = event.target.closest?.(".hud-items .slot");
        if (slot) session.useItem([...slot.parentElement.children].indexOf(slot));
    }, { signal });

    notice.textContent = cloud ? "連線到遊戲伺服器…" : isHost ? "建立遊戲伺服器中…" : "連線到房主…";
    const roomKey = `room-${roomId}`;
    if (isHost) {
        await session.host(nickname, { code: roomKey });
        if (signal.aborted) return;
        // 等資料庫名單裡的玩家都連進來再開始；等太久就用已連上的人開始
        const expected = new Set(playerIds).size || 2;
        const deadline = Date.now() + AUTO_START_WAIT_MS;
        const tryStart = () => {
            if (signal.aborted || (session.phase && session.phase !== "lobby")) return;
            const joined = session.room?.players.length ?? 0;
            if (joined >= expected || (Date.now() > deadline && joined >= 2)) session.send("start");
            else match.timers.push(setTimeout(tryStart, 500));
        };
        tryStart();
    } else {
        await session.join(roomKey, nickname, { retryMs: 30000 });
    }
    if (signal.aborted) return;

    bindControls(arena, engine, signal, {
        canAct: () => session.phase === "match" && session.alive,
        useItem: i => session.useItem(i)
    });
    status.textContent = HELP;
    notice.hidden = true;
}

/** Summary of the most recent match (kept after the game is destroyed, for the result screen). */
export function getLastSummary() { return lastSummary; }

export function destroyGame() {
    if (!activeMatch) return;
    const match = activeMatch;
    activeMatch = null;
    match.controller.abort();
    for (const t of match.timers) { clearInterval(t); clearTimeout(t); }
    match.session?.dispose();
    match.ui?.dispose();
    if (match.controls) match.controls.inert = true;
    match.engine?.destroy();
}
