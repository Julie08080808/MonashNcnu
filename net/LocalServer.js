// 假伺服器（LocalServer）：在房主的分頁裡跑 GameServer，其他玩家透過 RoomBus（Supabase Realtime）連進來。
// 用在 demo.html（4 位數房號、可以加 Bot）、index.html 加 ?server=local，以及雲端伺服器（server/）連不上時的備案。
// 遊戲規則都在 net/GameServer.js，這裡只負責收發訊息。
import { GameServer } from './GameServer.js';
import { RoomBus } from './RoomBus.js';

export class LocalServer extends GameServer {
  constructor(roomId, opts) {
    super(roomId, opts);
    this.ch = new RoomBus(roomId); // 跨瀏覽器：Supabase Realtime；離線時退回 BroadcastChannel
    this.ready = this.ch.ready;
    this.ch.onmessage = e => { const m = e.data; if (m?.to === 'server') this.handle(m.from, m.t, m.d || {}); };
  }
  _send(to, t, d) { this.ch.postMessage({ to, t, d }); }
  close() { super.close(); this.ch.close(); }
}
