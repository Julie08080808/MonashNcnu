# Multiplayer handover

## Architecture

Glitch Street is a static HTML, CSS, and JavaScript app. Supabase provides anonymous authentication, PostgreSQL storage, room RPCs, and Realtime Postgres Changes. Anonymous users in separate browser profiles get independent authenticated sessions.

- `js/supabase-client.js` creates the shared Supabase client from the configured project URL and publishable key.
- `js/app.js` owns authentication, lobby membership, room and player subscriptions, the countdown, and screen transitions.
- `rooms` stores the room code, host, status, shared start time, and map data. `players` stores room membership and registered nicknames. `match_logs` exists in the database. The current lifecycle has no match-log writes.

## Lifecycle and integration points

| State | Current behavior |
| --- | --- |
| `waiting` | Players create or join a room. The host can start once at least two distinct players are registered. |
| `playing` | Clients receive the room status and count down five minutes from the database's `started_at`. The HUD shows placeholder HP and weapon values. |
| `finished` | Clients show the result screen after reading the database state or receiving its Realtime update. The screen shows the room code. |

- `start_game(p_room_id UUID) RETURNS TIMESTAMPTZ` checks the authenticated host, waiting state, and player count, then locks in the start time and transitions the room to playing.
- `finish_game(p_room_id UUID) RETURNS BOOLEAN` locks the room row and verifies authenticated membership. It allows the host to finish early and any member to finish at or after the server deadline. An authorized repeat call for a finished room returns true.
- The lobby uses `getAnonymousUser()`, `createRoom()`, `joinRoom()`, and `enterRoom()`. Synchronization uses `refreshPlayers()`, `subscribeToPlayers()`, `refreshRoom()`, `subscribeToRoom()`, and `handleRoomState()`.
- `startGame()` and `finishGame()` call the RPCs. `startCountdown()`, `stopCountdown()`, `showGameScreen()`, and `showResultScreen()` are lifecycle hooks within the app module.
- Proposed integration points include initializing and disposing a Three.js scene on screen transitions, and adapting validated AI-generated maps and items for the game runtime. Task 05 adds position synchronization. Authoritative combat, winner calculation, and AI integration are future work.

## Run and verify locally

1. Use the team's Supabase configuration with anonymous sign-in and Realtime enabled for `rooms` and `players`. For a new development project with the existing tables and access policies in place, apply `sql/start_game.sql` and then `sql/finish_game.sql` through the Supabase SQL Editor.
2. Serve the repo with an existing static server, for example `python -m http.server 8000`, and open `http://localhost:8000/`. Use the local runner at `/tests/test.html` when the ignored test files are available.
3. Use two different browser profiles, different browsers, or a regular session and a private session. Tabs in the same browser profile can share the same Supabase session. Test rejoining as the same user separately and verify that the registered nickname is retained and the player count stays the same.
4. In isolated test rooms, verify host-only Start and the two-player minimum, player-list refresh and recovery, synchronized game entry and countdown, local host test finish, guest early-finish rejection, automatic finish at zero, result-screen synchronization, and duplicate finish requests. Verify on a non-loopback host that the development button is hidden and a failed automatic finish offers a retry.

## Test status and limitations

The provided baseline was 21 passed, 0 failed, and 10 skipped. The local runner preserves those checks and adds four static cleanup checks. Its live Supabase checks require a configured project and an existing session. For Task 03-F, all 20 static checks and the mocked lifecycle scenarios passed offline. The five live integration checks and ten manual scenarios still require a live environment.

Countdown displays depend on the device clock. PostgreSQL enforces the finish deadline. Completion requires a request from a connected client, and the player list can be stale while Realtime is unavailable.

**Before production:** Review the server-side early host permission in `finish_game`. The development button appears only on `localhost` and `127.0.0.1`. An authenticated host who belongs to the room can still call the RPC directly before the deadline.

## Unified game entry

Serve the repository root with Live Server and open `/game.html`, for example `http://127.0.0.1:5500/game.html`. The original `index.html` lobby and `demo.html` arena remain tracked standalone entries. If local backups are needed, copy them to a separate locally ignored directory and leave the tracked files in place.

`js/game-app.js` uses the existing Supabase client and controls the lobby, shared countdown, and result screen. It calls `initializeGame({ container, roomId, roomCode, userId, nickname, isHost, mapData, startedAt })` once when the playing room snapshot supplies the shared map. `destroyGame()` cancels unfinished loading, detaches controls, and destroys the renderer when the room changes or finishes.

The arena uses the vendored Three.js build and `MazeEngine`. Its existing input manager handles movement, running, and jumps. The camera follows the player and accepts wheel or button zoom. The initial arena used local practice targets. Task 05 replaces them with the room’s player avatars. The integrated entry bypasses `RoomUI`, `GameSession`, and the standalone `LocalServer` and `NetClient` room flow.

### Shared map format

Integrated room creation stores `{ "template": "night_market", "seed": 20261205 }` in `rooms.map_data`. The adapter loads the existing `data/templates/night_market.json` SceneSpec, whose fields include `sceneId`, `sceneType`, `theme`, `buildings`, and `objects`. It passes that template and the shared seed to `generateWorld()`. The resulting WorldSpec contains `worldSize`, `objects`, `ground`, `regions`, and `spawnPoints` for `MazeEngine.loadMap()`. Older rooms with the lobby's `name`, `size`, and `spawn` placeholder use the same fixed template and seed. The placeholder lacks the WorldSpec fields and cannot be passed to the renderer directly.

### Next integration

- Use `MazeEngine.localState()`, `addPlayer({ remote: true })`, and `setRemoteState()` for pose replication. `net/protocol.js` and `NetClient` describe the existing message shapes and transport interface. Bind any future transport to authenticated Supabase room membership.
- The engine's server-authority mode emits `netHits` and `netEffect`; the existing `game/rules.js` helpers can be reused to validate damage, effects, and rankings in a trusted backend. Authoritative results could then be written to `match_logs`.
- A headless Chrome smoke test with two fixture identities verified lobby entry, matching maps, rendering, movement, combat controls, zoom, the shared countdown, and the result transition. The fixture delivered room updates locally.
- A live two-profile test with the configured Supabase project still needs to verify membership, room updates, shared countdown and finish permissions. Shared damage, scores, and winners are future work.

## Task 05 — Position synchronization

`game.html` reads a fresh Supabase roster after the room enters `playing` and freezes it for that match. It deduplicates by `players.user_id`, sorts IDs lexically, and uses that order for spawn positions and identity colors. Shared map spawn points are used first, then `spawnSlots()` finds separated, reachable alternatives. All players keep the existing gameplay configuration. The name and ring color identify each avatar. The integrated arena has no practice targets.

`js/multiplayer.js` uses the existing Supabase session and the private `game-movement:<rooms.id>` topic. A subscribed client sends its current pose immediately and at 10 Hz thereafter using the existing `{ p, yaw, g, s }` layout plus room, user, match start, and sequence fields. The engine interpolates remote avatars. Room and match state still arrive through Supabase Postgres Changes. Leaving the playing state tears down Broadcast and the renderer.

### Deployment and verification

1. In the target Supabase project's SQL Editor, inspect the existing Realtime and roster policies before applying [realtime_policies.sql](../sql/realtime_policies.sql). The roster policy must let a member read that room's roster, including their own row. Task 05 includes no remote migration or policy changes.
   ```sql
   SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
   FROM pg_policies
   WHERE (schemaname, tablename) IN (('realtime', 'messages'), ('public', 'players'), ('public', 'rooms'));
   ```
2. Keep the project's current Realtime settings for Lobby compatibility. The room and roster use the original Postgres Changes channel configuration. Only movement uses a private channel, with no public fallback. A project-wide private-only setting needs a separate Lobby migration. See the [Supabase Realtime Authorization guide](https://supabase.com/docs/guides/realtime/authorization).
3. Open `game.html` on two devices or independent browser profiles. Create and join a dedicated room, start it, and check distinct spawn points and matching name tags and colors. Move, turn, and jump in each direction. Disconnect one client temporarily and confirm movement recovers when it reconnects. Finish the room and confirm both clients leave the arena and stop publishing.
4. With a third authenticated session outside the room, verify that its private subscription is denied or cannot read or send Broadcast. Also test two active rooms for isolation. Use a development project for access tests.

Local verification used two Chrome tabs with a localhost Supabase fixture. Both tabs rendered the same spawn and color assignments, each controlled its own avatar, and both rendered the other avatar moving. Both removed the renderer on finish. Offline checks also covered packet rejection, reconnect, and cancellation during the roster fetch. Hosted Supabase and RLS still require the checks above.

Broadcast is a visual synchronization channel. The private policy checks room membership and does not authenticate the claimed sender within an individual pose payload. Room members must use independent authenticated sessions. In-match joins, authoritative combat, scoring, and winner calculation are outside this slice.
