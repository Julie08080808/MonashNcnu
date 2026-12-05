// 一個房間 = 一個 Durable Object。跑和前端同一份的 GameServer（../../net/GameServer.js），訊息走 WebSocket。
//   連線後第一則訊息必須是 { t: 'join', d: { token } }（Supabase access token，不放在網址上以免留在記錄裡）
//   之後的訊息格式見 net/protocol.js：{ t, d }
import { DurableObject } from 'cloudflare:workers';
import { GameServer } from '../../net/GameServer.js';
import { mergeRules } from '../../game/rules.js';
import rulesJson from '../../data/rules.json';
import itemsJson from '../../data/items.json';
import { verifyPlayer } from './auth.js';

const AUTH_TIMEOUT_MS = 10_000;
const IDLE_CLOSE_MS = 60_000; // 所有人都斷線一分鐘 → 關掉這局（停止計時器）

class SocketServer extends GameServer {
  constructor(roomId, opts, sockets) { super(roomId, opts); this.sockets = sockets; }
  _send(to, t, d) {
    const msg = JSON.stringify({ t, d });
    if (to === '*') { for (const ws of this.sockets.values()) safeSend(ws, msg); }
    else { const ws = this.sockets.get(to); if (ws) safeSend(ws, msg); } // Bot 沒有連線，直接略過
  }
}
function safeSend(ws, msg) { try { ws.send(msg); } catch { /* 正在斷線 */ } }

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sockets = new Map(); // userId → WebSocket
    this.game = null; this.idleTimer = null;
  }

  async fetch(request) {
    const roomId = new URL(request.url).pathname.split('/').pop().toLowerCase();
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    let userId = null, authing = false;
    const authTimer = setTimeout(() => { if (!userId) ws.close(4001, 'auth timeout'); }, AUTH_TIMEOUT_MS);

    ws.addEventListener('message', async ev => {
      let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      if (userId) return this.game?.handle(userId, m.t, m.d || {});
      if (m.t !== 'join' || authing) return;
      authing = true;
      try {
        const who = await verifyPlayer(this.env, roomId, m.d?.token);
        clearTimeout(authTimer);
        userId = who.id;
        const old = this.sockets.get(userId);
        if (old && old !== ws) try { old.close(4000, 'replaced'); } catch { /* 已經斷了 */ } // 同一個人開第二個分頁 → 舊的讓位
        this.sockets.set(userId, ws);
        clearTimeout(this.idleTimer);
        if (!this.game) this.game = new SocketServer(roomId, { rules: mergeRules(rulesJson), items: itemsJson, hostId: who.hostId, autoWorld: true }, this.sockets);
        else if (who.hostId && !this.game.players.has(this.game.hostId)) this.game.hostId = who.hostId;
        this.game.handle(userId, 'join', { name: who.name });
      } catch (err) {
        authing = false;
        safeSend(ws, JSON.stringify({ t: 'reject', d: { reason: err.message || '無法加入房間' } }));
        ws.close(4003, 'rejected');
      }
    });

    ws.addEventListener('close', () => {
      clearTimeout(authTimer);
      if (!userId || this.sockets.get(userId) !== ws) return;
      this.sockets.delete(userId);
      this.game?.socketClosed(userId);
      if (!this.sockets.size) {
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => { if (!this.sockets.size) { this.game?.close(); this.game = null; } }, IDLE_CLOSE_MS);
      }
    });

    return new Response(null, { status: 101, webSocket: client });
  }
}
