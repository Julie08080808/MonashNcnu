// 網路轉接層。遊戲只認得 NetClient 的 on / send，不在乎背後是假伺服器還是 C 的正式後端。
import { RoomBus } from './RoomBus.js';

//   LocalClient     — 用 RoomBus（Supabase Realtime）連到房主分頁裡的 LocalServer，不同瀏覽器／手機都能加入
//   WebSocketClient — 給 C 的正式後端用（訊息格式見 net/protocol.js）
export class NetClient {
  constructor() { this.handlers = new Map(); this.id = null; this.roomId = null; }
  on(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(fn); return () => this.handlers.get(type)?.delete(fn); }
  _dispatch(t, d) { for (const fn of this.handlers.get(t) || []) { try { fn(d); } catch (err) { console.error(`[net] handler "${t}" failed`, err); } } for (const fn of this.handlers.get('*') || []) fn(t, d); }
  send() { throw Error('send() not implemented'); }
  close() {}
}

const uid = () => Math.random().toString(36).slice(2, 8);

export class LocalClient extends NetClient {
  constructor(roomId) {
    super();
    this.roomId = roomId; this.cid = 'c_' + uid();
    this.ch = new RoomBus(roomId);
    this.ch.onmessage = e => { const m = e.data; if (m?.to === this.cid || m?.to === '*') this._dispatch(m.t, m.d); };
    this._unload = () => this.send('leave', {});
    window.addEventListener('pagehide', this._unload);
    this.rtt = null; // 最近一次來回延遲（毫秒），還沒量到就是 null
    this.on('pong', d => { if (typeof d.ts === 'number') this.rtt = Math.round(performance.now() - d.ts); });
    this._ping = setInterval(() => this.send('ping', { ts: performance.now() }), 2000); // heartbeat: closed tabs don't always say goodbye
  }
  send(t, d = {}) { this.ch.postMessage({ to: 'server', from: this.cid, t, d }); }
  /** Join and wait for welcome / reject (times out if no host tab answers). */
  async join(name, timeout = 6000) {
    await this.ch.ready; // 先連上 Supabase 再送 join，否則跨裝置時會誤判找不到房間
    return new Promise((resolve, reject) => {
      const done = (fn, v) => { clearTimeout(timer); offW(); offR(); fn(v); };
      const offW = this.on('welcome', d => { this.id = d.id; done(resolve, d); });
      const offR = this.on('reject', d => done(reject, Error(d.reason)));
      const timer = setTimeout(() => done(reject, Error('找不到房間（房主分頁需要保持開啟）')), timeout);
      this.send('join', { name });
    });
  }
  close() { clearInterval(this._ping); window.removeEventListener('pagehide', this._unload); this.send('leave', {}); this.ch.close(); }
}

/** Skeleton for C's backend: same API, JSON frames { t, d }. Server is expected to answer join with welcome. */
export class WebSocketClient extends NetClient {
  constructor(url) { super(); this.url = url; }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => resolve(this);
      this.ws.onerror = () => reject(Error('無法連線到伺服器'));
      this.ws.onclose = () => this._dispatch('disconnected', {});
      this.ws.onmessage = e => { try { const m = JSON.parse(e.data); this._dispatch(m.t, m.d); } catch (err) { console.warn('[net] bad frame', err); } };
    });
  }
  join(name) { return new Promise((resolve, reject) => { const a = this.on('welcome', d => { a(); b(); this.id = d.id; this.roomId = d.roomId; resolve(d); }); const b = this.on('reject', d => { a(); b(); reject(Error(d.reason)); }); this.send('join', { name }); }); }
  send(t, d = {}) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t, d })); }
  close() { this.ws?.close(); }
}

export const newRoomCode = () => String(Math.floor(1000 + Math.random() * 9000));
