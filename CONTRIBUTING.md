# Contributing to Kogno

Thank you for your interest in contributing! This guide walks you through setting
up a local development environment and the conventions we follow.

## Table of contents

- [Development setup](#development-setup)
- [Project structure](#project-structure)
- [Conventions](#conventions)
- [Running tests](#running-tests)
- [Submitting a pull request](#submitting-a-pull-request)

---

## Development setup

### Prerequisites

- Node.js 22 (what CI and the Docker image use)
- npm (this project uses `package-lock.json` — do not use pnpm or yarn)
- PostgreSQL 16+ with the [pgvector](https://github.com/pgvector/pgvector) extension
  (or use the included Docker Compose stack — see below)

### Option A — with Docker (recommended)

```bash
git clone https://github.com/Draxo-io/kogno.git
cd kogno
cp .env.example .env
# Edit .env — set at minimum:
#   AUTH_SECRET          (openssl rand -base64 32)
#   INTERNAL_API_TOKEN   (openssl rand -hex 32)
#   SMTP_URL=console     (prints sign-in links to the server log)

docker compose up -d db    # start only the database
npm install
npm run migrate            # apply Prisma migrations
npm run dev                # Next.js dev server → http://localhost:3000
```

### Option B — bring your own Postgres

```bash
git clone https://github.com/Draxo-io/kogno.git
cd kogno
cp .env.example .env
# Set DATABASE_URL to your Postgres connection string
# Ensure pgvector is installed: CREATE EXTENSION IF NOT EXISTS vector;
npm install
npm run migrate
npm run dev
```

### Signing in

Kogno uses [Better Auth](https://www.better-auth.com/). You need one of:

- **Email link**: set `SMTP_URL`. For local work `SMTP_URL=console` prints the link to the server log.
- **Google OAuth**: create an OAuth 2.0 Web client in the [Google Cloud console](https://console.cloud.google.com/apis/credentials), add the redirect URI `http://localhost:3000/api/auth/callback/google` and the origin `http://localhost:3000`, then set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Google is also required for the Calendar, Contacts and Drive integrations.

`prisma/seed.ts` loads fictional demo data: `SEED_EMAIL=you@example.com npx prisma db seed`.

### MCP server (optional)

The local stdio server is in `mcp-server/`; the remote one (`mcp-server/src/http.ts`) is the `mcp` service in `docker-compose.yml`.

```bash
cd mcp-server
npm ci && npm run build
claude mcp add kogno \
  --env DATABASE_URL=postgresql://kogno:kogno@localhost:5432/kogno \
  --env WORKSPACE_ID=<your workspace id> \
  --env INTERNAL_API_URL=http://localhost:3000 \
  --env INTERNAL_API_TOKEN=<same as in .env> \
  -- node "$(pwd)/dist/index.js"
```

---

## Project structure

```
/
├── src/
│   ├── app/              # Next.js App Router (pages + API routes)
│   │   ├── api/          # REST API handlers
│   │   └── (app)/        # Authenticated page routes
│   ├── components/       # React components
│   ├── hooks/            # Client-side data hooks
│   ├── lib/              # Shared utilities (prisma, auth, embeddings, dedup…)
│   ├── server/           # Service layer shared by API routes and the MCP server
│   └── types/            # TypeScript types
├── prisma/
│   ├── schema.prisma     # Database schema
│   └── migrations/       # Migration history
├── mcp-server/
│   └── src/              # MCP server: server.ts (tools), index.ts (stdio), http.ts (remote)
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

---

## Conventions

### Code

- **TypeScript** everywhere. Avoid `any` — use `unknown` or proper types.
- **Prisma** for all DB access. Every query must filter by `workspaceId`. Missing this is a security bug.
- **Soft delete only** — never hard-delete rows; set `archivedAt` timestamp.
- **Journal logging** on every create / update / delete via `logJournalEntry()`.
- **Prisma client import**: `import { prisma } from "@/lib/prisma"` — never from `@prisma/client`.
- **Prisma types**: import from `@/generated/prisma` (e.g. `import type { Note } from "@/generated/prisma"`).
- Component files: `kebab-case.tsx`. Named exports: `PascalCase`.

### UI

- **Tailwind v4 CSS variable syntax**: always write `bg-[var(--accent)]`, **not** `bg-[--accent]`. The shorthand without `var()` silently produces no style in Tailwind v4.
- **shadcn/ui**: import components from `@/components/ui/…`.

### Forms and mutations

- **Double-submit prevention**: every form that triggers a create/update mutation must guard against double-clicks and network retries. Use a `useRef<boolean>` guard alongside a `useState` loading flag. See `src/components/notes/note-form-dialog.tsx` for the canonical example.
- API routes that create records should include a short server-side idempotency window (check for a near-identical recent record) as a second layer of defence.

### People / Contacts

Contact deduplication is enforced by `src/lib/people-dedup.ts`:

- **Same email → hard block**: always return the existing person, never create.
- **Same phone (digits only) → hard block**: same.
- **Similar name (Dice ≥ 0.80) → soft suggest**: the API returns HTTP 409 with matching candidates; the UI lets the user pick one or force-create.

When creating a contact from an email address, use `POST /api/people/lookup`, not `POST /api/people` — the lookup endpoint derives the name from the email prefix and populates the `email` field correctly.

### Git

- Branch naming: `feat/short-description`, `fix/short-description`, `chore/…`
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):
  ```
  feat: add recurring tasks to MCP server
  fix: prevent duplicate agenda on double-click
  chore: update Prisma to 7.5
  ```
- One logical change per commit.

### Database changes

- Always create a migration (`npm run migrate`) — never hand-edit the DB directly.
- Migrations must be backwards-compatible where possible.
- Add comments to new Prisma models explaining non-obvious fields.

---

## Running tests

```bash
npm test                              # unit tests (Vitest)
npx tsc --noEmit                      # type check
npm run lint                          # ESLint
cd mcp-server && npx tsc --noEmit -p .  # type check the MCP server
```

CI runs all of these, and applies every migration to an empty database to check that the schema and migrations match.

---

## Submitting a pull request

1. Fork the repo and create a branch from `main`.
2. Make your changes. `npx tsc --noEmit` and `npm test` must pass.
3. Open a PR with a clear description of **what** changed and **why**.
4. Link any related issue in the PR description.
5. A maintainer will review and merge.

### What makes a good PR?

- **Focused**: one feature or fix per PR.
- **Tested**: include a test if you're fixing a bug.
- **Documented**: update relevant comments / README / CLAUDE.md sections if needed.
- **Small**: prefer several small PRs over one large one.

---

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). For security problems, do not open a public issue: see [SECURITY.md](SECURITY.md).

Questions? Open a [GitHub Discussion](https://github.com/Draxo-io/kogno/discussions).
