# syntax=docker/dockerfile:1

# ---- build stage ----
FROM node:22-bookworm-slim AS build
# Pin pnpm 9 (matches the repo's lockfileVersion 9.0). pnpm 10 gates dependency
# build scripts behind an interactive approval that doesn't honor the
# pnpm-workspace.yaml allowlist here, so the install bails refusing to build
# Prisma/esbuild. pnpm 9 runs those build scripts by default — no gate.
# openssl must be present BEFORE `prisma generate` so Prisma bakes the engine
# for the right target (debian-openssl-3.0.x). Without it, it defaults to
# 1.1.x and every query fails at runtime.
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate \
  && apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm -F @playplay/server exec prisma generate
RUN pnpm run build

# ---- runtime stage ----
FROM node:22-bookworm-slim AS runtime
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate \
  && apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Copy the whole built workspace from the build stage. This keeps pnpm's
# symlinked workspace packages and Prisma's generated client + engine binary
# intact, which is fiddly to prune by hand. Image is bigger than a minimal
# runtime, but for a self-hosted local app that's a fine trade.
COPY --from=build /app /app
# Normalize line endings (in case the repo was checked out on Windows) and
# make the entrypoint executable.
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh
ENV NODE_ENV=production
ENV DATABASE_URL="file:/data/playplay.db"
ENV MUSIC_LIBRARY_PATH="/music"
ENV PORT=3001
EXPOSE 3001
ENTRYPOINT ["/app/docker-entrypoint.sh"]
