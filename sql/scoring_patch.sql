-- Optional: run only if the deployed RPC is present but PostgREST still returns PGRST202.
SELECT to_regprocedure('public.bind_combat_player(uuid)') AS bind_combat_player;
NOTIFY pgrst, 'reload schema';
