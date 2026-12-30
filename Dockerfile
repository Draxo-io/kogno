# syntax=docker/dockerfile:1.7
# ───────────────────────────────────────────────────────────────
#  Kogno — production Dockerfile
#  Multi-stage build producing a small Next.js standalone image.
# ───────────────────────────────────────────────────────────────

# ── 1. Dependencies ──────────────────────────────────────────
FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --ignore-scripts

# ── 2. Build ─────────────────────────────────────────────────
# ── 2a. Source + Prisma client ───────────────────────────────
# Shared by the app build and the migrator. The migrator used to copy from
# the builder, so every deploy ran `next build` twice in parallel (the app's
# build args keep the caches apart) and ran a 3.7 GB VPS out of memory
# (22/10/2026: load 184, ssh dropped, deploy failed).
FROM node:22-alpine AS source
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Prisma needs to generate the client before Next builds.
RUN npx prisma generate

# ── 2b. Next build (the app only) ────────────────────────────
FROM source AS builder
# Browser-side values Next inlines at build time (Google Picker). Public by
# nature; passed as build args from .env by docker-compose.prod.yml.
ARG NEXT_PUBLIC_GOOGLE_APP_ID=""
ARG NEXT_PUBLIC_GOOGLE_API_KEY=""
ENV NEXT_PUBLIC_GOOGLE_APP_ID=$NEXT_PUBLIC_GOOGLE_APP_ID NEXT_PUBLIC_GOOGLE_API_KEY=$NEXT_PUBLIC_GOOGLE_API_KEY
# Skip the db push in package.json's build script during Docker build —
# migrations run via a separate `migrate` service at runtime.
RUN npx next build

# ── 3. Migrator ──────────────────────────────────────────────
# Keeps the full node_modules so the Prisma CLI has all its transitive
# dependencies. Used only by the one-shot `migrate` service, never served.
FROM node:22-alpine AS migrator
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY --from=source /app/node_modules ./node_modules
COPY --from=source /app/prisma ./prisma
COPY --from=source /app/package.json ./package.json
COPY --from=source /app/prisma.config.ts ./prisma.config.ts
# What prisma/seed.ts imports, for `npx prisma db seed` (demo data).
COPY --from=source /app/src/generated ./src/generated
COPY --from=source /app/src/lib/project-slug.ts ./src/lib/project-slug.ts
# What prisma/waitlist.ts imports (beta invites, L12).
COPY --from=source /app/src/lib/mailer.ts ./src/lib/mailer.ts
COPY --from=source /app/src/lib/app-url.ts ./src/lib/app-url.ts
CMD ["npx", "prisma", "migrate", "deploy"]

# ── 4. Runtime ───────────────────────────────────────────────
FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl && \
    addgroup -S nodejs && adduser -S nextjs -G nodejs

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Next standalone output + static assets + public dir.
# The generated Prisma client lives in src/generated/prisma and is already
# traced into .next/standalone by Next's output tracing.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

CMD ["node", "server.js"]
