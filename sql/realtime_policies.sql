BEGIN;

-- Authorization for the private game-movement:<rooms.id> Broadcast topics.
-- Restrictive policies also apply when another policy grants broad access.
-- Other Realtime topic namespaces retain their existing policies.
CREATE POLICY game_movement_member_read_guard
ON realtime.messages AS RESTRICTIVE FOR SELECT TO PUBLIC
USING (
    CASE WHEN COALESCE((SELECT realtime.topic()), topic, '') LIKE 'game-movement:%'
    THEN extension = 'broadcast' AND EXISTS (
        SELECT 1
        FROM public.players AS p
        WHERE p.user_id = (SELECT auth.uid())
          AND 'game-movement:' || p.room_id::text = COALESCE((SELECT realtime.topic()), realtime.messages.topic)
    )
    ELSE TRUE END
);

CREATE POLICY game_movement_member_write_guard
ON realtime.messages AS RESTRICTIVE FOR INSERT TO PUBLIC
WITH CHECK (
    CASE WHEN COALESCE((SELECT realtime.topic()), topic, '') LIKE 'game-movement:%'
    THEN extension = 'broadcast' AND EXISTS (
        SELECT 1
        FROM public.players AS p
        WHERE p.user_id = (SELECT auth.uid())
          AND 'game-movement:' || p.room_id::text = COALESCE((SELECT realtime.topic()), realtime.messages.topic)
    )
    ELSE TRUE END
);

-- A permissive policy is required in addition to the membership guards above.
CREATE POLICY game_movement_read
ON realtime.messages FOR SELECT TO authenticated
USING ((SELECT realtime.topic()) LIKE 'game-movement:%' AND extension = 'broadcast');

CREATE POLICY game_movement_write
ON realtime.messages FOR INSERT TO authenticated
WITH CHECK ((SELECT realtime.topic()) LIKE 'game-movement:%' AND extension = 'broadcast');

COMMIT;
