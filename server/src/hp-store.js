export function createHpStore(env, roomId) {
  async function rpc(name, args) {
    const key = env.SUPABASE_HP_SECRET;
    if (!key) throw new Error('Missing Worker secret SUPABASE_HP_SECRET');
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key; // legacy service_role JWT
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/" + name, {
        method: 'POST', headers, signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ p_room_id: roomId, ...args }),
      }).catch(() => null);
      if (response?.ok) {
        try { return await response.json(); } catch { /* A lost response can follow a committed RPC. */ }
      } else if (response && response.status < 500 && response.status !== 429) {
        const body = await response.json().catch(() => null);
        const code = /^[A-Z0-9]+$/.test(body?.code ?? '') ? ' ' + body.code : '';
        throw new Error(name + ' failed: HTTP ' + response.status + code);
      }
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
    }
    throw new Error(name + ' did not return a confirmed result');
  }
  return {
    initialize: (ids, hp) => rpc('cloudflare_initialize_hp', { p_player_ids: ids, p_hp: hp }),
    seal: () => rpc('cloudflare_seal_hp', {}),
    change: (eventId, victimId, kind, amount, attackerId = null, botId = null) => rpc('cloudflare_change_hp', {
      p_event_id: eventId, p_victim_id: victimId, p_kind: kind, p_amount: amount,
      p_attacker_id: attackerId, p_bot_id: botId,
    }),
  };
}
