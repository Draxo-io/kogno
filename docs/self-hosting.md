# Self-hosting Kogno

This guide covers running Kogno on a server you control, behind HTTPS. For a quick local try-out, the Quick start in the [README](../README.md) is enough.

## Requirements

- A Linux server (or any host) with Docker and Docker Compose v2.
- About 2 GB of RAM is comfortable for the app, MCP server and database together. This is a rough guide, not a measured figure.
- A domain name pointing at the server, for example `kogno.example.com`.
- A reverse proxy that terminates HTTPS. claude.ai only connects to remote MCP servers over HTTPS.
- A way to sign in: an SMTP account for email links, a Google OAuth client, or both.

The stack has four containers: `db` (Postgres with pgvector), `migrate` (one-shot, applies migrations), `app` (Next.js on port 3000) and `mcp` (remote MCP server on port 3200).

## Choose a compose file

The repository has two:

- `docker-compose.yml`: for local use. It publishes the app on `3000`, the MCP server on `3200` and Postgres on `127.0.0.1:5432`, and derives `DATABASE_URL` from `KOGNO_DB_PASSWORD`.
- `docker-compose.prod.yml`: for servers. It publishes nothing to the network: the app is on `127.0.0.1:3100`, the MCP server on `127.0.0.1:3200` and Postgres is not published. It needs `KOGNO_DB_PASSWORD`, `MIGRATE_DATABASE_URL` and `DATABASE_URL` in `.env`.

Use the second for production:

```bash
git clone https://github.com/Draxo-io/kogno.git
cd kogno
cp .env.example .env
```

## Environment for production

Edit `.env`. With `docker-compose.prod.yml` set at least:

```bash
KOGNO_DB_PASSWORD=<long random password>
DATABASE_URL=postgresql://kogno:<same password>@db:5432/kogno
MIGRATE_DATABASE_URL=postgresql://kogno:<same password>@db:5432/kogno

AUTH_SECRET=<openssl rand -base64 32>
INTERNAL_API_TOKEN=<openssl rand -hex 32>
CRON_SECRET=<openssl rand -hex 32>

AUTH_URL=https://kogno.example.com
APP_URL=https://kogno.example.com
MCP_PUBLIC_URL=https://kogno.example.com

ALLOWED_EMAILS=owner@example.com
```

If the password contains characters such as `@` or `/`, URL-encode it in the connection strings. The shortest path is a password made of letters and digits.

`NEXT_PUBLIC_GOOGLE_API_KEY` and `NEXT_PUBLIC_GOOGLE_APP_ID` are passed to the build as build arguments. If you change them, rebuild the `app` image.

Everything else in `.env.example` is optional and is described in the README.

## Reverse proxy

Run any proxy that can terminate TLS on the host. The routes are:

| Path | Goes to |
|---|---|
| `/mcp`, `/authorize`, `/token`, `/register`, `/revoke`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/mcp` | MCP service, `127.0.0.1:3200` |
| everything else (including `/oauth/consent`) | app, `127.0.0.1:3100` |

The OAuth paths above come from the MCP SDK's auth router; the consent page itself is part of the app.

### Caddy

```caddyfile
kogno.example.com {
    @mcp path /mcp /authorize /token /register /revoke /.well-known/oauth-authorization-server /.well-known/oauth-protected-resource/*
    reverse_proxy @mcp 127.0.0.1:3200
    reverse_proxy 127.0.0.1:3100
}
```

Caddy obtains and renews the certificate on its own.

### nginx

```nginx
server {
    listen 443 ssl;
    server_name kogno.example.com;

    ssl_certificate     /etc/letsencrypt/live/kogno.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/kogno.example.com/privkey.pem;

    location ~ ^/(mcp|authorize|token|register|revoke|\.well-known/oauth-authorization-server|\.well-known/oauth-protected-resource) {
        proxy_pass http://127.0.0.1:3200;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Issue the certificate with certbot or your usual tool. The MCP server trusts one proxy hop for `X-Forwarded-For`, so keep a single proxy in front of it.

## Start

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f app
```

To avoid typing `-f` each time, set `COMPOSE_FILE=docker-compose.prod.yml` in `.env`.

## Sign-in

You need at least one method.

### Email link

Set `SMTP_URL` to a nodemailer URL, for example `smtps://user:password@smtp.example.com:465`, and optionally `MAIL_FROM`. The login page then offers "email me a sign-in link". Links last 15 minutes. `SMTP_URL=console` only logs the link to the app's output, which is fine for a first test but not for a server others use.

### Google

1. Create an OAuth client (type Web application) in the Google Cloud console.
2. Authorised redirect URI: `https://kogno.example.com/api/auth/callback/google` (that is `${AUTH_URL}/api/auth/callback/google`).
3. Authorised JavaScript origin: `https://kogno.example.com`.
4. Put the client ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. For the integrations, enable the People, Drive and Calendar APIs in the same project. Sign-in itself asks only for identity scopes; each integration asks for its extra scopes when you turn it on.

Without Google there is no Google sign-in, Calendar, Contacts or Drive, and the Drive backup cron does nothing useful.

### Close the instance

`ALLOWED_EMAILS` is a comma-separated list. Only those addresses can sign up or sign in, and removing an address blocks that user's next sign-in. Empty means anyone who can reach the page can create an account, so set it on any public instance.

`FEATURE_WAITLIST_ACCESS=true` closes the instance to everyone except `ALLOWED_EMAILS` and waitlist entries you invite (the landing page's waitlist form fills the list when `FEATURE_PUBLIC_SITE` and `FEATURE_CLOUD_PLANS` are on). Manage the list with `npx tsx prisma/waitlist.ts list`, `invite <email>` (emails the invitation when `SMTP_URL` is set) and `revoke <email>`; in Docker, run it in the migrator image. The MCP server applies the same rule to its tokens.

## Migrations

You do not run migrations by hand. The `migrate` service runs `prisma migrate deploy` and exits, and the `app` service waits for it to finish successfully. The migrations create the `vector` extension, so the database image must include pgvector (the compose files use `pgvector/pgvector:pg17`).

To run it manually: `docker compose -f docker-compose.prod.yml run --rm migrate`.

## Demo data

To fill an account with fictional data (optional):

```bash
# SEED_EMAIL=you@example.com in .env
docker compose -f docker-compose.prod.yml run --rm migrate npx prisma db seed
```

It only adds rows and does nothing if the workspace already has content, unless `SEED_FORCE=1` is set. The seed script notes that, for a user it creates, the first sign-in should be with Google using that verified address, and the address must pass `ALLOWED_EMAILS`.

## Backups

Everything lives in the Postgres volume. Dump it regularly:

```bash
docker compose -f docker-compose.prod.yml exec -T db \
  pg_dump -U kogno -d kogno --format=custom > kogno-$(date +%F).dump
```

Restore into an empty database:

```bash
docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U kogno -d kogno --clean --if-exists < kogno-2026-01-01.dump
```

Copy dumps off the server. If you want Settings to show the backup state, have your backup script POST to `/api/cron/backup-status` (bearer `CRON_SECRET`) with a JSON body of the form `{ "ok": true, "lastDumpAt": "...", "offsiteAt": "...", "hourlyCopies": 0, "note": "..." }`. See `src/server/services/settings.ts` for the exact field handling.

With Google linked, `/api/cron/backup` also uploads a JSON export of each workspace to a "Kogno Backups" folder in Drive. That is a convenience copy, not a replacement for database dumps.

## Upgrades

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

The `migrate` service applies new migrations before the new `app` starts. Take a dump first if the release notes mention schema changes.

## Scheduled jobs

Kogno has no built-in scheduler. Add a crontab entry per endpoint. On the same host you can call the loopback port directly:

```cron
* * * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/meeting-push
*/5 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/embed-notes
*/15 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/import-meet-notes
*/30 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/resolve-avatars
0 3 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/generate-routines
30 3 * * *  curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/backup
0 4 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3100/api/cron/purge-accounts
```

(Define `CRON_SECRET` in the crontab or replace it with the literal value.) The table in the README explains each job. Skip `import-meet-notes` and `backup` if you do not use Google, and `embed-notes` without an OpenAI key.

`purge-accounts` deletes, for good, the accounts whose owners asked for it in Settings → Account more than `ACCOUNT_DELETION_GRACE_DAYS` ago (30 by default; `0` purges on the next run). Until then the account is locked and its owner can cancel or download the export.

## Monitoring

- **Uptime:** `GET /api/health` answers `200 {"ok":true}` when the app reaches its database and `503` otherwise; the MCP service has `GET /healthz`. Point any uptime monitor (Healthchecks, Uptime Kuma, a cron with `curl -f`) at both.
- **Errors:** set `SENTRY_DSN` to a project in a Sentry-compatible tracker. [GlitchTip](https://glitchtip.com) self-hosted works and keeps everything on your servers; Sentry works too. Server errors, MCP request failures and errors the browser catches are sent with the route and ids only, never request bodies, headers or note content. Without `SENTRY_DSN` nothing leaves the server.
- **Rate limits:** buckets live in Postgres (table `RateLimitBucket`), so several app containers share them. `RATE_LIMIT_STORE=memory` keeps them per process.

## Feature flags

`FEATURE_HEALTH_MILESTONES`: health milestones (medication lines, doses, appointments) are on by default. Set it to `false` to hide the Health area and never store health data.

`FEATURE_PUBLIC_SITE`: off by default, so visitors without a session go straight to the login page. Set it to `true` to show a landing page at `/`.

`FEATURE_CLOUD_PLANS`: off by default. With the public site on, `true` adds the waitlist, `/pricing`, `/privacy` and `/terms`. The legal pages name `SITE_OPERATOR` and `SITE_CONTACT_EMAIL`.

## Troubleshooting

- **The app container will not start and complains about a variable.** The compose files refuse to start without `AUTH_SECRET` (dev file) and `INTERNAL_API_TOKEN`, and the prod file also needs `KOGNO_DB_PASSWORD` and `MIGRATE_DATABASE_URL`. Check the message; it names the variable.
- **The login page has no way to sign in.** Neither `SMTP_URL` nor the Google credentials are set. The email form only appears when `SMTP_URL` is non-empty. Variables are read at startup, so recreate the containers after editing `.env`.
- **Google says `redirect_uri_mismatch`.** The redirect URI must be exactly `${AUTH_URL}/api/auth/callback/google`, including `https` and no trailing slash. Make sure `AUTH_URL` is the public URL, not `localhost`.
- **claude.ai cannot add the connector.** `MCP_PUBLIC_URL` must be an `https` URL (the MCP service refuses to start otherwise, apart from `http://localhost`). In `docker-compose.prod.yml` it defaults to `https://kogno.app` when unset, so set it explicitly. Also check that `/mcp`, the OAuth paths and `/.well-known/...` reach port 3200 and not the app.
- **MCP tools can read but writes fail.** The write tools call the app with `INTERNAL_API_TOKEN`. The token must be the same in the app and the MCP service and at least 32 characters; the internal API refuses everything otherwise.
- **Cron endpoints return 401.** `CRON_SECRET` is unset, shorter than 32 characters, or the `Authorization: Bearer ...` header is missing.
- **Migrations hang on a pooled database.** If you point `MIGRATE_DATABASE_URL` at a pooler such as PgBouncer or Neon's pooled endpoint, Prisma's advisory lock can outlive the process. Use a direct connection.
