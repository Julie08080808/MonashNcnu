import { supabase } from "./supabase-client.js";

const statusElement = document.getElementById("status");
const nicknameInput = document.getElementById("nickname");
const roomCodeInput = document.getElementById("room-code");
const createRoomButton = document.getElementById("create-room");
const joinRoomButton = document.getElementById("join-room");
const errorElement = document.getElementById("error-message");
const currentRoomElement = document.getElementById("current-room");
const playerListElement = document.getElementById("player-list");
const hostControlsElement = document.getElementById("host-controls");
const startGameButton = document.getElementById("start-game");
const startStatusElement = document.getElementById("start-status");
const lobbyScreen = document.getElementById("lobby-screen");
const gameScreen = document.getElementById("game-screen");
const gameRoomCodeElement = document.getElementById("game-room-code");
const gameNicknameElement = document.getElementById("game-nickname");
const gameTimeElement = document.getElementById("game-time");

const GAME_DURATION_MS = 300000;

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
let timeUpTimeout = null;
let timeUpMessage = null;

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

    playersChannel.subscribe((status) => {
        if (status === "SUBSCRIBED") void refresh();
    });
}

function showGameScreen() {
    gameRoomCodeElement.textContent = currentRoomCode;
    gameNicknameElement.textContent = currentNickname;
    lobbyScreen.hidden = true;
    gameScreen.hidden = false;
}

function stopCountdown() {
    clearInterval(countdownInterval);
    countdownInterval = null;
    clearTimeout(timeUpTimeout);
    timeUpTimeout = null;
    timeUpMessage?.remove();
    timeUpMessage = null;
}

function updateCountdown() {
    const endTime = currentStartedAt + GAME_DURATION_MS;
    const remainingSeconds = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
    const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, "0");
    const seconds = String(remainingSeconds % 60).padStart(2, "0");
    gameTimeElement.textContent = minutes + ":" + seconds;

    if (remainingSeconds > 0) return;

    stopCountdown();
    timeUpMessage = document.createElement("div");
    timeUpMessage.setAttribute("role", "status");
    gameTimeElement.after(timeUpMessage);
    timeUpMessage.textContent = "Time Up";
    timeUpTimeout = setTimeout(stopCountdown, 3000);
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

function handleRoomState(room) {
    if (room.id !== currentRoomId) return;

    currentRoomStatus = room.status;
    updateHostControls();

    if (currentRoomStatus === "playing") {
        if (gameScreen.hidden) showGameScreen();
        startCountdown(room.started_at);
        return;
    }

    stopCountdown();
    currentStartedAt = null;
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
    const previousChannels = [playersChannel, roomChannel].filter(Boolean);
    playersChannel = null;
    roomChannel = null;
    currentRoomId = roomId;
    currentRoomCode = roomCode;
    currentNickname = nickname;
    isHost = hostId === currentUserId;
    playerCount = 0;
    startPending = false;
    handleRoomState({ id: roomId, status: "waiting" });

    currentRoomElement.textContent = roomCode;
    playerListElement.replaceChildren();
    setError();

    await Promise.all(previousChannels.map((channel) => supabase.removeChannel(channel)));
    if (visit !== roomVisit) return;
    subscribeToRoom(roomId, visit);
    subscribeToPlayers(roomId, visit);
}

export async function createRoom(nickname) {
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
                    map_data: {
                        name: "Test Map",
                        size: { width: 20, height: 20 },
                        spawn: { x: 0, y: 0 }
                    }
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

        // 尚未加入才新增玩家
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

        // 進入房間並判斷是否為房主
        await enterRoom(
            room.id,
            room.room_code,
            room.host_id,
            existingPlayer?.nickname ?? nickname
        );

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
