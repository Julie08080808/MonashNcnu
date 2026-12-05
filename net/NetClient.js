// 網路轉接層。遊戲只認得 NetClient 的 on / send，不在乎背後是假伺服器還是 C 的正式後端。
import { RoomBus } from './RoomBus.js';

//   LocalClient     — 用 RoomBus（Supabase Realtime）連到房主分頁裡的 LocalServer，不同瀏覽器／手機都能加入
//   WebSocketClient — 連到雲端遊戲伺服器（server/），index.html 預設用這個（訊息格式見 net/protocol.js）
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
    this._ping = setInterval(() => this.send('ping'), 2000); // heartbeat: closed tabs don't always say goodbye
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

/**
 * 連到雲端遊戲伺服器（server/，Cloudflare Durable Object）。用法和 LocalClient 一樣：join → on / send → close。
 * 第一則訊息帶 Supabase 登入憑證（不放網址）；斷線會自動重連（重新整理或網路斷掉 30 秒內都能回到同一局）。
 */
export class WebSocketClient extends NetClient {
  /** @param url wss://…/room/<roomId>  @param getToken async () => Supabase access token */
  constructor(url, { getToken }) { super(); this.url = url; this.getToken = getToken; this.closed = false; this.retries = 0; }
  async _open() {
    const token = await this.getToken();
    const ws = this.ws = new WebSocket(this.url);
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m?.t === 'state' && m.d?.ts) this.lagMs = Math.max(0, Date.now() - m.d.ts); this._dispatch(m.t, m.d); };
    ws.onclose = ev => { if (ws === this.ws) this._lost(ev); };
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('連不上遊戲伺服器')); });
    ws.onerror = null;
    ws.send(JSON.stringify({ t: 'join', d: { name: this.name, token } }));
  }
  /** 加入並等 welcome / reject */
  async join(name, timeout = 10000) {
    this.name = name;
    const waiting = new Promise((resolve, reject) => {
      const done = (fn, v) => { clearTimeout(timer); offW(); offR(); fn(v); };
      const offW = this.on('welcome', d => { this.id = d.id; this.roomId = d.roomId; done(resolve, d); });
      const offR = this.on('reject', d => done(reject, Error(d.reason)));
      const timer = setTimeout(() => done(reject, Error('遊戲伺服器沒有回應')), timeout);
    });
    await this._open();
    const w = await waiting;
    this.joined = true; this.retries = 0;
    clearInterval(this._ping); this._ping = setInterval(() => this.send('ping'), 2000);
    return w;
  }
  _lost(ev) {
    if (this.closed || !this.joined || ev.code === 4003 || ev.code === 4000) return this._dispatch('disconnected', { code: ev.code });
    if (this.retries++ >= 8) return this._dispatch('disconnected', { code: ev.code });
    this._dispatch('reconnecting', { attempt: this.retries });
    setTimeout(() => { if (!this.closed) this._open().catch(() => this._lost({ code: 0 })); }, Math.min(5000, 500 * this.retries));
  }
  send(t, d = {}) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t, d })); }
  close() { this.closed = true; clearInterval(this._ping); this.send('leave'); try { this.ws?.close(1000); } catch { /* 已經關了 */ } }
}

export const newRoomCode = () => String(Math.floor(1000 + Math.random() * 9000));
