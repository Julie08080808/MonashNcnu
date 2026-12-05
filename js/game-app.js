import { supabase } from "./supabase-client.js";
import { logRealtimeIssue } from "./realtime-diagnostics.js";
import { initializeGame, destroyGame } from "./game-adapter.js";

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
const testFinishGameButton = document.getElementById("test-finish-game");
const finishStatusElement = document.createElement("div");
finishStatusElement.setAttribute("role", "status");
const retryFinishButton = document.createElement("button");
retryFinishButton.type = "button";
retryFinishButton.textContent = "重試結束遊戲";
retryFinishButton.hidden = true;
gameScreen.append(finishStatusElement, retryFinishButton);

const GAME_DURATION_MS = 300000;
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

function roomPlayersQuery(roomId) {
    return supabase.from("players").select("nickname, user_id").eq("room_id", roomId);
}

async function refreshPlayers(roomId, visit) {
    const version = ++playerRefreshVersion;
    const { data, error } = await roomPlayersQuery(roomId);

    if (visit !== roomVisit || version !== playerRefreshVersion) return;
    if (error) throw error;

    const uniquePlayers = new Map();

    for (const player of data ?? []) {
        if (player.user_id && !uniquePlayers.has(player.user_id)) {
            uniquePlayers.set(player.user_id, player.nickname);
        }
    }

    playerCount = uniquePlayers.size;

    playerListElement.replaceChildren();

    if (uniquePlayers.size === 0) {
        const emptyItem = document.createElement("li");
        emptyItem.className = "empty";
        emptyItem.textContent = "尚無玩家";
        playerListElement.appendChild(emptyItem);
    } else {
        for (const nickname of uniquePlayers.values()) {
            const item = document.createElement("li");
            item.textContent = nickname || "未命名玩家";
            playerListElement.appendChild(item);
        }
    }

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
    playersChannel.subscribe((status, error) => {
        if (visit !== roomVisit) return;

        if (status === "SUBSCRIBED") {
            playerSyncElement.textContent = "";
            void refresh();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            logRealtimeIssue("Players Subscription", status, error);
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

function showResultScreen() {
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
    const endTime = currentStartedAt + GAME_DURATION_MS;
    const remainingSeconds = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
    const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, "0");
    const seconds = String(remainingSeconds % 60).padStart(2, "0");
    gameTimeElement.textContent = minutes + ":" + seconds;

    if (remainingSeconds > 0) return;

    stopCountdown();
    void finishGame(3);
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

    countdownInterval = setInterval(updateCountdown, 250);
    updateCountdown();
}

async function startArena(room, signal) {
    const { data: players, error } = await roomPlayersQuery(room.id).abortSignal(signal);
    if (signal.aborted) return;
    if (error) throw error;

    await initializeGame({
        container: gameContainer,
        roomId: room.id,
        userId: currentUserId,
        players,
        mapData: room.map_data,
        startedAt: room.started_at
    });
}

function handleRoomState(room) {
    if (room.id !== currentRoomId || currentRoomStatus === "finished") return;

    currentRoomStatus = room.status;
    updateHostControls();
    updateFinishControls();

    if (currentRoomStatus === "playing") {
        if (gameScreen.hidden) showGameScreen();
        startCountdown(room.started_at);
        if (Object.hasOwn(room, "map_data") && !gameInitialization) {
            const initialization = gameInitialization = new AbortController();
            startArena(room, initialization.signal).catch(error => {
                if (initialization.signal.aborted) return;
                gameNotice.hidden = false;
                gameNotice.textContent = "載入遊戲失敗：" + error.message;
                console.error(error);
            });
        }
        return;
    }

    gameInitialization?.abort();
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
    const syncWarning = "房間即時同步連線失敗。";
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

    roomChannel.subscribe(async (status, error) => {
        if (visit !== roomVisit) return;

        if (status === "SUBSCRIBED") {
            if (errorElement.textContent === syncWarning) setError();
            try {
                await refreshRoom(roomId, visit);
            } catch (error) {
                if (visit === roomVisit) setError(error.message);
            }
        }

        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            logRealtimeIssue("Room Subscription", status, error);
            setError(syncWarning);
        }
    });
}

async function enterRoom(roomId, roomCode, hostId, nickname) {
    if (roomId === currentRoomId) return;

    const visit = ++roomVisit;
    const previousChannels = [playersChannel, roomChannel].filter(Boolean);
    playersChannel = null;
    roomChannel = null;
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
    playerListElement.replaceChildren();
    playerSyncElement.textContent = "";
    setError();

    await Promise.all(previousChannels.map((channel) => supabase.removeChannel(channel)));
    if (visit !== roomVisit) return;
    subscribeToRoom(roomId, visit);
    subscribeToPlayers(roomId, visit);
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
