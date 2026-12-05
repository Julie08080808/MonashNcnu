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

let currentRoomId = null;
let currentRoomCode = null;
let playersChannel = null;
let currentUserId = null;
let isHost = false;
let playerCount = 0;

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

async function refreshPlayers(roomId) {
    const { data, error } = await supabase
        .from("players")
        .select("nickname, user_id")
        .eq("room_id", roomId);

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

async function subscribeToPlayers(roomId) {
    if (playersChannel) {
        await supabase.removeChannel(playersChannel);
        playersChannel = null;
    }

    playersChannel = supabase
        .channel("players-room-" + roomId)
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "players",
                filter: "room_id=eq." + roomId
            },
            async () => {
                try {
                    await refreshPlayers(roomId);
                } catch (error) {
                    setError(error.message);
                }
            }
        )
        .on(
            "postgres_changes",
            {
                event: "UPDATE",
                schema: "public",
                table: "players",
                filter: "room_id=eq." + roomId
            },
            async () => {
                try {
                    await refreshPlayers(roomId);
                } catch (error) {
                    setError(error.message);
                }
            }
        );

    await playersChannel.subscribe();
    await refreshPlayers(roomId);
}

async function enterRoom(roomId, roomCode, hostId) {
    currentRoomId = roomId;
    currentRoomCode = roomCode;
    isHost = hostId === currentUserId;
    playerCount = 0;
    currentRoomElement.textContent = roomCode;
    setError();
    updateHostControls();

    await subscribeToPlayers(roomId);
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

        await enterRoom(room.id, room.room_code, room.host_id);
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
                .select("id")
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
            room.host_id
        );

    } catch (error) {
        setError(error.message);
        console.error(error);
    } finally {
        setButtonsDisabled(false);
    }
}

async function startGame() {
    setError();

    if (!currentRoomId || !isHost) {
        setError("只有房主可以開始遊戲。");
        return;
    }

    if (playerCount < 2) {
        setError("需要至少兩位玩家才能開始遊戲。");
        return;
    }

    startGameButton.disabled = true;

    try {
        const { data, error } = await supabase.rpc(
            "start_game",
            {
                p_room_id: currentRoomId
            }
        );

        if (error) throw error;

        setStatus("遊戲開始成功！");
        startStatusElement.textContent = "遊戲已開始";

        console.log("Game started at:", data);

    } catch (error) {
        setError(error.message);
        console.error(error);

        updateHostControls();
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