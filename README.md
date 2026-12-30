# Kogno

Kogno is a self-hosted second brain built around meetings and calls, because that is where most tasks start. You prepare the agenda, take the minutes and write down the tasks in one place, and each task remembers the meeting it came from. It ships with a native [MCP](https://modelcontextprotocol.io/) server, so Claude and other MCP clients can read and write your data directly. Site: [kogno.app](https://kogno.app).

![A meeting in progress: the agenda with notes under each point, and beside it the tasks agreed, earlier minutes and open tasks](public/screenshots/meeting.png)

## The idea: tasks start in conversations

Usually the agenda lives in one app, the minutes in another and the tasks in a third. Someone has to copy the tasks across, and a few weeks later nobody remembers why a task exists. Kogno keeps the three together:

1. **Before.** Start the agenda as soon as you think of something to raise, even if the meeting has no date yet.
2. **During.** The agenda guides you point by point, so you stay on topic and forget nothing. On the same screen you can open the earlier minutes and see the tasks still open with that project and those people.
3. **As things are agreed.** Add the task right there. It goes straight into your task list, linked to the meeting, its project and its people.
4. **After.** Open the task and go back to the meeting where it was agreed.

## What you can say to Claude

| You say | Kogno |
|---|---|
| "What did I agree with Ana last week?" | finds the meeting note and the tasks still open with her |
| "Bruno will send the wireframes by Friday." | saves a follow-up in his name and reminds you when it is due |
| "Prepare the agenda for the Globex call." | drafts the points from the last meeting and what is pending |
| "Plan my focus hours for next week." | splits each project's weekly goal into a block of time per day |

You see and edit the same data in the app.

![The Today page: late tasks, tasks for the day and focus time per project](public/screenshots/today.png)

![A project page with its tasks, notes and people](public/screenshots/project.png)

## Features

- **Meetings**: agendas with or without a date, minutes, and the tasks agreed, with the related notes and open tasks beside them.
- **Today**: what is late, what is due and the projects you set time aside for.
- **Tasks and follow-ups**: due dates, dated comments, and what other people owe you kept apart from your own work.
- **Goals and focus**: how many hours a project should get, and a plan for the week with a timer.
- **Tracks**: ordered steps, where only the next one shows up in your tasks.
- **Notes**: rich-text editor and meeting transcripts, linked to projects and people.
- **Projects**: hierarchical, each with its own notes, tasks and people.
- **People**: contacts with context (notes and tasks that mention them), duplicate detection, automatic avatars.
- **Routines**: recurring tasks generated ahead of time.
- **Journal**: a log of what happened in your workspace.
- **Milestones**: life events and health items (can be switched off, see `FEATURE_HEALTH_MILESTONES`).
- **Search**: keyword search, plus semantic search over notes with pgvector when an OpenAI key is set.
- **Voice dictation and note extraction** (optional, needs OpenAI and Anthropic keys).
- **Google integrations** (optional): Calendar, Contacts, Drive, Meet notes import, Drive backups.
- **Meeting reminders** on phones and desktops through Web Push (optional).
- **MCP server**: remote (OAuth, for claude.ai and the Claude apps) and local (stdio).

## Quick start

You need Docker with Compose.

```bash
git clone https://github.com/Draxo-io/kogno.git
cd kogno
cp .env.example .env
```

Edit `.env` and set at least:

```bash
AUTH_SECRET=...          # openssl rand -base64 32
INTERNAL_API_TOKEN=...   # openssl rand -hex 32
SMTP_URL=console         # prints sign-in links to the server log (local use only)
```

`SMTP_URL=console` is the quickest way to sign in locally. For a real mail server use a URL like `smtps://user:password@smtp.example.com:465`, or configure Google sign-in with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (see [docs/self-hosting.md](docs/self-hosting.md)). At least one of the two is needed to sign in.

```bash
docker compose up -d
docker compose logs -f app   # with SMTP_URL=console, the sign-in link appears here
```

The app is on http://localhost:3000. The first start applies the database migrations automatically. To load fictional demo data, set `SEED_EMAIL=you@example.com` in `.env`, then:

```bash
docker compose run --rm migrate npx prisma db seed
```

## Connect Claude

### Remote MCP (claude.ai and the Claude apps)

The `mcp` service in the compose file serves the MCP endpoint at `/mcp` with OAuth. claude.ai needs a public HTTPS URL, so put a reverse proxy in front (see [docs/self-hosting.md](docs/self-hosting.md)) and set `MCP_PUBLIC_URL` to it.

1. In Claude, add a custom connector with the URL `https://your-kogno-host/mcp`.
2. Claude opens your Kogno consent page. Sign in and approve.

For MCP clients on the same machine, `http://localhost:3200/mcp` works without HTTPS.

### Local stdio server

Build the server and register it with Claude Code:

```bash
cd mcp-server
npm ci && npm run build
claude mcp add kogno \
  --env DATABASE_URL=postgresql://kogno:kogno@localhost:5432/kogno \
  --env WORKSPACE_ID=<your workspace id> \
  --env INTERNAL_API_URL=http://localhost:3000 \
  --env INTERNAL_API_TOKEN=<same value as in the app's .env> \
  -- node "$(pwd)/dist/index.js"
```

Your workspace ID is shown in Settings, Connect Claude. The compose file publishes the database only on `127.0.0.1:5432`, which is what the `DATABASE_URL` above uses. The write tools call the app at `INTERNAL_API_URL`, so the app must be running.

## Scheduled jobs

Kogno does not schedule its own jobs. Call these endpoints from cron or any scheduler, with `Authorization: Bearer $CRON_SECRET`. `CRON_SECRET` must be at least 32 characters (`openssl rand -hex 32`); without it every cron endpoint answers 401.

| Endpoint | Method | What it does | Suggested schedule |
|---|---|---|---|
| `/api/cron/generate-routines` | GET | Generates routine tasks for the next 14 days | daily |
| `/api/cron/meeting-push` | GET | Sends meeting reminders as Web Push notifications | every minute |
| `/api/cron/embed-notes` | GET | Computes embeddings for up to 100 new or changed notes (needs `OPENAI_API_KEY`) | every 5 minutes |
| `/api/cron/import-meet-notes` | GET | Imports Google Meet notes for workspaces with Google linked | every 15 minutes |
| `/api/cron/resolve-avatars` | GET | Looks up photos for up to 40 people without one | every 30 minutes |
| `/api/cron/backup` | GET | Writes a JSON backup of each workspace to Google Drive (needs Google linked) | daily |
| `/api/cron/purge-accounts` | GET | Deletes the accounts whose deletion was requested more than `ACCOUNT_DELETION_GRACE_DAYS` (30) days ago | daily |
| `/api/cron/backup-status` | POST | Records the state of your own server backups, shown in Settings | after each backup run |

Example crontab:

```cron
* * * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://kogno.example.com/api/cron/meeting-push
*/5 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://kogno.example.com/api/cron/embed-notes
0 3 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://kogno.example.com/api/cron/generate-routines
```

## Environment variables

All variables are documented in [`.env.example`](.env.example). Docker Compose reads `.env` for every service.

### Required

| Variable | Purpose |
|---|---|
| `AUTH_SECRET` | Session signing secret, at least 32 characters (`BETTER_AUTH_SECRET` also works) |
| `INTERNAL_API_TOKEN` | Token shared by the app and the MCP service, at least 32 characters |
| `AUTH_URL` | Public URL of the instance (`BETTER_AUTH_URL` overrides it). Default `http://localhost:3000` |
| `SMTP_URL` or `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` | At least one sign-in method |

### Database

| Variable | Purpose |
|---|---|
| `KOGNO_DB_PASSWORD` | Password of the compose `db` service (default `kogno`) |
| `DATABASE_URL` | Postgres connection string (set by compose for its services) |
| `MIGRATE_DATABASE_URL` | Direct, non-pooled connection used only for migrations (required by `docker-compose.prod.yml`) |

### URLs and access

| Variable | Purpose |
|---|---|
| `APP_URL` | Public URL used in links and files, defaults to `AUTH_URL` |
| `MCP_PUBLIC_URL` | Public URL of the remote MCP server, defaults to `APP_URL` |
| `INTERNAL_API_URL` | Where the MCP server reaches the app. Default `http://app:3000` |
| `ALLOWED_EMAILS` | Comma-separated emails allowed to sign in. Empty means anyone |
| `FEATURE_WAITLIST_ACCESS` | Set to `true` to let in only `ALLOWED_EMAILS` and invited waitlist entries |
| `CRON_SECRET` | Bearer token for `/api/cron/*` |
| `WORKSPACE_ID` | Only for the local stdio MCP server |

### Sign-in and Google (optional)

| Variable | Purpose |
|---|---|
| `SMTP_URL` | Enables email sign-in links. `console` logs them instead of sending |
| `MAIL_FROM` | From header for email. Default `Kogno <noreply@your-host>` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in, Calendar, Contacts and Drive |
| `NEXT_PUBLIC_GOOGLE_API_KEY`, `NEXT_PUBLIC_GOOGLE_APP_ID` | Google Picker for Drive folders. Baked in at build time |

### AI and other services (optional)

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Voice-note extraction and the AI assistant |
| `OPENAI_API_KEY` | Semantic search embeddings and dictation |
| `OPENAI_TRANSCRIBE_MODEL` | Dictation model, default `gpt-4o-transcribe` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `PUSH_CONTACT` | Web Push meeting reminders (`npx web-push generate-vapid-keys`) |
| `UNAVATAR_URL` | Avatar lookup service, default `https://unavatar.io` |
| `NEXT_PUBLIC_GEOCODER_URL` | Reverse geocoder, default OpenStreetMap Nominatim |
| `FEATURE_HEALTH_MILESTONES` | Set to `false` to never store health data |
| `FEATURE_PUBLIC_SITE` | Set to `true` for a public landing page at `/` |
| `FEATURE_CLOUD_PLANS` | Set to `true`, with the public site on, for the plans, waitlist and legal pages |
| `SEED_EMAIL` | Account filled by `prisma db seed` |

## Tech stack

- Next.js 16 and React 19
- Better Auth (Google OAuth and email magic links)
- Prisma 7 with the `pg` driver adapter
- PostgreSQL with pgvector (the compose file uses `pgvector/pgvector:pg17`)
- TipTap 3, Tailwind CSS 4, shadcn/ui
- Model Context Protocol SDK (Express, Streamable HTTP and stdio)
- Anthropic and OpenAI APIs, both optional

## Documentation

- [Self-hosting guide](docs/self-hosting.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Code of conduct](CODE_OF_CONDUCT.md)

## Status

Kogno is built and used every day by one person, with Claude Code. Expect frequent changes. Issues and pull requests are welcome; for anything large, open an issue first.

This project is not related to the Ruby chatbot framework of the same name.

## License

[MIT](LICENSE)

Built by [Draxo](https://draxo.io)
