-- Read only. Run in the Supabase SQL Editor before deploying the RPCs.
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN ('rooms', 'players')
ORDER BY table_name, ordinal_position;

SELECT c.conrelid::regclass AS table_name, c.conname,
       pg_get_constraintdef(c.oid) AS definition, c.convalidated
FROM pg_constraint AS c
WHERE c.conrelid IN (to_regclass('public.rooms'), to_regclass('public.players'))
ORDER BY 1, 2;

SELECT i.indrelid::regclass AS table_name, pg_get_indexdef(i.indexrelid) AS definition,
       i.indisvalid, i.indisready, i.indimmediate
FROM pg_index AS i
WHERE i.indrelid IN (to_regclass('public.rooms'), to_regclass('public.players'))
ORDER BY 1, 2;

SELECT room_code, count(*) FROM public.rooms
GROUP BY room_code HAVING count(*) > 1 OR room_code IS NULL;

SELECT room_id, user_id, count(*) FROM public.players
GROUP BY room_id, user_id HAVING count(*) > 1 OR room_id IS NULL OR user_id IS NULL;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('rooms', 'players')
ORDER BY tablename, policyname;

SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public' AND table_name IN ('rooms', 'players')
ORDER BY table_name, grantee, privilege_type;

SELECT table_name, column_name, grantee, privilege_type
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND table_name IN ('rooms', 'players') AND privilege_type = 'INSERT'
ORDER BY table_name, column_name, grantee;

SELECT p.oid::regprocedure AS signature, pg_get_userbyid(p.proowner) AS owner,
       p.proacl, pg_get_functiondef(p.oid) AS definition
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('create_room', 'join_room', 'start_game', 'finish_game', 'scoring_lock_room', 'finalize_match')
ORDER BY 1;
