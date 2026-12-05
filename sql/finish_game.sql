BEGIN;

CREATE OR REPLACE FUNCTION public.finish_game(
    p_room_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_host_id UUID;
    v_status TEXT;
    v_started_at TIMESTAMPTZ;
    v_now TIMESTAMPTZ;
    v_deadline TIMESTAMPTZ;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT host_id, status, started_at
    INTO v_host_id, v_status, v_started_at
    FROM public.rooms
    WHERE id = p_room_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Room not found';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.players
        WHERE room_id = p_room_id AND user_id = v_user_id
    ) THEN
        RAISE EXCEPTION 'Only room members can finish the game';
    END IF;

    IF v_status = 'finished' THEN
        RETURN TRUE;
    END IF;

    IF v_status IS DISTINCT FROM 'playing' THEN
        RAISE EXCEPTION 'Game is not playing';
    END IF;

    v_now := pg_catalog.clock_timestamp();
    IF v_started_at IS NULL
        OR NOT pg_catalog.isfinite(v_started_at)
        OR v_started_at > v_now THEN
        RAISE EXCEPTION 'Invalid game start time';
    END IF;

    v_deadline := v_started_at + INTERVAL '5 minutes';
    -- TODO: Remove or reconsider early host termination before production.
    IF v_now < v_deadline AND v_user_id IS DISTINCT FROM v_host_id THEN
        RAISE EXCEPTION 'Game deadline has not been reached'
            USING ERRCODE = 'PT409';
    END IF;

    UPDATE public.rooms
    SET status = 'finished'
    WHERE id = p_room_id;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.finish_game(UUID)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.finish_game(UUID)
TO authenticated;

COMMIT;
