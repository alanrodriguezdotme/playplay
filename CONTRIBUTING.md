# Contributing

This is a pnpm monorepo with three packages:

- `packages/shared` — types and constants shared between client and server.
- `packages/server` — Express + Socket.IO API, Prisma + SQLite, music scanner, Spotify integration.
- `packages/web` — React + Vite + TailwindCSS UI (patron, admin, and now-playing display).
- `packages/spotify-relay` — a single static HTML page used as the Spotify OAuth redirect target.

## Dev loop

```bash
pnpm install
pnpm dev       # server on :3001, Vite on :1738 with HMR + API proxy
```

Vite proxies `/api` and `/socket.io` to the server, so the Vite URL is the one you open during development.

## Production loop

`pnpm setup` is what end users run. As a developer you can also:

```bash
pnpm build     # builds shared, server, web
pnpm start     # node packages/server/dist/index.js — serves API + web on the same port
```

In production mode the server statically serves `packages/web/dist`, so there's only one port to think about.

## Docker

An alternative to the local `pnpm` toolchain — handy for testing the production image or running without a host Node install. It's the same app, just containerized; end-user docs are in the [README](README.md#run-with-docker-alternative). See [`Dockerfile`](Dockerfile) and [`docker-compose.yml`](docker-compose.yml).

```bash
cp .env.docker.example .env   # set JWT_SECRET at minimum
docker compose up --build -d
docker compose logs -f        # watch startup
```

Two-stage build: the build stage installs deps, runs `prisma generate`, and builds all three packages; the runtime stage runs [`docker-entrypoint.sh`](docker-entrypoint.sh), which applies migrations (`prisma migrate deploy`), optionally seeds first-run config from `PLAYPLAY_ANSWERS`, and starts the server.

A few non-obvious choices, so you don't undo them by accident:

- **pnpm is pinned to 9.x.** pnpm 10 gates dependency build scripts behind an approval step that doesn't honor the `onlyBuiltDependencies` allowlist here, so the install bails before Prisma/esbuild build. pnpm 9 runs them by default.
- **OpenSSL is installed in the build stage**, not just runtime. Prisma needs it present at `prisma generate` time to bake the correct query-engine target (`debian-openssl-3.0.x`); without it the engine defaults to `1.1.x` and every query fails at runtime even though the build "succeeds."
- **Host and container ports are kept equal** in compose. Spotify's OAuth flow encodes `PORT` into the callback state, so remapping (e.g. `8080:3001`) breaks the connect round-trip. Change `PORT` in `.env` to move both.

Config-only changes (`.env`) just need `docker compose up -d`; code or Dockerfile changes need `--build`.

## Database

SQLite via Prisma. Schema in [`packages/server/prisma/schema.prisma`](packages/server/prisma/schema.prisma).

```bash
pnpm -F @playplay/server db:migrate     # create a new migration during dev
pnpm -F @playplay/server db:studio      # browse the DB
pnpm -F @playplay/server db:reset       # nuke and re-apply migrations
```

The seed script is intentionally a no-op — first-run configuration is handled by the wizard ([`scripts/setup.mjs`](scripts/setup.mjs)) which calls [`packages/server/src/scripts/firstRun.ts`](packages/server/src/scripts/firstRun.ts).

## Secrets

Per-venue secrets (currently just Spotify credentials) are encrypted with AES-256-GCM using a key derived from `JWT_SECRET` via HKDF. See [`packages/server/src/lib/secrets.ts`](packages/server/src/lib/secrets.ts). Rotating `JWT_SECRET` invalidates stored secrets — the user has to re-enter Spotify credentials in the Admin UI.
