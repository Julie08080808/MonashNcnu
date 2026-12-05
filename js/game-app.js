import { supabase } from "./supabase-client.js";
import { initializeGame, destroyGame, getLastSummary } from "./game-adapter.js";
import { CharacterSelect } from "../ui/CharacterSelect.js";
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

const resultScreen = document.getElementById("result-screen");
const resultRoomCodeElement = document.getElementById("result-room-code");
const resultTitleElement = document.getElementById("result-title");
const resultMineElement = document.getElementById("result-mine");
const resultTableElement = document.getElementById("result-table");
const resultSyncElement = document.getElementById("result-sync");
const backHomeButton = document.getElementById("back-home");
const testFinishGameButton = document.getElementById("test-finish-game");
const finishStatusElement = document.createElement("div");
finishStatusElement.setAttribute("role", "status");
const retryFinishButton = document.createElement("button");
retryFinishButton.type = "button";
retryFinishButton.textContent = "重試結束遊戲";
retryFinishButton.hidden = true;
gameScreen.append(finishStatusElement, retryFinishButton);

// 拍照、選角、道具加上 5 分鐘對戰會超過 5 分鐘，所以由房主在對戰結束時呼叫 finish_game；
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
let currentNickname = null;
let roomVisit = 0;
let roomRefreshVersion = 0;
let playerRefreshVersion = 0;
let startPending = false;
let countdownInterval = null;
let finishPending = false;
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

async function refreshPlayers(roomId, visit) {
    const version = ++playerRefreshVersion;
    const { data, error } = await supabase
        .from("players")
        .select("nickname, user_id")
        .eq("room_id", roomId);

    if (visit !== roomVisit || version !== playerRefreshVersion) return;
    if (error) throw error;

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
            if (visit === roomVisit) setError(error.message);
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

function renderResult() {
    resultTableElement.replaceChildren();
    const summary = getLastSummary();
    if (!summary?.length) {
        resultTitleElement.textContent = "遊戲結束";
        resultMineElement.hidden = true;
        resultSyncElement.textContent = "這一局沒有戰績資料";
        return;
    }
    const winner = summary[0];
    const me = summary.find(r => r.isMe || r.id === currentUserId);
    resultTitleElement.textContent = me && me.rank === 1 ? "🏆 你獲勝了！" : `🏆 ${winner.name} 獲勝`;
    resultMineElement.hidden = !me;
    if (me) resultMineElement.textContent = `你是第 ${me.rank} 名 · 擊倒 ${me.kills} · 倒下 ${me.deaths ?? 0} · 傷害 ${Math.round(me.damage)}`;
    const table = document.createElement("table");
    table.className = "result-table";
    const head = table.insertRow();
    for (const t of ["#", "玩家", "角色", "擊倒", "倒下", "傷害"]) { const th = document.createElement("th"); th.textContent = t; head.append(th); }
    for (const r of summary) {
        const row = table.insertRow();
        const name = r.name + (r.isMe || r.id === currentUserId ? "（你）" : "") + (r.alive === false ? "（離開）" : "");
        for (const v of [r.rank, name, heroLabel(r.heroId), r.kills, r.deaths ?? 0, Math.round(r.damage)]) row.insertCell().textContent = v;
        if (r.isMe || r.id === currentUserId) row.className = "me";
    }
    resultTableElement.append(table);
}

function showResultScreen() {
    renderResult();
    resultRoomCodeElement.textContent = currentRoomCode;
    resultSyncElement.textContent = currentRoomStatus === "finished" ? "" : (isHost ? "正在記錄這一局…" : "");
    lobbyScreen.hidden = true;
    gameScreen.hidden = true;
    resultScreen.hidden = false;
    window.scrollTo(0, 0);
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
    if (Date.now() < currentStartedAt + ROOM_SAFETY_MS) return;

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
        if (gameScreen.hidden) showGameScreen();
        startCountdown(room.started_at);
        if (Object.hasOwn(room, "map_data") && !gameInitialization) {
            const initialization = initializeGame({
                container: gameContainer,
                roomId: currentRoomId,
                roomCode: currentRoomCode,
                userId: currentUserId,
                nickname: currentNickname,
                isHost,
                mapData: room.map_data,
                startedAt: room.started_at,
                heroId: myHeroId,
                playerIds: [...lobbyPlayers.keys()],
                onTimer: ms => { showGameTime(ms); },
                // 對戰結束：每個人直接進結算畫面（不用等資料庫）；房主順便通知資料庫結束這一局（finish_game 允許房主提前結束）
                onMatchOver: () => {
                    if (isHost) void finishGame(3);
                    setTimeout(endMatch, 800);
                }
            });
            gameInitialization = initialization;
            initialization.catch(error => {
                if (gameInitialization !== initialization) return;
                gameNotice.hidden = false;
                gameNotice.textContent = "載入遊戲失敗：" + error.message;
                console.error(error);
            });
        }
        return;
    }

    gameInitialization = null;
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

/** 對戰結束：收掉遊戲畫面，顯示結算（房間狀態之後變成 finished 時會再顯示一次，內容一樣） */
function endMatch() {
    if (resultScreen.hidden === false || !currentRoomId) return;
    gameInitialization = null;
    destroyGame();
    showResultScreen();
}

/** 回到主畫面：離開房間，清掉自動回房的記錄，回到建立／加入房間的畫面 */
async function goHome() {
    if (isHost && currentRoomStatus === "playing") void finishGame(); // 房主先走也要讓資料庫知道這局結束了
    try { sessionStorage.removeItem(RESUME_KEY); } catch { /* 無痕模式 */ }
    const channels = [playersChannel, roomChannel, lobbyPresence].filter(Boolean);
    playersChannel = roomChannel = lobbyPresence = null;
    roomVisit += 1;
    gameInitialization = null;
    destroyGame();
    stopCountdown();
    clearTimeout(finishRetryTimeout);
    finishRetryTimeout = null;
    currentRoomId = null;
    currentRoomCode = null;
    currentRoomStatus = "waiting";
    currentStartedAt = null;
    isHost = false;
    playerCount = 0;
    startPending = false;
    finishPending = false;
    lobbyPlayers = new Map();
    lobbyHeroes = new Map();

    currentRoomElement.textContent = "尚未加入房間";
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "尚無玩家";
    playerListElement.replaceChildren(empty);
    playerSyncElement.textContent = "";
    joinInfoElement.textContent = "";
    roomCodeInput.value = "";
    finishStatusElement.textContent = "";
    retryFinishButton.hidden = true;
    hostControlsElement.hidden = true;
    setError();
    setStatus("Supabase connection successed！");
    resultScreen.hidden = true;
    gameScreen.hidden = true;
    lobbyScreen.hidden = false;
    window.scrollTo(0, 0);
    showMyHero();

    await Promise.all(channels.map(channel => supabase.removeChannel(channel)));
}
backHomeButton.addEventListener("click", () => { void goHome(); });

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
    isHost = hostId === currentUserId;
    playerCount = 0;
    startPending = false;
    finishPending = false;
    currentRoomStatus = "waiting";
    handleRoomState({ id: roomId, status: "waiting" });

    currentRoomElement.textContent = roomCode;
    try { sessionStorage.setItem(RESUME_KEY, roomCode); } catch { /* 無痕模式存不了就算了 */ }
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


// 重新整理頁面後自動回到原本的房間（對戰中也能回去，遊戲伺服器會補送目前的狀態）。sessionStorage = 只在這個分頁有效
const RESUME_KEY = "glitch-street-resume-room";

export async function joinRoom(roomCode, nickname, { resume = false } = {}) {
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

        // 檢查玩家是否已經加入
        const { data: existingPlayer, error: existingError } =
            await supabase
                .from("players")
                .select("nickname")
                .eq("room_id", room.id)
                .eq("user_id", user.id)
                .maybeSingle();

        if (existingError) throw existingError;

        if (resume && !existingPlayer) throw new Error("已不在這個房間");

        // 確認遊戲尚未開始（已經在名單裡的人可以回到進行中的對戰）
        if (room.status !== "waiting" && !(existingPlayer && room.status === "playing")) {
            throw new Error("此房間目前無法加入。");
        }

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
        if (resume) { sessionStorage.removeItem(RESUME_KEY); return; } // 房間已經結束：留在大廳就好，不顯示錯誤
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

async function finishGame(deadlineRetries = 0) {
    if (!currentRoomId || currentRoomStatus !== "playing" || finishPending || finishRetryTimeout !== null) return;

    const targetRoomId = currentRoomId;
    const visit = roomVisit;
    finishPending = true;
    retryFinishButton.hidden = true;
    finishStatusElement.textContent = countdownInterval === null && Number.isFinite(currentStartedAt)
        ? "Time Up · 正在確認遊戲結束…"
        : "正在確認遊戲結束…";
    updateFinishControls();

    try {
        const { data, error } = await supabase.rpc("finish_game", { p_room_id: targetRoomId });
        if (visit !== roomVisit || currentRoomStatus !== "playing") return;
        if (error) throw error;
        if (data !== true) throw new Error("伺服器未確認遊戲結束。");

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
                if (visit === roomVisit) void finishGame(deadlineRetries - 1);
            }, 1000);
            return;
        }

        finishStatusElement.textContent = error.code === "PT409"
            ? "伺服器的遊戲時間尚未結束，請稍後重試。"
            : "無法確認遊戲結束，請重試。" + (error.message ? " " + error.message : "");
        retryFinishButton.hidden = countdownInterval !== null || !Number.isFinite(currentStartedAt);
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
    if (isLocalDevelopment && isHost) void finishGame();
});
retryFinishButton.addEventListener("click", () => {
    if (!retryFinishButton.hidden) void finishGame();
});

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
{
    let saved = null;
    try { saved = sessionStorage.getItem(RESUME_KEY); } catch { /* 無痕模式 */ }
    if (saved) void joinRoom(saved, "", { resume: true });
}
