-- Run only after every room client has migrated to the RPCs.
BEGIN;

REVOKE INSERT ON public.rooms, public.players FROM PUBLIC, anon, authenticated;
REVOKE INSERT (room_code, host_id, map_data) ON public.rooms FROM PUBLIC, anon, authenticated;
REVOKE INSERT (room_id, user_id, nickname) ON public.players FROM PUBLIC, anon, authenticated;

-- Catch additional column grants or grants inherited through another role.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM (VALUES ('anon'), ('authenticated')) AS roles(role_name)
        CROSS JOIN (VALUES ('public.rooms'), ('public.players')) AS tables(table_name)
        WHERE has_any_column_privilege(roles.role_name, tables.table_name, 'INSERT')
    ) THEN
        RAISE EXCEPTION 'Legacy INSERT is still granted; inspect column and inherited role grants';
    END IF;
END;
$$;

COMMIT;
