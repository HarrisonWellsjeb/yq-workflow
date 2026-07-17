# ── Stage 1: base image with chromium for puppeteer ──────────────────────
FROM node:20-slim AS base
RUN sed -i 's|deb.debian.org|mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list.d/debian.sources 2>/dev/null; \
    sed -i 's|deb.debian.org|mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list 2>/dev/null; \
    apt-get update && apt-get install -y \
    chromium \
    fonts-noto-cjk \
    python3 \
    make \
    g++ \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV PUPPETEER_SKIP_DOWNLOAD=true

# ── Stage 2: install all dependencies ────────────────────────────────────
FROM base AS deps
WORKDIR /app
RUN corepack enable pnpm
# Copy lockfile + workspace manifests first for better layer caching
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/e2e-platform/package.json apps/e2e-platform/
RUN npm config set registry https://registry.npmmirror.com && \
    pnpm install --frozen-lockfile --filter @yq-workflow/e2e-platform...

# ── Stage 3: build ────────────────────────────────────────────────────────
FROM deps AS build
WORKDIR /app
COPY . .
RUN pnpm --filter @yq-workflow/e2e-platform run build

# ── Stage 4: production runtime ───────────────────────────────────────────
# pnpm stores real packages in root `node_modules/.pnpm` and symlinks them
# into each workspace package's `node_modules`.  We copy:
#   • root node_modules  — the `.pnpm` store that symlinks point to
#   • app node_modules   — the symlink layer for e2e-platform
#   • dist/              — compiled server + web assets
# devDependencies (vite, typescript, …) remain in the store but are never
# loaded at runtime; keeping them avoids fragile `--prod` re-install issues
# with native modules such as better-sqlite3.
FROM base AS prod
WORKDIR /app/apps/e2e-platform
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/apps/e2e-platform/node_modules /app/apps/e2e-platform/node_modules
COPY --from=build /app/apps/e2e-platform/package.json /app/apps/e2e-platform/package.json
COPY --from=build /app/apps/e2e-platform/dist /app/apps/e2e-platform/dist

VOLUME ["/app/apps/e2e-platform/data"]
EXPOSE 3001
CMD ["node", "dist/server/index.js"]
