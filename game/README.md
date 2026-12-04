# Starlane Salvage

A small 2D space-exploration game for the make.fun bounty. You fly a salvager
through a procedurally generated galaxy, scooping ore out of deep space and
banking it at ringed trade docks while dodging (or bouncing off) asteroids and
trying not to cook yourself on a star.

## Run

No build step and no dependencies.

    mkdir -p out && node main.ts          # writes out/dossier.json (the entry manifest)

The game itself is static. Serve the repo root and open the game page:

    python3 -m http.server 8080
    # then visit http://localhost:8080/game/index.html

Pick a reproducible galaxy with a seed:

    http://localhost:8080/game/index.html?seed=whatever-words-you-like

The PRNG is mulberry32 seeded through FNV-1a, so the same seed always yields the
same systems, planets, orbits and asteroid fields.

## Controls

| Key | Action |
| --- | --- |
| W A S D or arrow keys | Thrust (inertial — you drift; diagonals are normalized) |
| Space | Undock from a dock you are parked at |
| R | Respawn at the origin with a full hull |

Docking: approach a planet that has a ring, slowly (under 90 px/s), and you dock
automatically. Docking banks `cargo * 25` points and repairs the hull to full.

## Rules of the void

- Green ore nodes are worth 1–3 units; each unit banks for 25 points.
- Asteroids cost 14 hull and bounce you off with reflected velocity.
- Stars burn continuously while you are touching them — you cannot land on one.
- Hull 0 respawns you (score and cargo are kept; the run continues).

## Files

    main.ts              Node entrypoint: walks game/, writes out/dossier.json
    game/index.html      Page shell: canvas, HUD elements, module script tag
    game/src/world.js    Seeded RNG + procedural galaxy (systems, planets, fields, ore)
    game/src/main.js     Game loop: input, physics, collision, camera, HUD, minimap

Everything under `game/` is the shipped artifact; `main.ts` and `out/` are the
build/entry plumbing and are not part of the game itself.

## Verify

    node --check game/src/world.js game/src/main.js   # syntax check both modules
    mkdir -p out && node main.ts && cat out/dossier.json

The game has no analytics, no accounts, no network calls and no stored data. It
loads two local ES modules and nothing else, so it runs offline once the page is
served.
