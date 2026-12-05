import { connectMultiplayer } from "./multiplayer.js";
import { spawnSlots } from "../game/rules.js";

const DEFAULT_MAP = Object.freeze({ template: "night_market", seed: 20261205 });
const MAP_URL = new URL("../data/templates/night_market.json", import.meta.url);
const HELP = "WASD / 方向鍵移動 · Shift 奔跑 · Space 跳躍 · J 普攻 · E 技能 · 1–3 元素 · 滾輪縮放";
const ELEMENTS = ["fire", "water", "wood"];

let activeMatch = null;

const PLAYER_COLORS = ["#45d9ff", "#ff9661", "#9be753", "#d095ff", "#ffe066", "#ff75ab"];

function compareText(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function buildRoster(players) {
    const sorted = players.filter(player => typeof player.user_id === "string" && player.user_id)
        .map(player => ({ id: player.user_id, name: player.nickname || "未命名玩家" }))
        .sort((a, b) => compareText(a.id, b.id) || compareText(a.name, b.name));
    return sorted.filter((player, index) => player.id !== sorted[index - 1]?.id);
}

function getPlayerSpawns(world, isFree, count) {
    const positions = [];
    const separated = ([x, , z]) => positions.every(([px, , pz]) => Math.hypot(x - px, z - pz) >= 2);
    for (const position of world.spawnPoints) {
        const [x, , z] = position;
        if (isFree(x, z, 0.55) && separated(position)) positions.push(position);
        if (positions.length === count) return positions;
    }
    const extra = spawnSlots(world, isFree, count - positions.length, { occupied: positions, spacing: 2 });
    if (positions.length + extra.length !== count) throw new Error("地圖沒有足夠的安全出生點。");
    return positions.concat(extra);
}

function bindControls(arena, engine, signal) {
    const bind = (target, type, listener) => target.addEventListener(type, listener, { signal });
    const click = (selector, action) => {
        const button = arena.querySelector(selector);
        bind(button, "click", () => {
            button.blur();
            action();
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

        const key = event.key.toLowerCase();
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

    const match = { key, controller: new AbortController(), engine: null, controls: null };
    activeMatch = match;
    match.ready = loadGame(match, options).catch(error => {
        if (activeMatch !== match) return;
        destroyGame();
        throw error;
    });
    return match.ready;
}

async function loadGame(match, { container, roomId, userId, players, startedAt, mapData }) {
    const arena = container.closest(".arena");
    const notice = arena.querySelector("#notice");
    const status = arena.querySelector("#gameplay-status");
    const hp = arena.querySelector("#hp");
    const sync = arena.querySelector("#movement-sync");
    sync.textContent = "";
    const controls = match.controls = arena.querySelector("#arena-controls");
    const { signal } = match.controller;
    controls.inert = true;
    notice.hidden = false;
    notice.textContent = "正在載入遊戲場景…";

    // Rooms created by the original lobby use a placeholder map_data object.
    const map = mapData?.template ? mapData : DEFAULT_MAP;
    if (map.template !== DEFAULT_MAP.template || !Number.isInteger(map.seed)
        || map.seed < 1 || map.seed > 0xffffffff) throw new Error("不支援的房間地圖設定。");

    const [{ MazeEngine, generateWorld }, response] = await Promise.all([
        import("../maze-engine.js"),
        fetch(MAP_URL, { signal })
    ]);
    if (!response.ok) throw new Error(`無法讀取地圖（HTTP ${response.status}）。`);
    const sceneSpec = await response.json();
    if (signal.aborted) return;
    const world = generateWorld([sceneSpec], map.seed);
    const roster = buildRoster(players ?? []);
    if (roster.length < 2 || !roster.some(player => player.id === userId)) {
        throw new Error("無法取得完整的房間玩家名單。");
    }

    const engine = match.engine = new MazeEngine(container, {
        theme: { name: "stylized-neon" },
        demoCombat: false,
        authority: "server",
        onEvent(event) {
            if (event.type === "quality") arena.querySelector("#qualityLabel").textContent = event.label;
            if (event.type === "attack") {
                status.textContent = "攻擊演出 · 本場只同步移動";
            }
            if (event.type === "skill") {
                status.textContent = event.ready === false
                    ? `${event.name} 冷卻中（${(event.remaining / 1000).toFixed(1)} 秒）`
                    : event.name;
            }
            if (match.engine?.localPlayer) hp.textContent = `HP ${Math.ceil(match.engine.localPlayer.hp)}`;
        }
    });
    engine.loadMap(world);
    const spawns = getPlayerSpawns(world, (x, z, radius) => engine.valid(x, z, radius), roster.length);
    roster.forEach(({ id, name }, index) => {
        const local = id === userId;
        const color = PLAYER_COLORS[index % PLAYER_COLORS.length];
        engine.addPlayer({ id, name, color, position: spawns[index], local, remote: !local, hero: engine.heroId });
        if (local) arena.style.setProperty("--hero-color", color);
    });
    const hero = engine.localConfig;
    arena.querySelector("#heroName").textContent = hero ? `${hero.name} ${hero.englishName}` : engine.localPlayer.name;
    arena.querySelector("#atkName").textContent = hero?.normalAttack.name ?? "";
    arena.querySelector("#skillName").textContent = hero?.skill.name ?? "";
    hp.textContent = `HP ${Math.ceil(engine.localPlayer.hp)}`;

    match.disconnect = connectMultiplayer({
        roomId, userId, startedAt, playerIds: roster.map(player => player.id), worldSize: world.worldSize,
        readPose: () => engine.localState(),
        onPose: (id, pose) => engine.setRemoteState(id, pose),
        onStatus(state) {
            sync.textContent = {
                connecting: "正在連線至多人移動同步…",
                ready: "多人移動同步已連線",
                reconnecting: "多人移動同步已中斷，正在重連。請確認網路及房間權限。",
                "send-error": "無法送出移動狀態，將持續嘗試。"
            }[state];
        }
    });
    bindControls(arena, engine, signal);
    status.textContent = HELP;
    notice.hidden = true;
    controls.inert = false;
}

export function destroyGame() {
    if (!activeMatch) return;
    const match = activeMatch;
    activeMatch = null;
    match.disconnect?.();
    match.controller.abort();
    if (match.controls) match.controls.inert = true;
    match.engine?.destroy();
}
