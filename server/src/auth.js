// 驗證玩家：用前端送來的 Supabase 登入憑證（access token）問 Supabase「這是誰」，再確認他在這個房間的玩家名單裡。
// 用的是玩家自己的權限（RLS），伺服器不需要管理金鑰。
export async function verifyPlayer(env, roomId, token) {
  if (typeof token !== 'string' || token.length < 20) throw new Error('沒有登入資訊，請重新整理頁面');
  const headers = { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${token}` };
  const userRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers });
  if (!userRes.ok) throw new Error('登入已過期，請重新整理頁面');
  const user = await userRes.json();
  const q = encodeURIComponent;
  const [players, rooms] = await Promise.all([
    fetch(`${env.SUPABASE_URL}/rest/v1/players?select=nickname&room_id=eq.${q(roomId)}&user_id=eq.${q(user.id)}&limit=1`, { headers }),
    fetch(`${env.SUPABASE_URL}/rest/v1/rooms?select=host_id,status&id=eq.${q(roomId)}&limit=1`, { headers }),
  ]);
  if (!players.ok || !rooms.ok) throw new Error('讀取房間資料失敗，請稍後再試');
  const [player] = await players.json(), [room] = await rooms.json();
  if (!room) throw new Error('找不到這個房間');
  if (!player) throw new Error('你不在這個房間的玩家名單裡');
  return { id: user.id, name: String(player.nickname || '玩家').slice(0, 12), hostId: room.host_id, status: room.status };
}
