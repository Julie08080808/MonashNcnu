BEGIN;

-- Keep the legacy event types. NPCs have no public.players row, so a bot hit
-- uses the victim FK and stores the real bot ID in target_entity_id.
DO $$
DECLARE v_constraint name; v_expression text;
BEGIN
    SELECT conname, pg_catalog.pg_get_expr(conbin, conrelid) INTO v_constraint, v_expression
    FROM pg_catalog.pg_constraint WHERE conrelid = 'public.combat_events'::regclass
      AND contype = 'c' AND pg_catalog.pg_get_expr(conbin, conrelid) LIKE '%departure%';
    IF NOT FOUND THEN RAISE EXCEPTION 'Expected deployed combat_events target constraint'; END IF;
    IF v_expression NOT LIKE '%cloudflare_bot%' THEN
        EXECUTE pg_catalog.format('ALTER TABLE public.combat_events DROP CONSTRAINT %I', v_constraint);
        EXECUTE pg_catalog.format($check$ALTER TABLE public.combat_events ADD CONSTRAINT %I CHECK ((%s) OR (
            target_type = 'cloudflare_bot' AND attacker_id = victim_id AND victim_id IS NOT NULL
            AND target_entity_id IS NOT NULL AND target_entity_id ~ '^bot_[0-9]{1,8}$' AND requested_damage > 0
            AND NOT is_kill))$check$, v_constraint, v_expression);
    END IF;
END;
$$;

-- A room is owned by Cloudflare once its official roster is marked. Keep
-- legacy host RPCs callable for legacy rooms, but block their writes here.
CREATE OR REPLACE FUNCTION public.cloudflare_guard_hp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' AND EXISTS (
        SELECT 1 FROM public.players p WHERE p.room_id = OLD.room_id
          AND p.combat_client_id LIKE 'cloudflare:%'
    ) THEN
        RAISE EXCEPTION 'This room uses Cloudflare HP authority' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cloudflare_hp_authority ON public.players;
CREATE TRIGGER cloudflare_hp_authority
BEFORE UPDATE OF hp, max_hp, damage_dealt, kills, eliminated_at, combat_client_id, combat_started_at ON public.players
FOR EACH ROW EXECUTE FUNCTION public.cloudflare_guard_hp();
REVOKE ALL ON FUNCTION public.cloudflare_guard_hp() FROM PUBLIC, anon, authenticated;

-- Legacy finish_game/finalize_match may close a regular room at any time the
-- old rules allow. Cloudflare rooms must first drain and seal their HP queue.
CREATE OR REPLACE FUNCTION public.cloudflare_guard_finish()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NEW.status = 'finished' AND OLD.status IS DISTINCT FROM NEW.status AND EXISTS (
        SELECT 1 FROM public.players p WHERE p.room_id = OLD.id
          AND p.combat_client_id LIKE 'cloudflare:%' AND p.combat_client_id NOT LIKE 'cloudflare:sealed:%'
    ) THEN
        RAISE EXCEPTION 'Cloudflare HP queue has not been sealed' USING ERRCODE = 'PT409';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cloudflare_hp_finish_guard ON public.rooms;
CREATE TRIGGER cloudflare_hp_finish_guard BEFORE UPDATE OF status ON public.rooms
FOR EACH ROW EXECUTE FUNCTION public.cloudflare_guard_finish();
REVOKE ALL ON FUNCTION public.cloudflare_guard_finish() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cloudflare_seal_hp(p_room_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room public.rooms%ROWTYPE;
BEGIN
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND OR v_room.status NOT IN ('playing', 'finished') OR NOT EXISTS (
        SELECT 1 FROM public.players WHERE room_id = p_room_id
          AND combat_client_id LIKE 'cloudflare:%' AND combat_started_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Cloudflare combat was not initialized';
    END IF;
    UPDATE public.players SET combat_client_id = 'cloudflare:sealed:' || id::text
    WHERE room_id = p_room_id AND combat_client_id LIKE 'cloudflare:%'
      AND combat_client_id NOT LIKE 'cloudflare:sealed:%';
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.cloudflare_seal_hp(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cloudflare_seal_hp(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cloudflare_initialize_hp(p_room_id uuid, p_player_ids uuid[], p_hp integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms%ROWTYPE;
    v_started timestamptz;
    v_requested uuid[];
    v_existing uuid[];
BEGIN
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND OR v_room.status IS DISTINCT FROM 'playing' THEN RAISE EXCEPTION 'Room is not playing'; END IF;
    IF COALESCE(pg_catalog.cardinality(p_player_ids), 0) NOT BETWEEN 1 AND 6 OR p_hp IS NULL OR p_hp NOT BETWEEN 1 AND 1000
       OR (SELECT count(*) FROM public.players WHERE room_id = p_room_id AND id = ANY(p_player_ids)) <> pg_catalog.cardinality(p_player_ids) THEN
        RAISE EXCEPTION 'Invalid Cloudflare roster';
    END IF;
    IF EXISTS (SELECT 1 FROM public.players WHERE room_id = p_room_id AND combat_started_at IS NOT NULL
               AND COALESCE(combat_client_id, '') NOT LIKE 'cloudflare:%') THEN
        RAISE EXCEPTION 'Room is already initialized by a different authority';
    END IF;
    SELECT pg_catalog.array_agg(id ORDER BY id), pg_catalog.min(combat_started_at)
    INTO v_existing, v_started FROM public.players WHERE room_id = p_room_id
        AND combat_client_id LIKE 'cloudflare:%' AND combat_started_at IS NOT NULL;
    SELECT pg_catalog.array_agg(id ORDER BY id) INTO v_requested FROM pg_catalog.unnest(p_player_ids) AS t(id);
    IF v_started IS NULL THEN
        v_started := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
        UPDATE public.players SET hp = p_hp, max_hp = p_hp, eliminated_at = NULL,
            combat_started_at = v_started, combat_client_id = 'cloudflare:' || id::text
        WHERE room_id = p_room_id AND id = ANY(p_player_ids);
    ELSIF v_existing IS DISTINCT FROM v_requested THEN
        RAISE EXCEPTION 'Cloudflare roster is locked';
    END IF;
    RETURN pg_catalog.jsonb_build_object('started_at', v_started, 'sealed', EXISTS (
        SELECT 1 FROM public.players WHERE room_id = p_room_id AND combat_client_id LIKE 'cloudflare:sealed:%'
    ), 'players', (
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', p.id, 'hp', p.hp, 'max_hp', p.max_hp,
            'eliminated_at', p.eliminated_at, 'last_kind', (
                SELECT e.result->>'kind' FROM public.combat_events e
                WHERE e.room_id = p_room_id AND e.victim_id = p.id AND e.result->>'source' = 'cloudflare'
                ORDER BY e.created_at DESC, e.event_id DESC LIMIT 1
            )) ORDER BY p.id)
        FROM public.players p WHERE p.room_id = p_room_id AND p.id = ANY(p_player_ids)
    ));
END;
$$;

CREATE OR REPLACE FUNCTION public.cloudflare_change_hp(
    p_room_id uuid, p_event_id uuid, p_attacker_id uuid, p_victim_id uuid,
    p_kind text, p_amount integer, p_bot_id text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_room public.rooms%ROWTYPE;
    v_victim public.players%ROWTYPE;
    v_event public.combat_events%ROWTYPE;
    v_now timestamptz;
    v_type text;
    v_requested integer := p_amount;
    v_actor uuid := COALESCE(p_attacker_id, p_victim_id);
    v_hp integer;
    v_damage integer := 0;
    v_kill boolean := false;
    v_result jsonb;
BEGIN
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
    IF p_event_id IS NULL OR p_victim_id IS NULL OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 1000
       OR p_kind IS NULL OR p_kind NOT IN ('damage', 'bot_damage', 'heal', 'respawn', 'departure')
       OR (p_kind IN ('damage', 'bot_damage', 'heal') AND p_amount = 0)
       OR (p_kind IN ('respawn', 'departure') AND p_amount <> 0)
       OR (p_kind = 'damage' AND (p_attacker_id IS NULL OR p_attacker_id = p_victim_id))
       OR (p_kind <> 'damage' AND p_attacker_id IS NOT NULL)
       OR (p_kind = 'bot_damage' AND (p_bot_id IS NULL OR p_bot_id !~ '^bot_[0-9]{1,8}$'))
       OR (p_kind <> 'bot_damage' AND p_bot_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Invalid HP event';
    END IF;

    SELECT * INTO v_event FROM public.combat_events WHERE event_id = p_event_id;
    IF FOUND THEN
        IF v_event.result->>'source' IS DISTINCT FROM 'cloudflare' OR v_event.room_id IS DISTINCT FROM p_room_id
           OR v_event.attacker_id IS DISTINCT FROM v_actor OR v_event.victim_id IS DISTINCT FROM p_victim_id
           OR v_event.result->>'kind' IS DISTINCT FROM p_kind OR (v_event.result->>'requested')::integer IS DISTINCT FROM p_amount
           OR v_event.target_entity_id IS DISTINCT FROM p_bot_id THEN
            RAISE EXCEPTION 'HP event ID already used for a different operation';
        END IF;
        SELECT * INTO STRICT v_victim FROM public.players WHERE id = p_victim_id AND room_id = p_room_id;
        RETURN v_event.result || pg_catalog.jsonb_build_object('duplicate', true,
            'hp', v_victim.hp, 'max_hp', v_victim.max_hp, 'eliminated_at', v_victim.eliminated_at);
    END IF;

    IF v_room.status IS DISTINCT FROM 'playing' THEN RAISE EXCEPTION 'Room is not playing'; END IF;
    IF EXISTS (SELECT 1 FROM public.players WHERE room_id = p_room_id
        AND combat_client_id LIKE 'cloudflare:sealed:%') THEN
        RAISE EXCEPTION 'Cloudflare HP queue is sealed' USING ERRCODE = 'PT409';
    END IF;
    SELECT * INTO v_victim FROM public.players WHERE room_id = p_room_id AND id = p_victim_id
        AND combat_client_id LIKE 'cloudflare:%' AND combat_started_at IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Victim is outside the Cloudflare roster'; END IF;
    IF p_attacker_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.players WHERE id = p_attacker_id
        AND room_id = p_room_id AND combat_client_id LIKE 'cloudflare:%'
        AND combat_started_at = v_victim.combat_started_at AND hp > 0) THEN
        RAISE EXCEPTION 'Attacker is outside the active Cloudflare roster';
    END IF;

    v_now := pg_catalog.clock_timestamp();
    v_hp := v_victim.hp;
    IF p_kind IN ('damage', 'bot_damage') THEN
        v_type := CASE WHEN p_kind = 'damage' THEN 'player' ELSE 'cloudflare_bot' END;
        v_damage := LEAST(v_hp, p_amount);
        v_hp := v_hp - v_damage;
        v_kill := p_kind = 'damage' AND v_damage > 0 AND v_hp = 0;
    ELSIF p_kind = 'heal' THEN
        v_type := 'heal';
        IF v_hp > 0 THEN v_hp := LEAST(v_victim.max_hp, v_hp + p_amount); END IF;
    ELSIF p_kind = 'respawn' THEN
        v_type := 'heal';
        v_requested := v_victim.max_hp;
        IF v_hp = 0 AND v_victim.eliminated_at IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.combat_events e WHERE e.room_id = p_room_id AND e.victim_id = p_victim_id
                AND e.target_type = 'departure' AND e.created_at >= v_victim.eliminated_at
        ) THEN v_hp := v_victim.max_hp; END IF;
    ELSE
        v_type := 'departure';
        v_hp := 0;
    END IF;

    UPDATE public.players SET hp = v_hp, eliminated_at = CASE
        WHEN p_kind = 'departure' OR (v_damage > 0 AND v_hp = 0) THEN v_now
        WHEN v_hp > 0 THEN NULL ELSE eliminated_at END
    WHERE id = p_victim_id RETURNING * INTO v_victim;
    v_result := pg_catalog.jsonb_build_object('source', 'cloudflare', 'kind', p_kind,
        'requested', p_amount, 'duplicate', false, 'hp', v_hp, 'max_hp', v_victim.max_hp,
        'damage', v_damage, 'eliminated_at', v_victim.eliminated_at);
    INSERT INTO public.combat_events (event_id, room_id, attacker_id, victim_id, target_type, target_entity_id,
        requested_damage, damage, is_kill, created_at, result)
    VALUES (p_event_id, p_room_id, v_actor, p_victim_id, v_type, p_bot_id, v_requested, v_damage, v_kill, v_now, v_result);
    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.cloudflare_initialize_hp(uuid, uuid[], integer),
    public.cloudflare_change_hp(uuid, uuid, uuid, uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cloudflare_initialize_hp(uuid, uuid[], integer),
    public.cloudflare_change_hp(uuid, uuid, uuid, uuid, text, integer, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
