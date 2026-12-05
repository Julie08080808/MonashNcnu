import { supabase } from "./supabase-client.js";
import { initializeGame, destroyGame, flushCombatScoring } from "./game-adapter.js";
import { CharacterSelect } from "../ui/CharacterSelect.js";
import { loadRules, rankPlayers } from "../game/rules.js";
import { CHARACTERS } from "../characters/config/characterConfig.js";

const statusElement = document.getElementById("status");
const nicknameInput = document.getElementById("nickname");
const roomCodeInput = document.getElementById("room-code");
const createRoomButton = document.getElementById("create-room");
const joinRoomButton = document.getElementById("join-room");
const errorElement = document.getElementById("error-message");
const currentRoomElement = document.getElementById("current-room");
const playerListElement = document.getElementById("player-list");
const joinInfoElement = document.createElement("div");
joinInfoElement.setAttribute("role", "status");
errorElement.after(joinInfoElement);
const playerSyncElement = document.createElement("div");
playerSyncElement.setAttribute("role", "status");
playerListElement.after(playerSyncElement);
const hostControlsElement = document.getElementById("host-controls");
const startGameButton = document.getElementById("start-game");
const startStatusElement = document.getElementById("start-status");
const lobbyScreen = document.getElementById("lobby-screen");
const gameScreen = document.getElementById("game-screen");
const gameRoomCodeElement = document.getElementById("game-room-code");
const gameNicknameElement = document.getElementById("game-nickname");
const gameTimeElement = document.getElementById("game-time");
const gameContainer = document.getElementById("game");
const gameNotice = document.getElementById("notice");
const scoreHp = document.getElementById("hp");
const scoreHpBar = document.getElementById("score-hp-bar");
const scoreDamage = document.getElementById("score-damage");
const scoreKills = document.getElementById("score-kills");
const scoreRows = document.getElementById("score-rows");
const scoreSync = document.getElementById("score-sync-status");
const SCORE_READ_ERROR = "無法讀取正式戰績，將在重新同步後更新。";

const resultScreen = document.getElementById("result-screen");
const resultRoomCodeElement = document.getElementById("result-room-code");
const resultStatus = document.getElementById("result-status");
const retryResultButton = document.getElementById("retry-result");
const testFinishGameButton = document.getElementById("test-finish-game");
const finishStatusElement = document.createElement("div");
finishStatusElement.setAttribute("role", "status");
const retryFinishButton = document.createElement("button");
retryFinishButton.type = "button";
retryFinishButton.textContent = "重試結束遊戲";
retryFinishButton.hidden = true;
gameScreen.append(finishStatusElement, retryFinishButton);

// 拍照、選角、道具加上 5 分鐘對戰會超過 5 分鐘，所以由房主在對戰結束時呼叫 finalize_match；
// 這個時間只是保險：房主斷線時，超過這麼久任何人都可以結束房間。
const ROOM_SAFETY_MS = 15 * 60 * 1000;
const isLocalDevelopment = ["localhost", "127.0.0.1"].includes(window.location.hostname);

let currentRoomId = null;
let currentRoomCode = null;
let playersChannel = null;
let currentUserId = null;
let isHost = false;
let playerCount = 0;
let roomChannel = null;
let currentRoomStatus = "waiting";
let currentStartedAt = null;
let combatDeadline = 0;
let currentNickname = null;
let roomVisit = 0;
let roomRefreshVersion = 0;
let playerRefreshVersion = 0;
let scoreRulesPromise;
let officialPlayers = new Map();
let startPending = false;
let countdownInterval = null;
let finishPending = false;
let pendingFinishReason = "TIME_UP";
let resultRefreshVersion = 0;
let finishRetryTimeout = null;
let gameInitialization = null;
let lobbyPresence = null;           // Supabase Presence: who is in the room and which hero they picked
let lobbyPlayers = new Map();       // userId → nickname (from the players table)
let lobbyHeroes = new Map();        // userId → heroId (from presence)
const HERO_KEY = `ga-hero${new URLSearchParams(location.search).get("profile") ?? ""}`;
let myHeroId = CHARACTERS[localStorage.getItem(HERO_KEY)] ? localStorage.getItem(HERO_KEY) : "aero";

/* ---------------- 角色選擇 ---------------- */
const pickHeroButton = document.getElementById("pick-hero");
const myHeroElement = document.getElementById("my-hero");
const heroPicker = new CharacterSelect({
    current: myHeroId,
    onConfirm: id => setMyHero(id)
});
function heroLabel(id) {
    const c = CHARACTERS[id];
    return c ? `${c.name} ${c.englishName}` : "未選角色";
}
function showMyHero() {
    myHeroElement.textContent = heroLabel(myHeroId);
    myHeroElement.style.color = CHARACTERS[myHeroId]?.color ?? "";
    pickHeroButton.disabled = currentRoomStatus !== "waiting";
}
function setMyHero(id) {
    if (!CHARACTERS[id]) return;
    myHeroId = id;
    localStorage.setItem(HERO_KEY, id);
    showMyHero();
    if (lobbyPresence && currentUserId) void lobbyPresence.track({ heroId: id, nickname: currentNickname });
    lobbyHeroes.set(currentUserId, id);
    renderPlayerList();
}
pickHeroButton.addEventListener("click", () => {
    if (currentRoomStatus === "waiting") heroPicker.open();
});
showMyHero();

function renderPlayerList() {
    playerListElement.replaceChildren();
    if (lobbyPlayers.size === 0) {
        const emptyItem = document.createElement("li");
        emptyItem.className = "empty";
        emptyItem.textContent = "尚無玩家";
        playerListElement.appendChild(emptyItem);
        return;
    }
    for (const [userId, nickname] of lobbyPlayers) {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = (nickname || "未命名玩家") + (userId === currentUserId ? "（你）" : "");
        const hero = document.createElement("span");
        hero.className = "player-hero";
        const heroId = lobbyHeroes.get(userId);
        hero.textContent = heroId ? heroLabel(heroId) : "選角中…";
        if (CHARACTERS[heroId]) hero.style.color = CHARACTERS[heroId].color;
        item.append(name, " · ", hero);
        playerListElement.appendChild(item);
    }
}

function subscribeToLobbyPresence(roomId, visit) {
    lobbyPresence = supabase.channel("lobby:" + roomId, { config: { presence: { key: currentUserId } } });
    lobbyPresence.on("presence", { event: "sync" }, () => {
        if (visit !== roomVisit) return;
        lobbyHeroes = new Map();
        for (const [key, metas] of Object.entries(lobbyPresence.presenceState())) {
            const heroId = metas?.[0]?.heroId;
            if (CHARACTERS[heroId]) lobbyHeroes.set(key, heroId);
        }
        lobbyHeroes.set(currentUserId, myHeroId);
        renderPlayerList();
    });
    lobbyPresence.subscribe(status => {
        if (visit !== roomVisit) return;
        if (status === "SUBSCRIBED") void lobbyPresence.track({ heroId: myHeroId, nickname: currentNickname });
    });
}

function setStatus(message, isError = false) {
    statusElement.textContent = message;
    statusElement.className = isError ? "status error-status" : "status success-status";
}

function setError(message = "") {
    errorElement.textContent = message;
}

function setButtonsDisabled(disabled) {
    createRoomButton.disabled = disabled;
    joinRoomButton.disabled = disabled;
}

function generateRoomCode() {
    const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let code = "";

    for (let index = 0; index < 6; index += 1) {
        code += characters[Math.floor(Math.random() * characters.length)];
    }

    return code;
}

function getNickname() {
    const nickname = nicknameInput.value.trim();

    if (!nickname) {
        throw new Error("請輸入玩家暱稱。");
    }

    return nickname;
}

async function getAnonymousUser() {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    let session = sessionData.session;

    if (!session) {
        const { data, error } = await supabase.auth.signInAnonymously();

        if (error) throw error;
        session = data.session;
    }

    if (!session?.user) {
        throw new Error("無法取得匿名登入玩家。");
    }

    currentUserId = session.user.id;
    return session.user;
}

async function testConnection() {
    try {
        await getAnonymousUser();

        const { error } = await supabase
            .from("rooms")
            .select("id")
            .limit(1);

        if (error) throw error;

        setStatus("Supabase connection successed！");
    } catch (error) {
        setStatus("Connection failed：" + error.message, true);
        console.error(error);
    }
}

function renderLiveScores(rules) {
    const allPlayers = [...officialPlayers.values()];
    const me = allPlayers.find(p => p.user_id === currentUserId && p.combat_started_at);
    scoreHp.textContent = me ? `HP ${me.hp} / ${me.max_hp}` : "HP —";
    scoreHpBar.max = me?.max_hp ?? 100;
    scoreHpBar.value = me?.hp ?? 0;
    scoreDamage.textContent = me?.damage_dealt ?? "—";
    scoreKills.textContent = me?.kills ?? "—";

    const players = allPlayers.filter(p => p.combat_started_at)
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        .map(p => ({ id: p.id, name: p.nickname, hp: p.hp, maxHp: p.max_hp,
            damageDealt: p.damage_dealt, kills: p.kills, eliminatedAt: p.eliminated_at ? Date.parse(p.eliminated_at) : 0 }));
    const rows = document.createDocumentFragment();
    for (const player of rankPlayers(players, rules)) {
        const source = officialPlayers.get(player.id);
        const own = source.user_id === currentUserId;
        const row = document.createElement("tr");
        row.classList.toggle("score-self", own);
        for (const value of [player.rank, source.nickname + (own ? "（你）" : ""),
            `${player.hp} / ${source.max_hp}`, player.damageDealt, player.kills]) row.insertCell().textContent = value;
        rows.append(row);
    }
    scoreRows.replaceChildren(rows);
}

async function refreshPlayers(roomId, visit) {
    const version = ++playerRefreshVersion;
    const playing = currentRoomStatus === "playing";
    const columns = playing
        ? "id, user_id, nickname, hp, max_hp, damage_dealt, kills, eliminated_at, combat_started_at"
        : "nickname, user_id";
    const { data, error } = await supabase.from("players").select(columns).eq("room_id", roomId);

    if (visit !== roomVisit || version !== playerRefreshVersion || playing !== (currentRoomStatus === "playing")) return;
    if (error) throw error;

    if (playing) {
        const { rules } = await (scoreRulesPromise ??= loadRules());
        if (visit !== roomVisit || version !== playerRefreshVersion || currentRoomStatus !== "playing") return;
        officialPlayers = new Map((data ?? []).map(player => [player.id, player]));
        const officialStart = Date.parse((data ?? []).find(player => player.combat_started_at)?.combat_started_at);
        if (Number.isFinite(officialStart)) combatDeadline = officialStart + rules.matchSeconds * 1000;
        renderLiveScores(rules);
        if (scoreSync.textContent === SCORE_READ_ERROR) scoreSync.textContent = "";
    }

    const uniquePlayers = new Map();

    for (const player of data ?? []) {
        if (player.user_id && !uniquePlayers.has(player.user_id)) {
            uniquePlayers.set(player.user_id, player.nickname);
        }
    }

    playerCount = uniquePlayers.size;
    lobbyPlayers = uniquePlayers;
    renderPlayerList();
    updateHostControls();
}

function updateHostControls() {
    hostControlsElement.hidden = false;

    if (currentRoomStatus !== "waiting" || startPending) {
        startGameButton.disabled = true;
        return;
    }

    if (isHost) {
        startGameButton.hidden = false;
        startGameButton.disabled = playerCount < 2;
        startStatusElement.textContent = playerCount < 2
            ? "需要至少兩位玩家才能開始遊戲"
            : "可以開始遊戲";
    } else {
        startGameButton.hidden = true;
        startGameButton.disabled = true;
        startStatusElement.textContent = "等待房主開始";
    }
}

function subscribeToPlayers(roomId, visit) {
    const refresh = async () => {
        if (visit !== roomVisit) return;
        try {
            await refreshPlayers(roomId, visit);
        } catch (error) {
            if (visit === roomVisit) {
                if (currentRoomStatus === "playing") scoreSync.textContent = SCORE_READ_ERROR;
                else setError(error.message);
            }
        }
    };

    playersChannel = supabase
        .channel("players-room-" + roomId + "-" + visit)
        .on("postgres_changes", {
            event: "INSERT",
            schema: "public",
            table: "players",
            filter: "room_id=eq." + roomId
        }, refresh)
        .on("postgres_changes", {
            event: "UPDATE",
            schema: "public",
            table: "players",
            filter: "room_id=eq." + roomId
        }, refresh);

    void refresh();
    playersChannel.subscribe((status) => {
        if (visit !== roomVisit) return;

        if (status === "SUBSCRIBED") {
            playerSyncElement.textContent = "";
            void refresh();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            playerSyncElement.textContent = "玩家名單即時同步失敗，名單可能不是最新狀態。";
            if (currentRoomStatus === "playing") scoreSync.textContent = SCORE_READ_ERROR;
        }
    });
}

function showGameScreen() {
    gameRoomCodeElement.textContent = currentRoomCode;
    gameNicknameElement.textContent = currentNickname;
    lobbyScreen.hidden = true;
    gameScreen.hidden = false;
    gameNotice.hidden = false;
    gameNotice.textContent = "正在同步房間地圖…";
}

async function renderResult(roomId, visit) {
    const version = ++resultRefreshVersion;
    resultScreen.querySelector(".result-table")?.remove();
    resultStatus.textContent = "正在載入正式戰績…";
    retryResultButton.hidden = true;

    const { data, error } = await supabase.from("match_logs").select("winner_id, result")
        .eq("room_id", roomId).maybeSingle();
    if (visit !== roomVisit || roomId !== currentRoomId || currentRoomStatus !== "finished"
        || version !== resultRefreshVersion) return;

    if (error || !data) {
        resultStatus.textContent = error ? "無法載入正式戰績，請重試。" : "這個房間沒有已保存的正式戰績。";
        retryResultButton.hidden = false;
        return;
    }
    if (!data.result?.scoring_initialized) {
        resultStatus.textContent = "這局沒有啟用正式計分。";
        return;
    }

    const summary = data.result.ranking;
    const table = document.createElement("table");
    table.className = "result-table";
    const winner = summary.find(player => player.player_id === data.winner_id);
    const caption = document.createElement("caption");
    caption.textContent = winner ? `${winner.nickname} 獲勝` : "第一名並列";
    table.append(caption);
    const head = table.insertRow();
    for (const label of ["Rank", "玩家", "HP", "Damage", "Kills"]) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = label;
        head.append(th);
    }
    for (const player of summary) {
        const row = table.insertRow();
        const own = player.user_id === currentUserId;
        row.classList.toggle("score-self", own);
        for (const value of [player.rank, player.nickname + (own ? "（你）" : ""),
            `${player.hp} / ${player.max_hp}`, player.damage_dealt, player.kills]) row.insertCell().textContent = value;
    }
    resultStatus.textContent = "";
    resultScreen.querySelector(".result-card").append(table);
}

function showResultScreen() {
    void renderResult(currentRoomId, roomVisit);
    resultRoomCodeElement.textContent = currentRoomCode;
    lobbyScreen.hidden = true;
    gameScreen.hidden = true;
    resultScreen.hidden = false;
}

function updateFinishControls() {
    const playing = currentRoomStatus === "playing";
    const busy = finishPending || finishRetryTimeout !== null;
    testFinishGameButton.hidden = !isLocalDevelopment || !playing || !isHost;
    testFinishGameButton.disabled = testFinishGameButton.hidden || busy;
    retryFinishButton.disabled = !playing || busy;
}

function stopCountdown() {
    clearInterval(countdownInterval);
    countdownInterval = null;
}

function updateCountdown() {
    if (Date.now() < Math.max(currentStartedAt + ROOM_SAFETY_MS, combatDeadline)) return;

    stopCountdown();
    void finishGame(3);
}

function showGameTime(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    gameTimeElement.textContent = String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

function startCountdown(startedAt) {
    const timestamp = typeof startedAt === "string" ? Date.parse(startedAt) : NaN;
    if (Object.is(currentStartedAt, timestamp)) return;

    stopCountdown();
    currentStartedAt = timestamp;
    if (!Number.isFinite(timestamp)) {
        gameTimeElement.textContent = "--:--";
        return;
    }

    gameTimeElement.textContent = "--:--"; // 對戰開始後由遊戲畫面更新
    countdownInterval = setInterval(updateCountdown, 1000);
    updateCountdown();
}

function handleRoomState(room) {
    if (room.id !== currentRoomId || currentRoomStatus === "finished") return;

    currentRoomStatus = room.status;
    if (heroPicker.isOpen && currentRoomStatus !== "waiting") heroPicker.close();
    showMyHero();
    updateHostControls();
    updateFinishControls();

    if (currentRoomStatus === "playing") {
        if (gameScreen.hidden) {
            showGameScreen();
            const visit = roomVisit;
            void refreshPlayers(room.id, visit).catch(() => {
                if (visit === roomVisit && currentRoomStatus === "playing") scoreSync.textContent = SCORE_READ_ERROR;
            });
        }
        startCountdown(room.started_at);
        if (Object.hasOwn(room, "map_data") && !gameInitialization) {
            const initialization = new AbortController();
            gameInitialization = initialization;
            const { signal } = initialization;
            void (async () => {
                const { data, error } = await supabase.from("players")
                    .select("id, user_id, combat_started_at")
                    .eq("room_id", room.id).abortSignal(signal);
                if (signal.aborted) return;
                if (error) throw error;
                const boundRoster = data.filter(p => p.combat_started_at);
                const roster = boundRoster.length ? boundRoster : data;
                if (roster.length < 2 || roster.length > 6 || !roster.some(p => p.user_id === currentUserId)) {
                    throw new Error("無法確認本局的完整玩家名單。");
                }
                await initializeGame({
                    container: gameContainer,
                    roomId: currentRoomId,
                    roomCode: currentRoomCode,
                    userId: currentUserId,
                    nickname: currentNickname,
                    isHost,
                    mapData: room.map_data,
                    startedAt: room.started_at,
                    heroId: myHeroId,
                    playerIds: roster.map(p => p.id),
                    onTimer: ms => { showGameTime(ms); },
                    onScoringError: message => { scoreSync.textContent = message; },
                    onMatchOver: reason => {
                        const code = { timeUp: "TIME_UP", lastStanding: "LAST_STANDING", allOut: "ALL_OUT" }[reason];
                        if (isHost && code && currentRoomId === room.id) void finishGame(3, code);
                    },
                    onCombatDeadline: deadline => {
                        if (Number.isFinite(deadline)) combatDeadline = deadline;
                    }
                });
            })().catch(error => {
                if (gameInitialization !== initialization || signal.aborted) return;
                gameNotice.hidden = false;
                gameNotice.textContent = "載入遊戲失敗：" + error.message;
                if (error.code === "PGRST202") {
                    gameNotice.append("（" + error.project + " · HTTP " + error.status + " · " + error.code + "）");
                }
                const retry = document.createElement("button");
                retry.type = "button";
                retry.textContent = "重試載入";
                retry.addEventListener("click", () => {
                    if (gameInitialization !== initialization || currentRoomStatus !== "playing") return;
                    gameInitialization = null;
                    handleRoomState(room);
                }, { once: true });
                gameNotice.append(" ", retry);
            });
        }
        return;
    }

    gameInitialization?.abort();
    gameInitialization = null;
    combatDeadline = 0;
    destroyGame();
    stopCountdown();
    currentStartedAt = null;
    clearTimeout(finishRetryTimeout);
    finishRetryTimeout = null;
    finishStatusElement.textContent = "";
    retryFinishButton.hidden = true;

    if (currentRoomStatus === "finished") {
        showResultScreen();
        return;
    }

    resultScreen.hidden = true;
    lobbyScreen.hidden = false;
    gameScreen.hidden = true;
}

async function refreshRoom(roomId, visit) {
    const version = ++roomRefreshVersion;
    const { data, error } = await supabase
        .from("rooms")
        .select("id, room_code, host_id, status, started_at, map_data")
        .eq("id", roomId)
        .single();

    if (visit !== roomVisit || version !== roomRefreshVersion) return;
    if (error) throw error;
    handleRoomState(data);
}

function subscribeToRoom(roomId, visit) {
    roomChannel = supabase
        .channel("room-state-" + roomId + "-" + visit)
        .on("postgres_changes", {
            event: "UPDATE",
            schema: "public",
            table: "rooms",
            filter: "id=eq." + roomId
        }, (payload) => {
            if (visit !== roomVisit) return;
            roomRefreshVersion += 1;
            handleRoomState(payload.new);
        });

    roomChannel.subscribe(async (status) => {
        if (visit !== roomVisit) return;

        if (status === "SUBSCRIBED") {
            try {
                await refreshRoom(roomId, visit);
            } catch (error) {
                if (visit === roomVisit) setError(error.message);
            }
        }

        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            setError("房間即時同步連線失敗。");
        }
    });
}

async function enterRoom(roomId, roomCode, hostId, nickname) {
    if (roomId === currentRoomId) return;

    const visit = ++roomVisit;
    const previousChannels = [playersChannel, roomChannel, lobbyPresence].filter(Boolean);
    playersChannel = null;
    roomChannel = null;
    lobbyPresence = null;
    lobbyPlayers = new Map();
    lobbyHeroes = new Map();
    currentRoomId = roomId;
    currentRoomCode = roomCode;
    currentNickname = nickname;
    officialPlayers.clear();
    scoreHp.textContent = "HP —";
    scoreHpBar.value = 0;
    scoreDamage.textContent = scoreKills.textContent = "—";
    scoreRows.replaceChildren();
    scoreSync.textContent = "";
    isHost = hostId === currentUserId;
    playerCount = 0;
    startPending = false;
    finishPending = false;
    currentRoomStatus = "waiting";
    handleRoomState({ id: roomId, status: "waiting" });

    currentRoomElement.textContent = roomCode;
    playerListElement.replaceChildren();
    playerSyncElement.textContent = "";
    setError();

    await Promise.all(previousChannels.map((channel) => supabase.removeChannel(channel)));
    if (visit !== roomVisit) return;
    subscribeToRoom(roomId, visit);
    subscribeToPlayers(roomId, visit);
    subscribeToLobbyPresence(roomId, visit);
}

export async function createRoom(nickname) {
    joinInfoElement.textContent = "";
    setError();
    setButtonsDisabled(true);

    try {
        const user = await getAnonymousUser();
        let room = null;

        for (let attempt = 0; attempt < 10; attempt += 1) {
            const roomCode = generateRoomCode();
            const { data, error } = await supabase
                .from("rooms")
                .insert({
                    room_code: roomCode,
                    host_id: user.id,
                    map_data: { template: "night_market", seed: 20261205 }
                })
                .select("id, room_code, host_id")
                .single();

            if (!error) {
                room = data;
                break;
            }

            if (!/duplicate|23505/i.test(error.message || "")) {
                throw error;
            }
        }

        if (!room) {
            throw new Error("無法產生唯一房號，請再試一次。");
        }

        const { error: playerError } = await supabase
            .from("players")
            .insert({
                room_id: room.id,
                user_id: user.id,
                nickname
            });

        if (playerError) throw playerError;

        await enterRoom(room.id, room.room_code, room.host_id, nickname);
    } catch (error) {
        setError(error.message);
        console.error(error);
    } finally {
        setButtonsDisabled(false);
    }
}


export async function joinRoom(roomCode, nickname) {
    joinInfoElement.textContent = "";
    setError();
    setButtonsDisabled(true);

    try {
        const normalizedCode = roomCode.trim().toUpperCase();

        if (!/^[A-Z0-9]{6}$/.test(normalizedCode)) {
            throw new Error("房號必須是六碼英數字。");
        }

        const user = await getAnonymousUser();

        const { data: room, error: roomError } = await supabase
            .from("rooms")
            .select("id, room_code, status, host_id")
            .eq("room_code", normalizedCode)
            .maybeSingle();

        if (roomError) throw roomError;

        if (!room) {
            throw new Error("找不到這個房間。");
        }

        // 確認遊戲尚未開始
        if (room.status !== "waiting") {
            throw new Error("此房間目前無法加入。");
        }

        // 檢查玩家是否已經加入
        const { data: existingPlayer, error: existingError } =
            await supabase
                .from("players")
                .select("nickname")
                .eq("room_id", room.id)
                .eq("user_id", user.id)
                .maybeSingle();

        if (existingError) throw existingError;

        if (!existingPlayer) {
            const { error: playerError } = await supabase
                .from("players")
                .insert({
                    room_id: room.id,
                    user_id: user.id,
                    nickname
                });

            if (playerError) throw playerError;
        }

        const registeredNickname = existingPlayer?.nickname ?? nickname;
        await enterRoom(room.id, room.room_code, room.host_id, registeredNickname);

        if (existingPlayer && currentRoomId === room.id) {
            joinInfoElement.textContent = "你已使用此登入身分加入房間，目前暱稱為：" + registeredNickname + "。";
        }

    } catch (error) {
        setError(error.message);
        console.error(error);
    } finally {
        setButtonsDisabled(false);
    }
}

async function startGame() {
    if (startPending || currentRoomStatus !== "waiting") return;
    setError();

    if (!currentRoomId || !isHost) {
        setError("只有房主可以開始遊戲。");
        return;
    }

    if (playerCount < 2) {
        setError("需要至少兩位玩家才能開始遊戲。");
        return;
    }

    const roomId = currentRoomId;
    const visit = roomVisit;
    startPending = true;
    updateHostControls();

    try {
        const { data, error } = await supabase.rpc(
            "start_game",
            {
                p_room_id: roomId
            }
        );

        if (visit !== roomVisit) return;
        if (error) throw error;

        setStatus("遊戲開始成功！");
        startStatusElement.textContent = "遊戲已開始";

        if (currentRoomStatus === "waiting") {
            roomRefreshVersion += 1;
            handleRoomState({ id: roomId, status: "playing", started_at: data });
        }
        await refreshRoom(roomId, visit);
    } catch (error) {
        if (visit === roomVisit) {
            if (currentRoomStatus === "playing" && !gameInitialization) {
                gameNotice.textContent = "無法同步房間地圖：" + error.message;
            }
            setError(error.message);
            console.error(error);
        }
    } finally {
        if (visit === roomVisit) {
            startPending = false;
            updateHostControls();
        }
    }
}

async function finishGame(deadlineRetries = 0, reason = "TIME_UP") {
    if (!currentRoomId || currentRoomStatus !== "playing" || finishPending || finishRetryTimeout !== null) return;

    const targetRoomId = currentRoomId;
    const visit = roomVisit;
    finishPending = true;
    pendingFinishReason = reason;
    retryFinishButton.hidden = true;
    finishStatusElement.textContent = countdownInterval === null && Number.isFinite(currentStartedAt)
        ? "Time Up · 正在確認遊戲結束…"
        : "正在確認遊戲結束…";
    updateFinishControls();

    try {
        if (isHost) await flushCombatScoring();
        if (visit !== roomVisit || currentRoomStatus !== "playing") return;
        const { data, error } = await supabase.rpc("finalize_match", { p_room_id: targetRoomId, p_reason: reason });
        if (visit !== roomVisit || currentRoomStatus !== "playing") return;
        if (error) throw error;
        if (!data?.id) throw new Error("伺服器未確認正式戰績。");

        await refreshRoom(targetRoomId, visit);
        if (visit === roomVisit && currentRoomStatus === "playing") {
            throw new Error("尚未同步遊戲結束狀態。");
        }
    } catch (error) {
        if (visit !== roomVisit || currentRoomStatus !== "playing") return;

        if (error.code === "PT409" && deadlineRetries > 0) {
            // The client clock can reach zero before the database clock.
            finishRetryTimeout = setTimeout(() => {
                finishRetryTimeout = null;
                if (visit === roomVisit) void finishGame(deadlineRetries - 1, reason);
            }, 1000);
            return;
        }

        finishStatusElement.textContent = error.code === "PT409"
            ? "伺服器的遊戲時間尚未結束，請稍後重試。"
            : "無法確認遊戲結束，請重試。" + (error.message ? " " + error.message : "");
        retryFinishButton.hidden = false;
    } finally {
        if (visit === roomVisit) {
            finishPending = false;
            updateFinishControls();
        }
    }
}

// TODO: Remove or reconsider early host termination before production.
testFinishGameButton.textContent = "測試結束（僅供開發）";
testFinishGameButton.addEventListener("click", () => {
    if (isLocalDevelopment && isHost) void finishGame(0, "HOST_TEST");
});
retryFinishButton.addEventListener("click", () => {
    if (!retryFinishButton.hidden) void finishGame(3, pendingFinishReason);
});

retryResultButton.addEventListener("click", () => { void renderResult(currentRoomId, roomVisit); });

roomCodeInput.addEventListener("input", () => {
    roomCodeInput.value = roomCodeInput.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 6);
});

startGameButton.addEventListener("click", async () => {
    await startGame();
});

createRoomButton.addEventListener("click", async () => {
    try {
        const nickname = getNickname();
        await createRoom(nickname);
    } catch (error) {
        setError(error.message);
    }
});

joinRoomButton.addEventListener("click", async () => {
    try {
        const nickname = getNickname();
        await joinRoom(roomCodeInput.value, nickname);
    } catch (error) {
        setError(error.message);
    }
});

testConnection();
