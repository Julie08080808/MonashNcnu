// 房間訊息匯流排：取代 BroadcastChannel，讓不同瀏覽器、不同裝置也能連到房主分頁裡的 LocalServer。
//   - 有 Supabase 時：走 Supabase Realtime Broadcast（底層是 WebSocket），跨瀏覽器、跨裝置都通。
//   - 載入 Supabase 失敗時（離線）：退回 BroadcastChannel，只有同一個瀏覽器的分頁能互通（舊行為）。
// 介面刻意和 BroadcastChannel 一樣：postMessage(data)、onmessage = e => e.data、close()；另外多一個 ready（Promise）。
//
// 同一個頁面裡的房主會同時開「伺服器」和「自己的客戶端」兩個 bus，它們之間的訊息在本地直接轉交，
// 不經過網路（Supabase 的 broadcast 設 self:false，不會把自己送出的訊息再送回來）。

const local = new Map();   // name → Set<RoomBus>：同一頁面裡的 bus
const shared = new Map();  // name → { channel, refs, ready, listeners:Set }

let supabasePromise = null;
function loadSupabase() {
  supabasePromise ??= import('../js/supabase-client.js').then(m => m.supabase).catch(err => {
    console.warn('[RoomBus] 無法載入 Supabase，改用 BroadcastChannel（只限同一個瀏覽器）', err);
    return null;
  });
  return supabasePromise;
}

function openShared(supabase, name) {
  let s = shared.get(name);
  if (s) { s.refs++; return s; }
  const channel = supabase.channel(`ga:${name}`, { config: { broadcast: { self: false, ack: false } } });
  s = { channel, refs: 1, listeners: new Set() };
  channel.on('broadcast', { event: 'm' }, ({ payload }) => { for (const fn of s.listeners) fn(payload); });
  s.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('連線逾時，請檢查網路')), 10000);
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve(); }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('[RoomBus]', name, status);
    });
  });
  shared.set(name, s);
  return s;
}

export class RoomBus {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    this.closed = false;
    if (!local.has(name)) local.set(name, new Set());
    local.get(name).add(this);
    this._deliver = data => { if (!this.closing) this.onmessage?.({ data }); };
    this.ready = loadSupabase().then(supabase => {
      if (this.closed) return;
      if (!supabase) {
        this.bc = new BroadcastChannel(`ga-room-${name}`);
        this.bc.onmessage = e => this._deliver(e.data);
        return;
      }
      this.shared = openShared(supabase, name);
      this.shared.listeners.add(this._deliver);
      return this.shared.ready;
    });
    this._queue = [];
    this.ready.then(() => { const q = this._queue; this._queue = null; for (const d of q) this._post(d); }, () => {});
  }

  postMessage(data) {
    if (this.closing) return;
    const copy = JSON.parse(JSON.stringify(data)); // 和網路傳輸一樣只保留 JSON 資料
    for (const other of local.get(this.name) || []) if (other !== this) queueMicrotask(() => other._deliver(copy));
    if (this._queue) this._queue.push(copy); else this._post(copy);
  }

  _post(data) {
    if (this.closed) return;
    if (this.bc) this.bc.postMessage(data);
    else if (this.shared) void this.shared.channel.send({ type: 'broadcast', event: 'm', payload: data });
  }

  close() {
    if (this.closing) return;
    this.closing = true; // 不再接受新訊息，但讓已送出的最後一則（例如 leave）送完再關
    local.get(this.name)?.delete(this);
    const finish = () => {
      this.closed = true;
      this.bc?.close();
      const s = this.shared;
      if (s) {
        s.listeners.delete(this._deliver);
        if (--s.refs === 0) { shared.delete(this.name); void s.channel.unsubscribe(); }
      }
    };
    this.ready.catch(() => {}).then(() => setTimeout(finish, 300));
  }
}
