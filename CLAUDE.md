# CLAUDE.md — Project Instructions for AI Agents

## Project

**Kogno** — open-source second brain with a native MCP server.

- Site: [kogno.app](https://kogno.app)
- Repo: [github.com/Draxo-io/kogno](https://github.com/Draxo-io/kogno)
- Stack: Next.js 16.1.6, React 19, Prisma 7.4.x (driver adapter), PostgreSQL 16+ + pgvector, Better Auth (Google sign-in), shadcn/ui, TipTap 3, Tailwind CSS v4, Anthropic Claude SDK, OpenAI Whisper, MCP SDK

## Language

**English is the project's official language.** All UI strings, button labels, placeholder text, error messages, comments, variable names, and documentation must be in English. No exceptions — including for UI copy added during quick iterations or fixes.

## Agent task creation via MCP — hard rule

**Never create tasks in Kogno via MCP unless the user explicitly asks.**

Tasks in Kogno are the user's real to-do items. Agents must not create tasks to track their own work (use `TodoWrite` for that) or to plan things the user didn't request.

The only legitimate use: the user says "create a task for X" during a session.

All MCP-created tasks are stored with `source = "agent"` and are hidden from the default task view (`GET /api/tasks` filters them out). They are still archived correctly if the user deletes them. The `?includeAgent=true` query param exposes them.

## Working style

- Proceed autonomously within the scope of the current task
- Run `npx tsc --noEmit` after each significant change — fix all TypeScript/compiler errors before moving on. `npm run build` no longer touches the database, but never run Prisma commands (`db push`, `migrate`) against a remote/production `DATABASE_URL`
- Only ask for input when there is genuine ambiguity in requirements

## Deploy

Self-hosters use the included `Dockerfile` / `docker-compose.yml` (development) and
`docker-compose.prod.yml` (production); see `docs/self-hosting.md`.

---

## Database conventions

- **Every query must filter by `workspaceId`** — the entire database is shared; `workspaceId` is the data-isolation boundary. Missing this filter is a security bug.
- **Soft delete only** — never `DELETE` rows. Always set `archivedAt = now()`. Hard deletes are forbidden.
- **Journal logging** — every create / update / delete must call `logJournalEntry()` (defined in `src/lib/journal.ts`).
- **Prisma client import**: always `import { prisma } from "@/lib/prisma"` — do NOT import from `@prisma/client`.
- **Prisma generated types**: import from `@/generated/prisma` (e.g. `import type { Note } from "@/generated/prisma"`).
- **Prisma driver adapter**: the client is initialised with `new PrismaClient({ adapter: new PrismaPg(...) })`. Do not change this pattern — `@prisma/adapter-pg` (node-postgres) is the only driver; it talks to the `db` Postgres service in production and to any self-hosted Postgres.
- **Migrations**: always run `npm run migrate` after schema changes — never hand-edit the live database. `prisma/migrations` is complete since `20261005000000_complete_schema`: an empty database reaches `schema.prisma` with `prisma migrate deploy`. Write new migrations idempotently (`IF NOT EXISTS`, guarded `DO` blocks) when production may already have the object.
- **Note bodies are Markdown (NOT-20)**: `bodyMd` is the only body written (the notes service converts a legacy JSON `body` input, never stores it). Read a body only through `noteMarkdown(note)` (`src/lib/note-body.ts`), which falls back to converting the legacy TipTap JSON `body` until `scripts/migrate-notes-markdown.ts` has run; the MCP server has a minimal plain-text duplicate (`noteText`). `body` stays in the schema as a backup until v2 is stable. Editor and conversion share `src/lib/markdown-extensions.ts` (highlight `==x==`, underline `++x++`, mentions `@[Name](person:ID)`, task lists `- [ ]`).
- **`Note.embedding`** is `Unsupported("vector(1536)")` (pgvector): read/write it only via `$queryRaw`/`$executeRaw`, and set `"embeddedAt" = now()` whenever you write it. Its HNSW index is created in SQL; the `@@index([embedding])` in the schema only stops Prisma from dropping it.

---

## Database safety — migrations and backups

- Never point a local `.env` or a test at a production database.
- Every migration runs first on a non-production copy, with a before/after row-count report; in production it only runs right after a fresh dump.
- Data a migration replaces (e.g. the legacy `Note.body` JSON) is kept, not dropped, until v2 is declared stable.

---

## API conventions

- **Auth**: every route handler starts with `const workspaceId = await getWorkspaceId()` (from `@/lib/session`). This validates the session and returns the workspace ID. Never skip this.
- **Errors**: return `NextResponse.json({ error: "…" }, { status: 4xx })` — never throw unhandled exceptions from route handlers.
- **Notes deduplication**: `POST /api/notes` has a 10-second server-side idempotency window. Before creating, it queries for a recent note with identical fields to prevent double-submissions from network retries or double-clicks.

---

## UI / Frontend conventions

- **Tailwind v4 CSS variable syntax**: write `bg-[var(--accent)]`, **not** `bg-[--accent]`. The shorthand without `var()` does not resolve in Tailwind v4 — it silently produces no style, which causes invisible elements (e.g. white text on white background).
- **shadcn/ui**: components live in `src/components/ui/`. Import from `@/components/ui/…`.
- **Component files**: `kebab-case.tsx`. Named exports: `PascalCase`.
- **Double-submit prevention**: any form that triggers an API mutation must guard against duplicate submissions. Canonical pattern — a `useRef<boolean>` guard plus `useState` loading flag — is implemented in `src/components/notes/note-form-dialog.tsx`. Copy this pattern, don't use `disabled={isLoading}` alone.

---

## Routines, Tracks and Focus — two screens each (hard rule)

Goals and Focus are split since 11/12/2026 (FOC-04): a **goal** is how much (on the project: `focusMinutes`/`focusUnit`/`reviewEvery`); **focus** is the week's plan, a `FocusBlock` of kind FOCUS per project and day with no start time, made week by week (no rollover). The old slot columns (`slotWeekdays`, `slotStartTime`, `slotMinutes`) are unused and empty.

A routine, a track and a focus can each be seen and changed in **two places**. Any change to how they work (fields, recurrence rules, labels, statuses, what can be edited, the replanning rules) must be reviewed and kept consistent in **both**:

| | Its own screen (menu) | Inside the task dialog (from the card) |
|---|---|---|
| **Routines** | `src/components/routines/routines-list.tsx`, `routine-detail.tsx` (menu **Routines**) | `src/components/routines/routine-in-task.tsx` — the **Repeats** row; plus `routine-move-dialog.tsx` and the "↻ N skipped" mark in `task-card.tsx` |
| **Tracks** | `src/components/tracks/tracks-list.tsx`, `track-detail.tsx` (menu **Tracks**) | `src/components/tracks/track-in-task.tsx` — the **Track** box; plus the card label in `task-card.tsx` and the "From your tracks" group of the focus session (`project-focus.tsx`) |
| **Goals** (FOC-04) | `src/components/focus/goals-list.tsx` (menu **Goals**: how much per day … year, worked in the period, "this week's plan gives X", projects with no goal) | the project page's goal line and block session in `focus/project-focus.tsx`; the dot in `projects/projects-list.tsx`. Both edit through `focus/focus-editor.tsx` (`GoalEditor`) |
| **Focus** (FOC-04) | `src/components/focus/week-plan.tsx` (menu **Focus**: the week's grid, a daily quota per goal, no start time, "Copy last week") | `focus-today.tsx` on Today ("Focus today": quotas with Start/Pause and +15/+30, "→ focus" mark on tasks, "Plan this week's focus" when the week is empty) |

- Reuse the shared pieces (`RoutineRecurrenceFields`, `repeatLabel`, `src/lib/routine-rules.ts`, `src/lib/tracks.ts`) instead of copying logic into one of the two screens.
- After an edit that creates, moves or archives other tasks, call `announceTasksChanged()` (`src/lib/tasks-changed.ts`) so the board and Today refetch.
- Tracks (TRK-02): steps have **no dates**. A track only keeps the order; Focus decides when. Only the next open step of an active track shows in Tasks (`hiddenTrackSteps` filters `/api/tasks`) and at the top of its project's focus session. The forecast comes from the project's goal, shared by the active tracks under it. The app does pause/resume and moves open steps up/down; adding or removing steps stays MCP-only. There is no morning replan any more and no "move a step" dialog.
- When reporting such a change, say explicitly that both screens were checked.

### Task comments (TSK-20, 09/12/2026)

Tasks have **no description** any more, only dated comments (`TaskComment`; newest first; editable, deleted = archived; author "me" or "claude"). The comment box is `src/components/tasks/task-comments.tsx`, used by **both** the task dialog and the follow-up dialog: keep them in step. A `description` sent on create (app, meetings, tracks, MCP) becomes the first comment; on update (PATCH, MCP `update_task`) it is added as a new comment. Never write `Task.description` again.

---

## People / Contacts conventions

Deduplication has one implementation: `src/lib/people-dedup.ts` (rule), applied by `src/server/services/people.ts` (`createPerson`), which every path uses — `POST /api/people`, `/api/people/lookup`, the MCP `create_person` tool (through the internal API) and the Google sync.

| Condition | Behaviour |
|---|---|
| Same email (case-insensitive) | **Hard block** — return existing person, never create |
| Same phone (last 9 digits, secondary phones too) | **Hard block** — return existing person, never create |
| Identical normalised full name, or Dice ≥ 0.80 on the full name | **Soft suggest** — HTTP 409 `{ type: "name_conflict", candidates }` — user picks or force-creates with `?force=1`. The MCP reuses the identical name and creates despite mere similarity |
| A one-word contact contained in the new name ("Fernando" vs "Fernando Matos") | **No conflict** (NOT-07) |

When creating a person from an email address (no explicit name), always call `POST /api/people/lookup` — it derives a clean name from the email prefix and correctly populates the `email` field.

---

## MCP server

- Lives in `mcp-server/src/server.ts` — all tool definitions in one file by design (keeps dependencies minimal).
- To add a new tool: add a `server.tool("tool_name", zodSchema, handler)` entry in that file.
- `resolve_project` is a read that runs in the app (`callApp`), so the routing rules (UNI-04) have one implementation.
- **Read tools** query the database directly (same `DATABASE_URL` as the app), scoped by the workspace of the OAuth token (or `WORKSPACE_ID` for stdio).
- **Write tools never write SQL.** They forward their validated args with `callApp()` (`mcp-server/src/app-client.ts`) to `POST /api/internal/mcp/<tool>` in the app, which runs them through the service layer (`src/server/mcp-tools.ts` → `src/server/services/*`). Auth: `INTERNAL_API_TOKEN` (Bearer, ≥ 32 chars, same value in app and MCP); the MCP reaches the app at `INTERNAL_API_URL` (default `http://app:3000`). A new write tool needs a handler in `src/server/mcp-tools.ts`.
- Tool names, input schemas and output payloads are a public contract (claude.ai, voice/CarPlay): keep them backward compatible.
- **Follow-ups (spec 2.1b)**: `create_follow_up` (VOZ-01; an unknown person creates nothing and returns candidates) or `create_task` with an optional `assignee_name` (someone else delivers it → `createFollowUp`; `due_date` = their deadline, `scheduled_date` = when to remind the user, default the day after the deadline or in 14 days). An unresolved name creates the user's own task and returns `unmatched_assignee`. `get_tasks` returns `assigneeName` on follow-ups.
- **Voice (VOZ-01)**: every write tool returns `confirmation`, one short sentence of what was saved and where (additive field). `get_daily_summary` / `get_full_briefing` take `style: "voice"` → `{ spoken }` (`mcp-server/src/voice.ts`, pure). `add_meeting_note` writes to the meeting that ended in the last 2 h through `saveCalendarNote` (`src/server/services/calendar-notes.ts`, shared with `POST /api/calendar/notes`).
- **Milestones (TML-01/02)**: `add_milestone`, `get_milestones` (a read that runs in the app), `update_milestone`, `archive_milestone`, `import_milestones` (TML-03 plumbing, dry run unless `dry_run: false`).
- After changes: `cd mcp-server && npm run build`.

## Service layer (AUD-22)

- Every domain write (tasks, notes, people, projects, routines) goes through `src/server/services/*`, used by the API routes, the internal API (MCP) and the jobs (Meet import, calendar minutes). Route handlers stay thin: parse → call service → JSON. Services take `workspaceId` first, validate relation ids (`assertOwned`), set `source`, journal, and throw `ServiceError` (mapped by `src/server/http.ts`).
- **Tasks vs follow-ups (spec 2.1b)**: one `Task` table; `assigneePersonId` set = a follow-up (someone else delivers it; `dueDate` their deadline, `scheduledDate` my reminder). States: open · delivered (`status DONE`) · cancelled (archived, reason cancelled) · snoozed (a `SNOOZED` `TaskPostponement`). Moving a day is recorded with a `kind`: `WORKED` (worked on it), `POSTPONED` (only moved it, including drag) or `SNOOZED` (a follow-up got more time) — the card counters come from `withCounters()`. The day star (`starredOn`) is valid only on that day. Shared rules: `src/lib/follow-ups.ts`; services: `createFollowUp`, `markDelivered`, `snooze`, `nudge`, `createFollowUpTask`, `convertToMyTask`, `workedOn`, `postpone`, `setStar`, `applyReview` (`POST /api/tasks/<id>/actions`, `POST /api/tasks/review`).
- **All-day dates** (`Task.dueDate/scheduledDate`, `Note.date`, `Routine.startDate/endDate`) are midnight UTC of the calendar day — always convert with `toDateOnly()` from `src/server/services/dates.ts`.
- **Embeddings** are not computed in write paths: changing a note's title/bodyMd/projects (or publishing a draft) sets `embeddedAt = NULL`; the embedding job (`src/server/services/embeddings.ts`, `GET /api/cron/embed-notes` every 5 min) fills it.
- **Sensitivity (UNI-06)**: `Project.sensitivity` NORMAL | CONFIDENTIAL | RESTRICTED; a NORMAL sub-project inherits its parent's level (`effectiveSensitivity`). Notes of an effectively RESTRICTED project (`isRestrictedNote` / `restrictedNoteSql`) are never sent to OpenAI (`embedding` stays NULL) and only take part in keyword search.
- **Project identity (UNI-01)**: `Project.slug` ("acme/geral") is set once by `createProject` (`newProjectSlug`, `src/lib/project-slug.ts`) and never changes — a rename keeps the old name in `aliases`. Agents and anything outside Kogno use the slug. Names and paths are compared in Unicode NFC (`nameKey`, and `normalize(…, NFC)` in the MCP SQL).
- **Project members and resources (PRJ-01/02, UNI-02/03)**: members are `ProjectPerson` rows with an optional `role` (`addProjectMember` / `removeProjectMember` / `setProjectMemberRole`); `Project.emailDomains` holds the organisations' domains. Folders and links are `ProjectResource` rows (typed: Drive folder, cloud folder, Git repo, local folder, URL, infra service, Grist doc, Gmail label, WhatsApp group) through `src/server/services/project-resources.ts`; `Project.folderUrl` is a legacy backup, never written. The parent project is called a **Group** in the UI; "Folders" means Drive folders.
- **Project routing (UNI-04)**: which project a new item belongs to is decided in one place, `src/lib/project-router.ts` (pure) via `src/server/services/project-router.ts` — explicit → folder/resource (local path, link, Drive id; a Drive folder *name* is only a hint) → recurring series (NOT-05) → attendee email domain (`emailDomains`) → people membership → review. Used by the Gemini import, the calendar candidates (`routedProjectIds`), quick capture (`routeProject: true`), the MCP `create_note`/`create_task` without `project_name` (`cwd`, `emails`) and `resolve_project`. Don't add another matcher.
- **Projects are born with their folder (UNI-09)**: `POST /api/projects` requires `folder` (`new` | `existing` | `none`) → `createProjectWithFolder` (`src/server/services/project-create.ts`). Every "create project" in the UI opens `NewProjectDialog` (`openNewProjectDialog()`); never POST a project without the folder step. Drive writes use `drive.file` only (`src/server/services/drive-folders.ts`) and only in folders with `ProjectResource.appAccess` (created by Kogno or picked in the Picker); errors carry `code` scope_missing / not_accessible.
- **Claude Code hook (UNI-05)**: `scripts/claude/kogno-context.sh` (installed with `scripts/claude/install-hook.sh`, dry run by default) reads `.kogno.json` / the NFC cwd and calls `GET /api/context?path=…&slug=…` (context key). `/api/context/resolve` and `/api/context/projects` use the same key. The hook text served by `/api/connect/install-script` is `src/lib/claude-hook-script.ts`, generated from the .sh (`node scripts/sync-embedded-scripts.mjs`).
- **Archive and reorganise (UNI-07 / UNI-08)**: archiving goes through the checklist (`/api/projects/<id>/archive`); nothing is shut down or deleted automatically. Rename / move / promote / merge / split are operations (`src/lib/project-ops.ts` plans, `src/server/services/project-operations.ts` applies the Kogno side in one transaction as a `ProjectOperation` with undo). The server never touches the user's filesystem: the Drive folder / Claude Code memory / `.kogno.json` steps are the local script `scripts/reorg/apply-op.py` (served with the plan embedded; dry run by default, `--apply`, undo file, NFC). `scripts/reorg/inventory.py` is the read-only inventory.
- **Avatars (PPL-01)**: `Person.avatarSource` says where the photo came from (GOOGLE | GRAVATAR | UNAVATAR | LOGO | MANUAL; null = not looked up). Never store a guessed Gravatar: the avatar job (`src/server/services/avatars.ts`, `GET /api/cron/resolve-avatars`) keeps only real images (Gravatar `d=404`, unavatar `fallback=false`, `UNAVATAR_URL`). Google and manual photos are never replaced; Google's `default: true` placeholder is not a photo (`googlePhotoUrl`). Writing a photo to Google Contacts happens only on the user's click (`savePhotoToGoogle`, `contactsWrite` scope).
- **Milestones (TML-01)**: `Milestone` + `MilestoneLine` (replaced `TimelineEntry`, kept as a backup). One write path, `src/server/services/milestones.ts`; pure rules (quick text "Started X 10 mg — Mar 2024", fuzzy dates with DAY/MONTH/YEAR precision, lines, septenniums) in `src/lib/milestones.ts`. HEALTH milestones (and those of a restricted project) are restricted: never sent to a cloud model, left out of `listMilestones` unless asked; journal metadata never holds milestone titles. Bulk create from approved proposals: `bulkCreateMilestones` (`POST /api/milestones/bulk`), dry run by default.
- **Meetings → agenda (NOT-22)**: Notes has tabs All notes | Meetings | To review (`?tab=`). `src/server/services/meetings.ts` lists the week's calendar events (`listUpcomingMeetings`, same series/"Not now" rules as the bar), opens or creates the event's note (`prepareMeetingNote` → `saveCalendarNote(…, { asAgenda })`: a draft linked by `calendarEventId`; the minutes once the meeting started) and suggests points for a series (`getAgendaSuggestions`). Agenda points are the top-level list items (`src/lib/agenda-points.ts`, shared with the MCP's `add_agenda_items`). The bar's `next` (`getBarItems`) announces the next meeting 60 min ahead. Notes opens on Meetings (`/notes`; All notes is `?tab=all`). The tab lists every event, with or without guests, except the hidden ones: a series set to NEVER or an occurrence dismissed (`hiddenReason`); the row's ⋯ hides one (`POST /api/calendar/dismiss`, undo `DELETE`) or the series (`POST /api/calendar/series` level NEVER, which also stops the bar and pushes); `?includeHidden=1` returns them flagged `hidden`.
- **Today (HOME-01)**: `/today` is the landing page (`HOME_PATH` in `src/lib/auth-policy.ts`: `/`, the post-login fallback and the PWA `start_url`). Tasks: `GET /api/tasks?until=<day>` (open, board day ≤ day) filtered and sorted by `todayTasks` (`src/lib/today-tasks.ts`, the Kanban's `boardDay`/`isOverdue`). Meetings: `GET /api/calendar/home` → `listHomeMeetings` (`sliceHomeMeetings`: last 3 ended, next ≤ 5 this week, never hidden). "+ Task" opens the quick capture (`openQuickCapture()`).
- **Dictation (VOZ-02)**: `<DictateButton onText>` + `useDictationInsert` (`src/components/dictation/dictate-button.tsx`) record with MediaRecorder (WebM, or MP4 on iOS) and POST `/api/transcribe` → `transcribeAudio` (`src/server/services/transcribe.ts`, OpenAI `gpt-4o-transcribe` or `OPENAI_TRANSCRIBE_MODEL`, language from `Workspace.dictationLanguage`). Only the audio and the language are sent; audio is never stored; rate limit `transcribe`; usage logged as feature `transcribe`. No AI clean-up of the text.
- **Search**: notes use hybrid search (keyword + pgvector, merged by Reciprocal Rank Fusion, `src/lib/rrf.ts`; the MCP has a copy in `mcp-server/src/rrf.ts`).
- **Google tokens**: always `src/lib/google-token.ts` (`getGoogleToken`, `googleFetch`) — never refresh by hand.
- **Google scopes**: sign-in asks only `openid email profile`. Each integration's scopes live in `src/lib/google-scopes.ts`; when one is missing, send the user to `requestGoogleScopes(feature)` (`src/lib/google-consent.ts`, or the `startGoogleConsent` server action from client code) — never back through `/login`.
- **Auth**: Better Auth (`src/lib/auth.ts`) on the Auth.js-era tables, mapped in `src/lib/auth-schema.ts`. Read the session only through `getSession()` / `getOptionalSession()` / `getWorkspaceId()` (`src/lib/session.ts`).

## Project structure

```
src/
├── app/
│   ├── api/              # Route handlers (REST, one folder per resource)
│   └── (app)/            # Authenticated page routes
├── components/
│   ├── ui/               # shadcn/ui primitives
│   ├── notes/            # Note-specific components
│   ├── tasks/            # Task components
│   └── …
├── hooks/                # Client-side SWR / fetch hooks
├── lib/                  # Shared utilities
│   ├── prisma.ts         # Prisma client singleton
│   ├── session.ts        # getWorkspaceId()
│   ├── journal.ts        # logJournalEntry()
│   ├── people-dedup.ts   # Contact deduplication logic
│   └── …
├── types/                # TypeScript types (note.ts, task.ts, …)
└── generated/            # Prisma-generated client — do not edit manually
mcp-server/
└── src/index.ts          # MCP server — all tools
prisma/
├── schema.prisma
└── migrations/
```

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
