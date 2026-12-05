import { supabase } from "./supabase-client.js";
import { logRealtimeIssue } from "./realtime-diagnostics.js";

const INTERVAL_MS = 100;
const RECONNECT_MS = 2000;
const EVENT = "pose";
const LOCOMOTION = new Set(["IDLE", "WALK", "RUN", "JUMP", "FALL"]);

export function connectMultiplayer({
    roomId, userId, startedAt, playerIds, worldSize, readPose, onPose, onStatus
}) {
    const topic = "game-movement:" + roomId;
    const matchStart = Date.parse(startedAt);
    const members = new Set(playerIds);
    const latest = new Map();
    let channel;
    let interval = null;
    let retry = null;
    let subscribed = false;
    let closed = false;
    let sequence = 0;
    let connectionStatus;

    function report(status) {
        if (status === connectionStatus) return;
        connectionStatus = status;
        onStatus(status);
    }

    function stopSending() {
        subscribed = false;
        clearInterval(interval);
        interval = null;
    }

    function receive(payload) {
        if (!subscribed || !payload || payload.roomId !== roomId || payload.matchStart !== matchStart
            || payload.userId === userId || !members.has(payload.userId)
            || !Number.isSafeInteger(payload.sequence) || payload.sequence <= (latest.get(payload.userId) ?? 0)) return;

        const { p, yaw, g, s } = payload;
        if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)
            || p[0] < -1 || p[0] > worldSize.width + 1 || p[2] < -1 || p[2] > worldSize.depth + 1
            || p[1] < -20 || p[1] > 50 || !Number.isFinite(yaw)
            || typeof g !== "boolean" || (s !== undefined && !LOCOMOTION.has(s))) return;

        latest.set(payload.userId, payload.sequence);
        onPose(payload.userId, { p, yaw, g, s });
    }

    function openChannel() {
        const current = channel = supabase.channel(topic, {
            config: { private: true, broadcast: { self: false } }
        });
        let sending = false;

        async function broadcastPosition() {
            if (!subscribed || closed || channel !== current || sending) return;
            const pose = readPose();
            if (!pose) return;

            // Preserve ordering across reconnects and normal page reloads.
            sequence = Math.max(Date.now(), sequence + 1);
            sending = true;
            const payload = {
                roomId, userId, matchStart, sequence, p: pose.p, yaw: pose.yaw, g: pose.g,
                s: LOCOMOTION.has(pose.s) ? pose.s : undefined
            };
            try {
                const result = await current.send({ type: "broadcast", event: EVENT, payload });
                if (subscribed && channel === current) report(result === "ok" ? "ready" : "send-error");
            } catch {
                if (subscribed && channel === current) report("send-error");
            } finally {
                sending = false;
            }
        }

        current.on("broadcast", { event: EVENT }, ({ payload }) => {
            if (!closed && channel === current) receive(payload);
        }).subscribe((status, error) => {
            if (closed || channel !== current) return;

            if (status === "SUBSCRIBED") {
                stopSending();
                subscribed = true;
                report("ready");
                void broadcastPosition();
                interval = setInterval(broadcastPosition, INTERVAL_MS);
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                logRealtimeIssue("Multiplayer Broadcast", status, error);
                // Supabase rejoins this channel after a transport failure.
                stopSending();
                report("reconnecting");
            } else if (status === "CLOSED") {
                if (error) logRealtimeIssue("Multiplayer Broadcast", status, error);
                stopSending();
                report("reconnecting");
                if (retry !== null) return;
                retry = setTimeout(async () => {
                    retry = null;
                    if (closed || channel !== current) return;
                    channel = null;
                    try {
                        await supabase.removeChannel(current);
                    } catch (error) {
                        logRealtimeIssue("Multiplayer Broadcast", "REMOVE_CHANNEL_ERROR", error);
                    }
                    if (!closed) openChannel();
                }, RECONNECT_MS);
            }
        });
    }

    report("connecting");
    openChannel();

    return function disconnectMultiplayer() {
        if (closed) return;
        closed = true;
        stopSending();
        clearTimeout(retry);
        if (channel) {
            void supabase.removeChannel(channel).catch(error => {
                logRealtimeIssue("Multiplayer Broadcast", "REMOVE_CHANNEL_ERROR", error);
            });
        }
    };
}
