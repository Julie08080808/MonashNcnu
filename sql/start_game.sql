
BEGIN;

CREATE OR REPLACE FUNCTION public.start_game(
    p_room_id UUID
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_host_id UUID;
    v_status TEXT;
    v_player_count INTEGER;
    v_started_at TIMESTAMPTZ;
BEGIN
    -- 1. 確認玩家已登入
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    -- 2. 查詢並鎖定房間
    SELECT host_id, status
    INTO v_host_id, v_status
    FROM public.rooms
    WHERE id = p_room_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Room not found';
    END IF;

    -- 3. 驗證房主
    IF v_host_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Only the host can start the game';
    END IF;

    -- 4. 驗證遊戲狀態
    IF v_status <> 'waiting' THEN
        RAISE EXCEPTION 'Game is not waiting';
    END IF;

    -- 5. 確認玩家人數
    SELECT COUNT(*)
    INTO v_player_count
    FROM public.players
    WHERE room_id = p_room_id;

    IF v_player_count < 2 THEN
        RAISE EXCEPTION 'At least two players are required';
    END IF;

    -- 6. 正式開始遊戲
    UPDATE public.rooms
    SET status = 'playing',
        started_at = now()
    WHERE id = p_room_id
    RETURNING started_at INTO v_started_at;

    RETURN v_started_at;
END;
$$;

-- 限制 RPC 執行權限
REVOKE ALL ON FUNCTION public.start_game(UUID)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.start_game(UUID)
TO authenticated;

-- 禁止玩家直接修改遊戲狀態
REVOKE UPDATE (status, started_at)
ON public.rooms
FROM PUBLIC, anon, authenticated;

-- 建立房間時也不能自行指定遊戲狀態
REVOKE INSERT ON public.rooms
FROM PUBLIC, anon, authenticated;

GRANT INSERT (room_code, host_id, map_data)
ON public.rooms TO authenticated;

COMMIT;
