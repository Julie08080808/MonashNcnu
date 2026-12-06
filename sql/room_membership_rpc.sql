BEGIN;

-- Require the existing healthy, immediate unique keys used by ON CONFLICT.
DO $$
DECLARE
    v_key record;
BEGIN
    FOR v_key IN
        SELECT * FROM (VALUES
            ('public.rooms'::regclass, ARRAY['room_code']::text[]),
            ('public.players'::regclass, ARRAY['room_id', 'user_id']::text[])
        ) AS required(relation, columns)
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_index AS i
            WHERE i.indrelid = v_key.relation
              AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate
              AND i.indpred IS NULL
              AND i.indnkeyatts = pg_catalog.cardinality(v_key.columns)
              AND v_key.columns = (
                  SELECT pg_catalog.array_agg(a.attname::text ORDER BY a.attname::text)
                  FROM pg_catalog.unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
                  JOIN pg_catalog.pg_attribute AS a
                    ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                  WHERE k.position <= i.indnkeyatts
              )
        ) THEN
            RAISE EXCEPTION 'Missing required unique key on % (%)',
                v_key.relation, pg_catalog.array_to_string(v_key.columns, ', ');
        END IF;
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_room(
    p_room_code text, p_nickname text, p_map_data jsonb
)
RETURNS TABLE(id uuid, room_code text, host_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_user_id uuid := auth.uid();
    v_room public.rooms%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;
    IF p_room_code IS NULL OR p_room_code !~ '^[0-9]{6}$' THEN
        RAISE EXCEPTION 'Invalid room code' USING ERRCODE = '22023';
    END IF;
    IF p_nickname IS NULL OR pg_catalog.btrim(p_nickname) = ''
        OR pg_catalog.char_length(p_nickname) > 20 THEN
        RAISE EXCEPTION 'Invalid nickname' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(p_map_data) IS DISTINCT FROM 'object'
        OR COALESCE(p_map_data->>'template', '') NOT IN ('night_market', 'city', 'park')
        OR pg_catalog.jsonb_typeof(p_map_data->'seed') IS DISTINCT FROM 'number'
        OR (p_map_data->>'seed') !~ '^[0-9]{1,9}$' THEN
        RAISE EXCEPTION 'Invalid map data' USING ERRCODE = '22023';
    END IF;

    -- Inference targets the room-code key, independently of its deployed name.
    INSERT INTO public.rooms AS r (room_code, host_id, map_data)
    VALUES (p_room_code, v_user_id, p_map_data)
    ON CONFLICT (room_code) DO NOTHING
    RETURNING r.* INTO v_room;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Room code already in use' USING ERRCODE = 'PT409';
    END IF;

    INSERT INTO public.players (room_id, user_id, nickname)
    VALUES (v_room.id, v_user_id, p_nickname);

    RETURN QUERY SELECT v_room.id, v_room.room_code::text, v_room.host_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_room(p_room_id uuid, p_nickname text)
RETURNS TABLE(id uuid, room_code text, host_id uuid, nickname text, already_joined boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_room public.rooms%ROWTYPE;
    v_nickname text;
    v_already_joined boolean;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;
    IF p_nickname IS NULL OR pg_catalog.btrim(p_nickname) = ''
        OR pg_catalog.char_length(p_nickname) > 20 THEN
        RAISE EXCEPTION 'Invalid nickname' USING ERRCODE = '22023';
    END IF;

    -- The same room row is locked by start_game before it counts players.
    SELECT r.* INTO v_room FROM public.rooms AS r
    WHERE r.id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '找不到這個房間。' USING ERRCODE = 'PT404';
    END IF;
    IF v_room.status IS DISTINCT FROM 'waiting' THEN
        RAISE EXCEPTION '此房間目前無法加入。' USING ERRCODE = 'PT409';
    END IF;

    INSERT INTO public.players AS p (room_id, user_id, nickname)
    VALUES (p_room_id, v_user_id, p_nickname)
    ON CONFLICT (room_id, user_id) DO NOTHING
    RETURNING p.nickname INTO v_nickname;
    v_already_joined := NOT FOUND;
    IF v_already_joined THEN
        SELECT p.nickname INTO STRICT v_nickname
        FROM public.players AS p
        WHERE p.room_id = p_room_id AND p.user_id = v_user_id;
    END IF;

    RETURN QUERY SELECT v_room.id, v_room.room_code::text, v_room.host_id, v_nickname, v_already_joined;
END;
$$;

REVOKE ALL ON FUNCTION public.create_room(text, text, jsonb), public.join_room(uuid, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_room(text, text, jsonb), public.join_room(uuid, text)
TO authenticated;

COMMIT;
