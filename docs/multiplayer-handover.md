# Multiplayer handover

## Architecture

Glitch Street is a static HTML, CSS, and JavaScript app. Supabase provides anonymous authentication, PostgreSQL storage, room RPCs, and Realtime Postgres Changes. Anonymous users in separate browser profiles get independent authenticated sessions.

- `js/supabase-client.js` creates the shared Supabase client from the configured project URL and publishable key.
- `js/game-app.js` (loaded by `index.html`) owns authentication, lobby membership, room and player subscriptions, and screen transitions. The original standalone lobby (`js/app.js`) was removed; `index.html` is now the single game entry.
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
- Proposed integration points include initializing and disposing a Three.js scene on screen transitions, and adapting validated AI-generated maps and items for the game runtime. Position synchronization, combat, winner calculation, and AI integration are future work.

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

Serve the repository root with Live Server and open `/` (`index.html`), for example `http://127.0.0.1:5500/`. `game.html` was renamed to `index.html`; the old lobby-only `index.html` and `js/app.js` were removed (they remain in git history at `ffa208f`). `demo.html` stays as the standalone practice / bot-test entry.

`js/game-app.js` uses the existing Supabase client and controls the lobby, shared countdown, and result screen. It calls `initializeGame({ container, roomId, roomCode, userId, nickname, isHost, mapData, startedAt })` once when the playing room snapshot supplies the shared map. `destroyGame()` cancels unfinished loading, detaches controls, and destroys the renderer when the room changes or finishes.

After `start_game`, `js/game-adapter.js` runs the full match flow with `GameSession`, `RoomUI`, `LocalServer` and `NetClient`: scene photo → hero select → item photo → countdown → match → result. The database host's tab runs `LocalServer`; every client connects with the room id through `net/RoomBus.js` (Supabase Realtime Broadcast, so different browsers and phones work). When the match ends, the host calls `finish_game` and every client shows the ranking. Because the photo and selection phases make a room last longer than five minutes, clients only call `finish_game` on their own as a safety net after 15 minutes.

### Shared map format

Integrated room creation stores `{ "template": "night_market", "seed": 20261205 }` in `rooms.map_data`. The adapter loads the existing `data/templates/night_market.json` SceneSpec, whose fields include `sceneId`, `sceneType`, `theme`, `buildings`, and `objects`. It passes that template and the shared seed to `generateWorld()`. The resulting WorldSpec contains `worldSize`, `objects`, `ground`, `regions`, and `spawnPoints` for `MazeEngine.loadMap()`. Older rooms with the lobby's `name`, `size`, and `spawn` placeholder use the same fixed template and seed. The placeholder lacks the WorldSpec fields and cannot be passed to the renderer directly.

### Next integration

- Use `MazeEngine.localState()`, `addPlayer({ remote: true })`, and `setRemoteState()` for pose replication. `net/protocol.js` and `NetClient` describe the existing message shapes and transport interface. Bind any future transport to authenticated Supabase room membership.
- The engine's server-authority mode emits `netHits` and `netEffect`; the existing `game/rules.js` helpers can be reused to validate damage, effects, and rankings in a trusted backend. Authoritative results could then be written to `match_logs`.
- A headless Chrome smoke test with two fixture identities verified lobby entry, matching maps, rendering, movement, combat controls, zoom, the shared countdown, and the result transition. The fixture delivered room updates locally.
- A live two-profile test with the configured Supabase project still needs to verify membership, room updates, shared countdown and finish permissions. Remote positioning, shared damage, scores, and winners are future work.

## Photo recognition and match rules (feature/camera-ai)

- **Recognition (B):** `ai/` holds B's browser modules copied unchanged from `b-camera-ai-v2` (see `ai/README.md`). `game/recognition.js` calls B's deployed Worker (`ai/config.js`): `/api/scene` for the scene photo (scene type + objects → one of our three map templates, at least two objects required) and `/api/weapon` for item photos (dominant colour → one of 8 elements). If the Worker is slow, offline or failing, recognition falls back to on-device colour analysis so the flow never blocks.
- **Items (A):** `data/items.json` maps the 8 elements (metal/wood/water/fire/earth/thunder/light/dark) to item V0.2, plus a fallback item. Effects are implemented in `net/LocalServer.js#_useItem`; damage modifiers (armour pierce, barrier) are in `game/rules.js#resolveDamage`. The light item is passive: it adds an item slot instead of using one.
- **Respawn and ranking (A):** HP 0 → down for `rules.respawn.delaySeconds`, then respawn at a random corner with protection; items are kept. Matches always run the full `matchSeconds` unless every other player leaves. Ranking: kills, then fewer deaths, then damage (`rules.ranking`).
- **Backend (C):** `net/protocol.js` lists every message, including the new `respawn` event and the `itemPhoto { element, objectLabel, weaponName, colors }` payload. `net/LocalServer.js` is the executable reference for the rules.
