import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import {
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
} from "./config.js";

// 測試用：網址加上 ?profile=2 會使用另一組匿名登入，同一個瀏覽器的兩個分頁就能當成兩位不同玩家。
// 不加參數時行為和原本一樣（同一個瀏覽器共用同一位玩家）。
const profile = new URLSearchParams(window.location.search).get("profile");
const authOptions = profile && /^[\w-]{1,20}$/.test(profile)
    ? { auth: { storageKey: `glitch-street-auth-${profile}` } }
    : undefined;

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    authOptions
);
