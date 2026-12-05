BEGIN;

ALTER TABLE public.players
    ADD COLUMN damage_dealt integer NOT NULL DEFAULT 0 CHECK (damage_dealt >= 0),
    ADD COLUMN max_hp integer NOT NULL DEFAULT 100 CHECK (max_hp > 0),
    ADD COLUMN eliminated_at timestamptz,
    ADD COLUMN combat_client_id text,
    ADD COLUMN combat_started_at timestamptz;

ALTER TABLE public.players DROP CONSTRAINT players_hp_check;
ALTER TABLE public.players ADD CONSTRAINT players_hp_check CHECK (hp >= 0 AND hp <= max_hp);

CREATE UNIQUE INDEX players_room_combat_client_key
    ON public.players (room_id, combat_client_id) WHERE combat_client_id IS NOT NULL;

CREATE TABLE public.combat_events (
    event_id uuid PRIMARY KEY,
    room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
    attacker_id uuid NOT NULL REFERENCES public.players(id),
    victim_id uuid REFERENCES public.players(id),
    target_type text NOT NULL,
    target_entity_id text,
    requested_damage integer NOT NULL CHECK (requested_damage BETWEEN 0 AND 1000),
    damage integer NOT NULL CHECK (damage BETWEEN 0 AND requested_damage),
    is_kill boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    result jsonb NOT NULL,
    CHECK (
        (target_type = 'player' AND victim_id IS NOT NULL AND attacker_id <> victim_id AND target_entity_id IS NULL AND requested_damage > 0)
        OR (target_type = 'capsule' AND victim_id IS NULL AND target_entity_id ~ '^cap[0-9]{1,4}$' AND requested_damage > 0)
        OR (target_type = 'heal' AND victim_id IS NOT NULL AND attacker_id = victim_id AND target_entity_id IS NULL AND requested_damage > 0 AND damage = 0)
        OR (target_type = 'departure' AND victim_id IS NOT NULL AND attacker_id = victim_id AND target_entity_id IS NULL AND requested_damage = 0)
    ),
    CHECK (target_type <> 'capsule' OR target_entity_id IS NOT NULL),
    CHECK (NOT is_kill OR (target_type = 'player' AND damage > 0))
);
CREATE INDEX combat_events_room_idx ON public.combat_events (room_id);
ALTER TABLE public.combat_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY combat_events_room_read ON public.combat_events FOR SELECT TO authenticated
USING (EXISTS (
    SELECT 1 FROM public.players AS member
    WHERE member.room_id = combat_events.room_id AND member.user_id = (SELECT auth.uid())
));

REVOKE ALL ON public.combat_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.combat_events TO authenticated;

REVOKE UPDATE ON public.players FROM PUBLIC, anon, authenticated;
REVOKE UPDATE (hp, max_hp, damage_dealt, kills, eliminated_at, combat_client_id, combat_started_at)
    ON public.players FROM PUBLIC, anon, authenticated;
GRANT UPDATE (element, item_name, x, z) ON public.players TO authenticated;

-- Keep score state and the authenticated transport binding out of client INSERTs.
REVOKE INSERT ON public.players FROM PUBLIC, anon, authenticated;
REVOKE INSERT (hp, max_hp, damage_dealt, kills, eliminated_at, combat_client_id, combat_started_at)
    ON public.players FROM PUBLIC, anon, authenticated;
GRANT INSERT (id, room_id, user_id, nickname, element, item_name, x, z, created_at)
    ON public.players TO authenticated;
GRANT SELECT (hp, max_hp, damage_dealt, kills, eliminated_at, combat_started_at)
    ON public.players TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.match_logs FROM PUBLIC, anon, authenticated;
REVOKE INSERT (id, room_id, winner_id, result, created_at), UPDATE (id, room_id, winner_id, result, created_at)
    ON public.match_logs FROM PUBLIC, anon, authenticated;

-- Internal uniform room lock and authorization. Only the RPC owner may call directly.
CREATE FUNCTION public.scoring_lock_room(p_room_id uuid, p_host_only boolean)
RETURNS public.rooms LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    v_user uuid := auth.uid();
    v_room public.rooms%ROWTYPE;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.players WHERE room_id = p_room_id AND user_id = v_user)
       OR (p_host_only AND v_room.host_id IS DISTINCT FROM v_user) THEN
        RAISE EXCEPTION 'Caller is not authorized for this room';
    END IF;
    RETURN v_room;
END;
$$;

CREATE FUNCTION public.bind_combat_player(p_room_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms := public.scoring_lock_room(p_room_id, false);
    v_client text;
BEGIN
    IF v_room.status <> 'playing' THEN RAISE EXCEPTION 'Room is not playing'; END IF;
    UPDATE public.players
    SET combat_client_id = COALESCE(combat_client_id, 'c_' || pg_catalog.gen_random_uuid()::text)
    WHERE room_id = p_room_id AND user_id = auth.uid()
      AND (combat_client_id IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM public.players AS p WHERE p.room_id = p_room_id AND p.combat_started_at IS NOT NULL
      ))
    RETURNING combat_client_id INTO v_client;
    IF NOT FOUND THEN RAISE EXCEPTION 'Combat roster is locked'; END IF;
    RETURN v_client;
END;
$$;

CREATE FUNCTION public.resolve_combat_player(p_room_id uuid, p_client_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms := public.scoring_lock_room(p_room_id, true);
    v_player jsonb;
BEGIN
    IF v_room.status <> 'playing' THEN RAISE EXCEPTION 'Room is not playing'; END IF;
    SELECT pg_catalog.jsonb_build_object('id', id, 'nickname', nickname, 'is_host', user_id = v_room.host_id)
    INTO v_player FROM public.players WHERE room_id = p_room_id AND combat_client_id = p_client_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'No authenticated player binding'; END IF;
    RETURN v_player;
END;
$$;

-- The existing rules give every hero the same starting HP; hero defense affects damage only.
CREATE FUNCTION public.initialize_combat(p_room_id uuid, p_player_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms := public.scoring_lock_room(p_room_id, true);
    v_start timestamptz;
    v_existing uuid[];
    v_requested uuid[];
BEGIN
    IF v_room.status <> 'playing' THEN RAISE EXCEPTION 'Room is not playing'; END IF;
    SELECT pg_catalog.array_agg(id ORDER BY id), pg_catalog.min(combat_started_at)
    INTO v_existing, v_start FROM public.players WHERE room_id = p_room_id AND combat_started_at IS NOT NULL;
    SELECT pg_catalog.array_agg(id ORDER BY id) INTO v_requested FROM pg_catalog.unnest(p_player_ids) AS ids(id);
    IF v_start IS NOT NULL THEN
        IF v_existing IS DISTINCT FROM v_requested THEN RAISE EXCEPTION 'Combat roster is locked'; END IF;
    ELSE
        IF COALESCE(pg_catalog.cardinality(p_player_ids), 0) NOT BETWEEN 2 AND 6
            OR (SELECT count(*) FROM public.players WHERE id = ANY(p_player_ids)
                AND room_id = p_room_id AND combat_client_id IS NOT NULL) <> pg_catalog.cardinality(p_player_ids)
            OR NOT EXISTS (SELECT 1 FROM public.players WHERE id = ANY(p_player_ids)
                AND room_id = p_room_id AND user_id = v_room.host_id) THEN
            RAISE EXCEPTION 'Invalid combat roster';
        END IF;
        v_start := pg_catalog.clock_timestamp();
        UPDATE public.players SET hp = 100, max_hp = 100, damage_dealt = 0, kills = 0,
            eliminated_at = NULL, combat_started_at = v_start
        WHERE room_id = p_room_id AND id = ANY(p_player_ids);
    END IF;
    RETURN pg_catalog.jsonb_build_object('started_at', v_start, 'players', (
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', id, 'hp', hp, 'max_hp', max_hp, 'damage_dealt', damage_dealt, 'kills', kills, 'eliminated_at', eliminated_at
        ) ORDER BY id)
        FROM public.players WHERE room_id = p_room_id AND id = ANY(p_player_ids)
    ));
END;
$$;

CREATE FUNCTION public.record_combat_hit(
    p_room_id uuid, p_event_id uuid, p_attacker_id uuid, p_victim_id uuid,
    p_damage integer, p_target_type text, p_target_entity_id text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms := public.scoring_lock_room(p_room_id, true);
    v_event public.combat_events%ROWTYPE;
    v_attacker public.players%ROWTYPE;
    v_victim public.players%ROWTYPE;
    v_at timestamptz;
    v_actual integer := 0;
    v_healed integer := 0;
    v_kill boolean := false;
    v_result jsonb;
BEGIN
    IF p_event_id IS NULL OR p_attacker_id IS NULL OR p_target_type IS NULL OR p_damage IS NULL
       OR p_damage NOT BETWEEN 0 AND 1000 THEN
        RAISE EXCEPTION 'Invalid combat event';
    END IF;

    SELECT * INTO v_event FROM public.combat_events WHERE event_id = p_event_id;
    IF FOUND THEN
        IF v_event.room_id IS DISTINCT FROM p_room_id OR v_event.attacker_id IS DISTINCT FROM p_attacker_id
           OR v_event.victim_id IS DISTINCT FROM p_victim_id OR v_event.requested_damage IS DISTINCT FROM p_damage
           OR v_event.target_type IS DISTINCT FROM p_target_type
           OR v_event.target_entity_id IS DISTINCT FROM p_target_entity_id THEN
            RAISE EXCEPTION 'Combat event ID was already used for another operation';
        END IF;
        RETURN v_event.result || '{"duplicate":true}'::jsonb;
    END IF;

    IF v_room.status <> 'playing' THEN RAISE EXCEPTION 'Room is not playing'; END IF;
    SELECT * INTO v_attacker FROM public.players WHERE id = p_attacker_id AND room_id = p_room_id FOR UPDATE;
    v_at := pg_catalog.clock_timestamp();
    IF NOT FOUND OR v_attacker.combat_started_at IS NULL OR v_attacker.hp <= 0
       OR v_at < v_attacker.combat_started_at THEN
        RAISE EXCEPTION 'Attacker is not active within the combat period';
    END IF;
    IF v_at >= v_attacker.combat_started_at + interval '5 minutes' THEN
        RAISE EXCEPTION 'Combat scoring deadline has passed' USING ERRCODE = 'PT410';
    END IF;

    IF p_target_type IN ('player', 'heal', 'departure') THEN
        IF p_target_entity_id IS NOT NULL OR p_victim_id IS NULL
           OR (p_target_type = 'player' AND (p_victim_id = p_attacker_id OR p_damage <= 0))
           OR (p_target_type = 'heal' AND (p_victim_id <> p_attacker_id OR p_damage <= 0 OR p_damage > 100))
           OR (p_target_type = 'departure' AND (p_victim_id <> p_attacker_id OR p_damage <> 0)) THEN
            RAISE EXCEPTION 'Invalid player event';
        END IF;
        SELECT * INTO v_victim FROM public.players WHERE id = p_victim_id AND room_id = p_room_id
            AND combat_started_at = v_attacker.combat_started_at FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Victim is outside the combat roster'; END IF;
        IF p_target_type = 'heal' THEN
            v_healed := LEAST(p_damage, v_victim.max_hp - v_victim.hp);
        ELSIF p_target_type = 'player' THEN
            v_actual := LEAST(p_damage, v_victim.hp);
            v_kill := v_victim.hp > 0 AND v_actual = v_victim.hp;
        END IF;
        IF v_kill OR p_target_type = 'departure' THEN
            UPDATE public.players SET hp = 0, eliminated_at = COALESCE(eliminated_at, pg_catalog.date_trunc('milliseconds', v_at))
            WHERE id = v_victim.id RETURNING * INTO v_victim;
        ELSIF v_actual <> 0 OR v_healed <> 0 THEN
            UPDATE public.players SET hp = hp - v_actual + v_healed
            WHERE id = v_victim.id RETURNING * INTO v_victim;
        END IF;
    ELSIF p_target_type = 'capsule' AND p_victim_id IS NULL AND p_damage > 0
        AND p_target_entity_id ~ '^cap[0-9]{1,4}$' THEN
        v_actual := p_damage;
    ELSE
        RAISE EXCEPTION 'Invalid target';
    END IF;

    UPDATE public.players SET damage_dealt = damage_dealt + v_actual,
        kills = COALESCE(kills, 0) + CASE WHEN v_kill THEN 1 ELSE 0 END
    WHERE id = p_attacker_id RETURNING * INTO v_attacker;

    v_result := pg_catalog.jsonb_build_object(
        'event_id', p_event_id, 'success', true, 'duplicate', false, 'actual_damage', v_actual,
        'healed', v_healed, 'is_kill', v_kill, 'attacker_id', p_attacker_id, 'victim_id', p_victim_id,
        'eliminated_at', v_victim.eliminated_at,
        'attacker', pg_catalog.jsonb_build_object('id', v_attacker.id, 'hp', v_attacker.hp, 'max_hp', v_attacker.max_hp,
            'damage_dealt', v_attacker.damage_dealt, 'kills', v_attacker.kills, 'eliminated_at', v_attacker.eliminated_at),
        'victim', CASE WHEN p_victim_id IS NOT NULL THEN pg_catalog.jsonb_build_object(
            'id', v_victim.id, 'hp', v_victim.hp, 'max_hp', v_victim.max_hp, 'damage_dealt', v_victim.damage_dealt,
            'kills', v_victim.kills, 'eliminated_at', v_victim.eliminated_at) END
    );
    INSERT INTO public.combat_events(event_id, room_id, attacker_id, victim_id, target_type,
        target_entity_id, requested_damage, damage, is_kill, created_at, result)
    VALUES (p_event_id, p_room_id, p_attacker_id, p_victim_id, p_target_type,
        p_target_entity_id, p_damage, v_actual, v_kill, v_at, v_result);
    RETURN v_result;
END;
$$;

CREATE FUNCTION public.finalize_match(p_room_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms := public.scoring_lock_room(p_room_id, false);
    v_log public.match_logs%ROWTYPE;
    v_start timestamptz;
    v_finished timestamptz := pg_catalog.clock_timestamp();
    v_alive bigint;
    v_count bigint;
    v_winners uuid[];
    v_ranking jsonb;
BEGIN
    IF v_room.status = 'finished' THEN
        SELECT * INTO v_log FROM public.match_logs WHERE room_id = p_room_id;
        IF NOT FOUND THEN RETURN NULL; END IF;
        RETURN pg_catalog.to_jsonb(v_log);
    END IF;
    IF v_room.status <> 'playing' OR v_room.started_at IS NULL OR NOT pg_catalog.isfinite(v_room.started_at)
       OR v_room.started_at > v_finished THEN
        RAISE EXCEPTION 'Game is not playing or has an invalid start time';
    END IF;

    SELECT pg_catalog.min(combat_started_at), count(*), count(*) FILTER (WHERE eliminated_at IS NULL)
    INTO v_start, v_count, v_alive
    FROM public.players WHERE room_id = p_room_id AND combat_started_at IS NOT NULL;

    IF p_reason = 'TIME_UP' THEN
        IF v_finished < GREATEST(v_room.started_at, COALESCE(v_start, v_room.started_at)) + interval '5 minutes' THEN
            RAISE EXCEPTION 'Game deadline has not been reached' USING ERRCODE = 'PT409';
        END IF;
    ELSIF v_room.host_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Only the host may finish early';
    ELSIF p_reason = 'LAST_STANDING' AND v_count > 1 AND v_alive = 1 THEN
        NULL;
    ELSIF p_reason = 'ALL_OUT' AND v_count > 0 AND v_alive = 0 THEN
        NULL;
    ELSIF p_reason = 'HOST_TEST' THEN
        NULL; -- Preserve the existing host early-finish development permission.
    ELSE
        RAISE EXCEPTION 'Invalid match completion reason';
    END IF;

    -- Same ordering and competition ranks as game/rules.js for the official, stable ID order.
    -- The secondary survivor order only controls presentation, not shared ranks.
    WITH ranked AS (
        SELECT id, user_id, nickname, hp, max_hp, damage_dealt, COALESCE(kills, 0) AS kills, eliminated_at,
            rank() OVER (ORDER BY (eliminated_at IS NULL) DESC,
                CASE WHEN eliminated_at IS NULL THEN hp::numeric / max_hp END DESC NULLS LAST,
                CASE WHEN eliminated_at IS NULL THEN damage_dealt END DESC NULLS LAST,
                CASE WHEN eliminated_at IS NULL THEN COALESCE(kills, 0) END DESC NULLS LAST,
                eliminated_at DESC NULLS LAST,
                CASE WHEN eliminated_at IS NOT NULL THEN id END
            ) AS rank
        FROM public.players WHERE room_id = p_room_id AND combat_started_at = v_start
    )
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'rank', rank, 'player_id', id, 'user_id', user_id, 'nickname', nickname,
            'hp', hp, 'max_hp', max_hp, 'damage_dealt', damage_dealt, 'kills', kills, 'eliminated_at', eliminated_at
        ) ORDER BY rank, id), pg_catalog.array_agg(id ORDER BY id) FILTER (WHERE rank = 1)
    INTO v_ranking, v_winners FROM ranked;

    INSERT INTO public.match_logs(id, room_id, winner_id, result)
    VALUES (pg_catalog.gen_random_uuid(), p_room_id,
        CASE WHEN pg_catalog.cardinality(v_winners) = 1 THEN v_winners[1] END,
        pg_catalog.jsonb_build_object('reason', p_reason, 'finished_at', v_finished,
            'scoring_initialized', v_start IS NOT NULL, 'ranking', COALESCE(v_ranking, '[]'::jsonb)))
    RETURNING * INTO v_log;
    UPDATE public.rooms SET status = 'finished' WHERE id = p_room_id;
    RETURN pg_catalog.to_jsonb(v_log);
END;
$$;

-- Preserve the old signature and historical finished-room success behavior.
CREATE OR REPLACE FUNCTION public.finish_game(p_room_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms := public.scoring_lock_room(p_room_id, false);
BEGIN
    PERFORM public.finalize_match(p_room_id, CASE WHEN v_room.host_id = auth.uid() THEN 'HOST_TEST' ELSE 'TIME_UP' END);
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.scoring_lock_room(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION
    public.bind_combat_player(uuid), public.resolve_combat_player(uuid, text),
    public.initialize_combat(uuid, uuid[]), public.record_combat_hit(uuid, uuid, uuid, uuid, integer, text, text),
    public.finalize_match(uuid, text), public.finish_game(uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
    public.bind_combat_player(uuid), public.resolve_combat_player(uuid, text),
    public.initialize_combat(uuid, uuid[]), public.record_combat_hit(uuid, uuid, uuid, uuid, integer, text, text),
    public.finalize_match(uuid, text), public.finish_game(uuid)
TO authenticated;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_publication_tables
           WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'combat_events'
       ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.combat_events;
    END IF;
END;
$$;

COMMIT;
