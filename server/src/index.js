// 入口：wss://<worker>/room/<roomId> → 這個房間的 Durable Object（同一個 roomId 永遠是同一個）
export { GameRoom } from './GameRoom.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/health') return new Response('glitch-street-game ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const m = url.pathname.match(/^\/room\/([^/]+)$/);
    if (!m || !UUID.test(m[1])) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('需要 WebSocket 連線', { status: 426 });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1].toLowerCase()));
    return stub.fetch(request);
  },
};
