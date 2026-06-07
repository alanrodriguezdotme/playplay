#!/bin/sh
set -e

cd /app/packages/server

echo "[playplay] Applying database migrations..."
pnpm exec prisma migrate deploy

# Seed the venue + admin once, on first boot only. The marker lives on the
# persistent /data volume so restarts don't clobber a password you may have
# changed later via the Admin UI / reset-password.
MARKER=/data/.playplay-seeded
if [ ! -f "$MARKER" ]; then
  if [ -n "$PLAYPLAY_ANSWERS" ]; then
    echo "[playplay] First boot: seeding venue + admin from PLAYPLAY_ANSWERS..."
    node dist/scripts/firstRun.js
    touch "$MARKER"
  else
    echo "[playplay] No PLAYPLAY_ANSWERS set; skipping seed. Configure at /admin after startup."
  fi
fi

cd /app
echo "[playplay] Starting server..."
exec node packages/server/dist/index.js
