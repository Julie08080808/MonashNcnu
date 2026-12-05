export const SUPABASE_URL = "https://psdzcfsqedgglvnaclfm.supabase.co";

export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_8a6T6IF3VMX-Dsg0wgezJg_Men6zllr";

// 雲端遊戲伺服器（server/，Cloudflare Durable Objects）。留空字串 = 改回在房主分頁跑 LocalServer。
// 測試用：網址加 ?server=local 強制用房主分頁；加 ?gameServer=ws://127.0.0.1:8787 連本機的 wrangler dev。
export const GAME_SERVER_URL = "wss://glitch-street-game.eilujchang9280.workers.dev";
