# Glitch Street — Architecture (one page)

## Three parts in one repo

| Part | Folders | What it is |
|---|---|---|
| **The game** (current focus) | `index.html`, `css/`, `js/`, `maze-engine.js`, `engine/`, `characters/`, `game/`, `systems/`, `net/`, `ui/`, `data/`, `assets/`, `vendor/three/` | Multiplayer third-person arena. Phone + PC. |
| **Photo / AI web app** (B) | `web/`, `shared/`, `mock/`, `dist/`, `worker/`, `resources/` | Photo → AI → maze page, and the Cloudflare API Worker. The game reuses `web/lib/image.js` and the Worker (`/api/weapon`, `/api/sketch`, `/api/propimage`). |
| **Teammates' backend** | `server/`, `sql/` | HP-sync server and database scripts (Supabase). See `docs/room-rpc-rollout.md` before deploying. |

## Game folders

```
js/            game-app.js     lobby: create/join room (Supabase), result screen
               game-adapter.js match wiring: loads engine, rules, systems; touch + keyboard controls
maze-engine.js 3D engine (three.js): render, quality tiers, players, punch FX, camera, collision
engine/        world-generator (3 districts joined), building/asset/ground factories
characters/    config (6 KayKit heroes), controller, animator, collider
game/          GameSession (match flow), rules, propTypes (elements), shops, photoAI, buildingRules
systems/       in-match features, each hooks into the engine's per-frame loop:
               PropSystem, BuildingSystem, CarSystem, ShopSystem, MiniMap, cameras, InputManager
net/           LocalServer (authoritative rules), NetClient, RoomBus (Supabase realtime), protocol
ui/            RoomUI (phase panels + HUD), CharacterSelect, KeyTutorial
data/          rules.json, items.json, templates/ (night_market, city, park), themes/
```

## The key idea: the host's browser is the server

- The host's tab runs `net/LocalServer.js`. It decides damage, deaths/respawn, props, cars, shops, countdown and results.
- Everyone else runs `GameSession` + `NetClient` and talks to it through Supabase realtime (`net/RoomBus.js`).
- Each player sends their own position (client-authoritative). The server checks distances, not paths.
- Consequences: **if the host leaves, the match ends**, and a determined cheater could bend movement rules. Rule changes only take effect when the **host's tab** is on the new version.

## Match flow

lobby → hero select → item photo (host takes up to 5 photos, 3 min; AI names/draws each, photo color = element) → countdown → match → result (play again / home).

## Deploy targets

| What | Command | URL |
|---|---|---|
| Game (static) | `npm run deploy:game` (builds `dist-game/` with `tools/build-game.js`) | `glitch-street-game.jw0211910.workers.dev` |
| API Worker | `npm run deploy:api` | `glitch-street-api.jw0211910.workers.dev` |
| Photo web app | `npm run deploy:web` | `glitch-street.jw0211910.workers.dev` |

`dist-game/` is build output (gitignored). `dist/` is checked in on purpose (the hackathon wants the built static files).

## Adding things

- A new in-match feature: add `systems/YourSystem.js` (hook `engine.frameHooks`, listen with `session.net.on(...)`), create it in `js/game-adapter.js` next to `CarSystem`/`ShopSystem`, and put the authoritative rules in `net/LocalServer.js`.
- New map: add a SceneSpec JSON under `data/templates/` and register it in `engine/world-generator.js` (`DEFAULT_TEMPLATES`) and `net/LocalServer.js` (the `order` list).
