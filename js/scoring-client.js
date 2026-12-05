import { SUPABASE_URL } from "./config.js";
import { supabase } from "./supabase-client.js";

export function isCombatEventId(value) {
    return typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
}

export function combatEventId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function safeErrorText(value) {
    return typeof value === "string" ? value
        .replace(/https?:\/\/[^\s]+/gi, "[URL]")
        .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, "[JWT]")
        .replace(/\bsb_(?:secret|publishable)_[\w-]+/gi, "[key]")
        .replace(/\b(?:bearer\s+|(?:access_token|refresh_token|apikey|authorization)\s*[:=]\s*)[^\s,;]+/gi, "[credential]") : undefined;
}

function scoringError(operation, status, error) {
    const info = {
        operation, project: new URL(SUPABASE_URL).hostname, status,
        code: safeErrorText(error.code), message: safeErrorText(error.message),
        details: safeErrorText(error.details), hint: safeErrorText(error.hint)
    };
    console.error("[scoring request]", info);
    return Object.assign(new Error(info.message || "正式計分請求失敗"), info);
}

export async function connectScoring(roomId, userId, playerIds, signal) {
    if (!isCombatEventId(roomId)) throw new Error("正式計分需要 rooms.id UUID。");
    signal.throwIfAborted();
    const { data, error } = await supabase.auth.getUser();
    signal.throwIfAborted();
    if (error) throw scoringError("auth.getUser", error.status, error);
    if (!userId || data?.user?.id !== userId) throw new Error("Supabase 登入身分與房間玩家不符。");
    async function rpc(name, payload) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
            signal.throwIfAborted();
            const { data, error, status } = await supabase
                .rpc(name, { p_room_id: roomId, ...payload }).abortSignal(signal);
            if (!error) return data;

            const temporary = status === 0 || status >= 500 || ["40001", "40P01"].includes(error.code);
            if (!temporary || attempt === 2) {
                if (signal.aborted) signal.throwIfAborted();
                throw Object.assign(scoringError(name, status, error), { uncertain: temporary });
            }
            await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
        }
    }

    const clientId = await rpc("bind_combat_player", {});
    return {
        clientId,
        expectedPlayerIds: new Set(playerIds),
        eventId: combatEventId,
        validEventId: isCombatEventId,
        resolvePlayer: id => rpc("resolve_combat_player", { p_client_id: id }),
        initialize: ids => rpc("initialize_combat", { p_player_ids: ids }),
        async record(eventId, attackerId, victimId, amount, type, entityId = null) {
            try {
                return await rpc("record_combat_hit", {
                    p_event_id: eventId, p_attacker_id: attackerId, p_victim_id: victimId,
                    p_damage: amount, p_target_type: type, p_target_entity_id: entityId
                });
            } catch (error) {
                if (!error.uncertain || signal.aborted) throw error;
                // A lost response can follow a committed transaction. Check the exact event before stopping the queue.
                const { data } = await supabase.from("combat_events")
                    .select("attacker_id, victim_id, requested_damage, target_type, target_entity_id, result")
                    .eq("room_id", roomId).eq("event_id", eventId).abortSignal(signal).maybeSingle();
                if (data?.attacker_id === attackerId && data.victim_id === victimId && data.requested_damage === amount
                    && data.target_type === type && data.target_entity_id === entityId) return data.result;
                throw error;
            }
        }
    };
}
