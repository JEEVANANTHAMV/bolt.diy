# ---- build stage ----
FROM node:22-bookworm-slim AS build
WORKDIR /app

# CI-friendly env
ENV HUSKY=0
ENV CI=true

# Use pnpm
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

# Ensure git is available for build and runtime scripts
RUN apt-get update && apt-get install -y --no-install-recommends git \
  && rm -rf /var/lib/apt/lists/*

# Accept (optional) build-time public URL for Remix/Vite (Coolify can pass it)
ARG VITE_PUBLIC_APP_URL
ENV VITE_PUBLIC_APP_URL=${VITE_PUBLIC_APP_URL}

# Install deps efficiently
COPY package.json pnpm-lock.yaml* ./
RUN pnpm fetch

# Copy source and build
COPY . .
# install with dev deps (needed to build)
RUN pnpm install --offline --frozen-lockfile

# Build the Remix app (SSR + client)
RUN NODE_OPTIONS=--max-old-space-size=4096 pnpm run build

# Install the Forjinn gateway (Node auth/admin/proxy layer) and its native deps (better-sqlite3).
# build-essential is needed only if a prebuilt better-sqlite3 binary isn't available.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && cd forjinn-gateway && npm install --omit=dev --no-audit --no-fund \
  && cd .. && rm -rf /var/lib/apt/lists/*


# ---- production stage ----
# Based on the full build stage (not a pruned prod-deps): the Forjinn gateway spawns `wrangler`
# at runtime, and wrangler is a devDependency — pruning it would break the app.
FROM build AS forjinn-production
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5173
ENV HOST=0.0.0.0
# Gateway runs on PORT (public); the bolt app runs on this internal port behind the proxy.
ENV FORJINN_INTERNAL_PORT=5174
# SQLite store for users/sessions/metrics — mount a volume here to persist across restarts.
ENV FORJINN_DB_PATH=/app/forjinn-data/forjinn.db

# Non-sensitive build arguments
ARG VITE_LOG_LEVEL=debug
ARG DEFAULT_NUM_CTX

# Set non-sensitive environment variables
ENV WRANGLER_SEND_METRICS=false \
    VITE_LOG_LEVEL=${VITE_LOG_LEVEL} \
    DEFAULT_NUM_CTX=${DEFAULT_NUM_CTX} \
    RUNNING_IN_DOCKER=true

# Note: model endpoints, LDAP, and admin/session secrets are provided at runtime via
# docker run -e / docker-compose (see docker-compose.yaml and .env.example).

# Install curl for healthchecks
RUN apt-get update && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*

# Pre-configure wrangler to disable metrics
RUN mkdir -p /root/.config/.wrangler && \
    echo '{"enabled":false}' > /root/.config/.wrangler/metrics.json

# Writable directory for the SQLite store and make bindings script executable
RUN mkdir -p /app/forjinn-data && chmod +x /app/bindings.sh

EXPOSE 5173

# Healthcheck hits the gateway's unauthenticated endpoint (longer start period for wrangler cold start)
HEALTHCHECK --interval=10s --timeout=3s --start-period=25s --retries=12 \
  CMD curl -fsS http://localhost:5173/healthz || exit 1

# Start the Forjinn gateway, which spawns the bolt app (wrangler) and reverse-proxies to it.
CMD ["node", "forjinn-gateway/server.mjs"]


# ---- development stage ----
FROM build AS development

# Non-sensitive development arguments
ARG VITE_LOG_LEVEL=debug
ARG DEFAULT_NUM_CTX

# Set non-sensitive environment variables for development
ENV VITE_LOG_LEVEL=${VITE_LOG_LEVEL} \
    DEFAULT_NUM_CTX=${DEFAULT_NUM_CTX} \
    RUNNING_IN_DOCKER=true

# Note: API keys should be provided at runtime via docker run -e or docker-compose
# Example: docker run -e OPENAI_API_KEY=your_key_here ...

RUN mkdir -p /app/run
CMD ["pnpm", "run", "dev", "--host"]
