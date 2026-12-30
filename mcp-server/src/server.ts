
/**
 * Kogno MCP Server
 *
 * Exposes your personal tasks, notes, people, projects, routines, and journal
 * as structured tools that any LLM can use — turning Kogno into a
 * deep personal memory system.
 *
 * Usage:
 *   DATABASE_URL=... WORKSPACE_ID=... node dist/index.js
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { query, getWorkspaceId, logAudit } from "./db.js";
import { callApp } from "./app-client.js";
import { mergeHybridRows } from "./rrf.js";
import { spokenBriefing, spokenDailySummary } from "./voice.js";

// ─── Helpers ───────────────────────────────────────────────

const DEFAULT_TIME_ZONE = "Europe/Lisbon";

/** "YYYY-MM-DD" of `now` on the wall clock of `timeZone` (unknown zone → the default). */
function dayInTimeZone(timeZone: string | null | undefined, now: Date = new Date()): string {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try {
    return fmt(timeZone || DEFAULT_TIME_ZONE);
  } catch {
    return fmt(DEFAULT_TIME_ZONE);
  }
}

/**
 * The user's "today": the workspace's time zone (NotificationSettings.timeZone,
 * default Europe/Lisbon), not the server's UTC day — which is still yesterday
 * for the user between midnight and 01:00 in Lisbon. Same rule as the app's
 * workspaceToday() (src/server/services/workspace-day.ts).
 */
async function workspaceToday(ws: string, now: Date = new Date()): Promise<string> {
  let timeZone: string | null = null;
  try {
    const rows = await query<{ timeZone: string }>(
      `SELECT "timeZone" FROM "NotificationSettings" WHERE "workspaceId" = $1`,
      [ws]
    );
    timeZone = rows[0]?.timeZone ?? null;
  } catch {
    // No settings table/row: the default zone.
  }
  return dayInTimeZone(timeZone, now);
}

/** Adds whole days to a "YYYY-MM-DD" day. */
function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10);
}

function json(data: unknown) {
  return { type: "text" as const, text: JSON.stringify(data, null, 2) };
}

function extractTipTapText(node: Record<string, unknown> | null | undefined): string {
  if (!node) return "";
  const parts: string[] = [];
  if (typeof node.text === "string") parts.push(node.text);
  if (Array.isArray(node.content)) {
    for (const child of node.content as Record<string, unknown>[]) {
      parts.push(extractTipTapText(child));
    }
  }
  return parts.join(" ");
}

/**
 * A note's body for reading (NOT-20): `bodyMd` (Markdown, canonical), or — only
 * for legacy notes the Markdown migration has not reached yet — the plain text
 * of the TipTap JSON `body`. The app centralises this in `noteMarkdown()`
 * (src/lib/note-body.ts); the MCP is a separate package and cannot import it,
 * so this is a minimal plain-text duplicate. Remove the fallback once
 * scripts/migrate-notes-markdown.ts has run in production.
 */
function noteText(n: Record<string, unknown>): string {
  const md = n.bodyMd;
  if (typeof md === "string" && md.trim() !== "") return md;
  return extractTipTapText(n.body as Record<string, unknown>);
}

/** SQL condition matching a note's body: bodyMd, or the legacy JSON while bodyMd is empty. */
function noteBodyMatchSQL(alias: string, paramIdx: number): string {
  return `(${alias}."bodyMd" ILIKE $${paramIdx} OR (COALESCE(${alias}."bodyMd", '') = '' AND ${alias}.body::text ILIKE $${paramIdx}))`;
}

/**
 * SQL condition that matches a project by name, any of its aliases or its
 * stable slug (UNI-01, "acme/geral"). `$N` is the placeholder index for
 * the ILIKE pattern (e.g. '%term%'). Names are compared in Unicode NFC
 * (UNI-08), so "ç" typed in either form matches.
 */
function projectMatchSQL(alias: string, paramIdx: number): string {
  const pat = `normalize($${paramIdx}::text, NFC)`;
  return `(normalize(${alias}.name, NFC) ILIKE ${pat} OR ${alias}.slug ILIKE ${pat} OR EXISTS (SELECT 1 FROM unnest(${alias}.aliases) AS _a WHERE normalize(_a, NFC) ILIKE ${pat}))`;
}

// ─── Server Setup ──────────────────────────────────────────

// Builds a server with every Kogno tool registered. The stdio entrypoint
// makes one per process; the HTTP entrypoint makes one per request.
export function createServer(): McpServer {
  const server = new McpServer({
  name: "kogno",
  version: "1.0.0",
}, {
  instructions: [
    "Kogno is the user's personal second brain: tasks, notes, meeting agendas, projects, people and routines.",
    "Meeting agendas (pautas): when the user asks to prepare, draft, save or register an agenda for a meeting, call create_meeting_agenda. Never use create_note for this: only create_meeting_agenda puts it under Agendas in the app. To add points to an agenda that already exists, call add_agenda_items; list open agendas with get_agendas.",
    "Notes the user asks you to write for them are theirs: use source 'human' (the default). Use source 'agent' only for your own background memory notes, which the app hides from the user's lists.",
    "Write tools report which projects and people they could not link. Tell the user about those instead of claiming everything was linked.",
    "Every write tool returns `confirmation`: one short sentence of what was saved and where. Read it back to the user, especially by voice.",
    "Voice (in the car): pass style 'voice' to get_daily_summary and get_full_briefing and read their `spoken` text. \"X said they'd send Y by Friday\" is create_follow_up; a note on the meeting that just ended is add_meeting_note; a life event or a medicine dose is add_milestone.",
    "Milestones about health are restricted: get_milestones leaves them out unless the user asks about health or names the medicine/condition (category 'health', line, or include_restricted). Never volunteer them.",
    "Projects (PRJ-10): a parent project (one with sub-projects, like Acme or Legal) only groups. Put tasks, notes, routines and tracks in the right sub-project; given a parent, Kogno files them in its \"Geral\" sub-project. Focus targets can be set on a parent (they cover all its sub-projects).",
    "Task comments (TSK-20): tasks have no description any more, only dated comments, newest first (get_task_detail returns them). To record what you did, found or decided on a task, call add_task_comment; it shows as Claude's. A description sent to create_task becomes the first comment; one sent to update_task is added as a new comment.",
    "Goals and Focus (FOC-04): a goal is how much time a project gets (minutes per day, week, month, bimester, quarter, semester or year; on a parent it covers its sub-projects), set with set_focus. A goal is one of two kinds: reserved_time (time set aside, no debt) or hours_to_meet (default: what a day misses is made up on the quota days left in the period; get_focus shows minutes_owed_this_period and each day's make_up_minutes). Focus is the week's plan: a daily quota per project with no start time, made fresh each week (plan_focus_week, optionally copying last week); what is not done does not roll over. Plan quotas on weekdays (Monday to Friday) only: the user keeps Saturday and Sunday free as a margin to catch up when a goal falls short, so never put a quota on a weekend unless the user asks for it. To help the user plan or calibrate, call get_focus: goals, worked this period, whether this week's plan covers each goal's pace, the week's quotas, and the projects out of focus. Propose, and apply once the user agrees.",
    "Tracks (TRK-02): a learning plan, course or any ordered sequence (\"6 PostHog lessons\") is create_track with all its steps in one call, not separate tasks. Steps have no dates: the track only keeps the order, and Focus (the week's quotas) decides when the work happens. Only the next open step shows in Tasks and at the top of its project's focus session. Never put dates on track steps. Mark a step done with update_task; pause, resume, add or reorder steps with update_track; check progress and the forecast end (from the project's goal) with get_track.",
  ].join("\n"),
});

// ─── Auto-audit wrapper ──────────────────────────────────
// Classify tools by action type for automatic audit logging.
const WRITE_TOOLS = new Set(["create_task", "create_note", "create_meeting_agenda", "add_agenda_items", "create_project", "create_routine", "create_person", "update_task", "update_note", "update_project", "update_routine", "update_person", "add_milestone", "update_milestone", "import_milestones", "create_follow_up", "add_meeting_note", "create_calendar_event", "create_track", "update_track", "set_focus", "add_task_comment", "plan_focus_week"]);
const ARCHIVE_TOOLS = new Set(["archive_task", "archive_note", "archive_project", "archive_routine", "archive_person", "archive_milestone"]);
function classifyAction(toolName: string): "write" | "archive" | "read" {
  if (WRITE_TOOLS.has(toolName)) return "write";
  if (ARCHIVE_TOOLS.has(toolName)) return "archive";
  return "read";
}
// Entity type from tool name (e.g. "create_note" → "note", "get_tasks" → "task")
const TOOL_ENTITY: Record<string, string> = {
  create_follow_up: "task", add_meeting_note: "note", add_milestone: "milestone", update_milestone: "milestone",
  archive_milestone: "milestone", get_milestones: "milestone", import_milestones: "milestone",
  create_track: "task", get_track: "task", update_track: "task",
  get_focus: "project", set_focus: "project", plan_focus_week: "project", add_task_comment: "task",
};
function entityTypeFromTool(name: string): string | undefined {
  if (TOOL_ENTITY[name]) return TOOL_ENTITY[name];
  const m = name.match(/(?:create|update|archive|get)_(\w+?)s?(?:_detail)?$/);
  if (m) {
    const e = m[1];
    if (["task", "note", "project", "routine", "person"].includes(e)) return e;
  }
  return undefined;
}

// Monkey-patch server.tool to auto-log all calls
const _origTool = server.tool.bind(server);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(server as any).tool = (name: string, desc: string, schema: any, handler: any) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wrappedHandler = async (args: any, extra: any) => {
    const result = await handler(args, extra);
    // Fire-and-forget audit log
    try {
      const action = classifyAction(name);
      // Try to extract entity id and summary from result
      let entityId: string | undefined;
      let summary: string | undefined;
      try {
        const txt = result?.content?.[0]?.text;
        if (txt) {
          const parsed = JSON.parse(txt);
          entityId = parsed.task?.id ?? parsed.note?.id ?? parsed.agenda?.id ?? parsed.project?.id ?? parsed.routine?.id ?? parsed.person?.id ?? parsed.milestone?.id ?? parsed.follow_up?.id ?? parsed.task_id ?? parsed.note_id ?? parsed.project_id ?? parsed.person_id ?? parsed.routine_id ?? parsed.milestone_id ?? undefined;
          if (parsed.count !== undefined) summary = `${parsed.count} results`;
          else if (parsed.success) summary = `${action} ok`;
        }
      } catch { /* ignore parse errors */ }
      logAudit({ tool: name, action, params: args, resultSummary: summary, entityType: entityTypeFromTool(name), entityId });
    } catch { /* never block */ }
    return result;
  };
  return _origTool(name, desc, schema, wrappedHandler);
};

// ─── Embedding helper (OpenAI) ────────────────────────────
async function fetchEmbedding(text: string): Promise<string | null> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "text-embedding-3-small", input: text.slice(0, 8000) }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { data: { embedding: number[] }[] };
    const vec = data.data[0]?.embedding;
    return vec ? `[${vec.join(",")}]` : null;
  } catch { return null; }
}

// UNI-06: a note is restricted when any linked project is effectively
// RESTRICTED (a NORMAL sub-project takes its parent's level). Same rule as
// src/server/services/sensitivity.ts in the app. For the note aliased `n`.
const RESTRICTED_NOTE_SQL = `EXISTS (
  SELECT 1 FROM "NoteProject" rnp
  JOIN "Project" rp ON rp.id = rnp."projectId"
  LEFT JOIN "Project" rpp ON rpp.id = rp."parentId"
  WHERE rnp."noteId" = n.id
    AND (rp.sensitivity = 'RESTRICTED' OR (rp.sensitivity = 'NORMAL' AND rpp.sensitivity = 'RESTRICTED'))
)`;

// ─── TOOL: search ──────────────────────────────────────────
// Hybrid search for notes (keyword + pgvector, merged with Reciprocal Rank
// Fusion) + keyword for tasks/people/projects

server.tool(
  "search",
  "Search across all your tasks, notes, people, and projects. Notes use hybrid search (meaning + keywords, ranked together) when possible, keyword search otherwise.",
  { query: z.string().describe("Search query — can be natural language, e.g. 'meeting about budget last month'") },
  async ({ query: q }) => {
    const ws = getWorkspaceId();
    const pattern = `%${q}%`;

    // Try to get embedding for semantic note search
    const embedding = await fetchEmbedding(q);

    const [tasks, notes, people, projects] = await Promise.all([
      // Tasks: keyword search
      query(
        `SELECT id, title, description, status, priority,
                "dueDate", "scheduledDate", "completedAt"
         FROM "Task"
         WHERE "workspaceId" = $1 AND "archivedAt" IS NULL
           AND (title ILIKE $2 OR description ILIKE $2)
         ORDER BY "updatedAt" DESC LIMIT 20`,
        [ws, pattern]
      ),

      // Notes: hybrid — keyword always, plus semantic (pgvector) when the
      // query could be embedded; merged with Reciprocal Rank Fusion below.
      Promise.all([
        query(
          // Notes imported from Google Meet usually have an empty body: search
          // their Gemini summary and details too, and preview the summary.
          `SELECT n.id, n.title,
                  COALESCE(NULLIF(n."bodyMd", ''), mr.summary) AS "bodyMd",
                  CASE WHEN COALESCE(n."bodyMd", '') = '' AND mr.summary IS NULL THEN n.body END AS body,
                  n.date, n.source, 0 AS similarity
           FROM "Note" n
           LEFT JOIN LATERAL (
             SELECT m.summary FROM "MeetingRecord" m
             WHERE m."noteId" = n.id
             ORDER BY m."meetingAt" DESC NULLS LAST LIMIT 1
           ) mr ON true
           WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL AND n."isDraft" = false
             AND (n.title ILIKE $2 OR ${noteBodyMatchSQL("n", 2)}
                  OR EXISTS (SELECT 1 FROM "MeetingRecord" m2
                             WHERE m2."noteId" = n.id AND (m2.summary ILIKE $2 OR m2.details ILIKE $2)))
           ORDER BY (n.title ILIKE $2) DESC, n."updatedAt" DESC LIMIT 30`,
          [ws, pattern]
        ),
        embedding
          ? query(
              // UNI-06: notes of restricted projects only take part in keyword search.
              `SELECT n.id, n.title,
                      COALESCE(NULLIF(n."bodyMd", ''), mr.summary) AS "bodyMd",
                      n.date, n.source,
                      1 - (n.embedding <=> $2::vector) AS similarity
               FROM "Note" n
               LEFT JOIN LATERAL (
                 SELECT m.summary FROM "MeetingRecord" m
                 WHERE m."noteId" = n.id
                 ORDER BY m."meetingAt" DESC NULLS LAST LIMIT 1
               ) mr ON true
               WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL AND n."isDraft" = false
                 AND n.embedding IS NOT NULL
                 AND NOT ${RESTRICTED_NOTE_SQL}
               ORDER BY n.embedding <=> $2::vector
               LIMIT 30`,
              [ws, embedding]
            )
          : Promise.resolve([]),
      ]).then(([keyword, semantic]) => mergeHybridRows(keyword, semantic, 15)),

      // People: keyword search
      query(
        `SELECT id, name, email, phone, company, title, bio
         FROM "Person"
         WHERE "workspaceId" = $1 AND "archivedAt" IS NULL
           AND (name ILIKE $2 OR email ILIKE $2 OR phone ILIKE $2
                OR company ILIKE $2 OR title ILIKE $2 OR bio ILIKE $2)
         ORDER BY name LIMIT 20`,
        [ws, pattern]
      ),

      // Projects: keyword search
      query(
        `SELECT id, name, aliases, status FROM "Project"
         WHERE "workspaceId" = $1 AND "archivedAt" IS NULL AND ${projectMatchSQL('"Project"', 2)}
         ORDER BY name LIMIT 20`,
        [ws, pattern]
      ),
    ]);

    const notesWithText = notes.map((n) => ({
      id: n.id,
      title: n.title,
      date: n.date,
      source: n.source,
      similarity: n.similarity ? Math.round(Number(n.similarity) * 100) / 100 : undefined,
      score: n.score,
      matched_by: n.matched_by,
      bodyPreview: noteText(n).slice(0, 300),
    }));

    return {
      content: [
        json({
          searchType: embedding ? "hybrid" : "keyword",
          tasks: { count: tasks.length, results: tasks },
          notes: { count: notesWithText.length, results: notesWithText },
          people: { count: people.length, results: people },
          projects: { count: projects.length, results: projects },
        }),
      ],
    };
  }
);

// ─── TOOL: get_tasks ───────────────────────────────────────

server.tool(
  "get_tasks",
  "List and filter tasks. Can filter by status, priority, project, person, and date range. A task with assigneeName is a follow-up: that person delivers it to the user.",
  {
    status: z.enum(["NOT_DONE", "DONE", "ALL"]).optional().describe("Filter by status"),
    priority: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]).optional().describe("Filter by priority"),
    project_name: z.string().optional().describe("Filter by project name (partial match)"),
    person_name: z.string().optional().describe("(Deprecated — tasks no longer have direct person links)"),
    due_from: z.string().optional().describe("Due date from (YYYY-MM-DD)"),
    due_to: z.string().optional().describe("Due date to (YYYY-MM-DD)"),
    limit: z.number().int().min(1).max(200).optional().describe("Max results (default 50)"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const conditions = [`t."workspaceId" = $1`, `t."archivedAt" IS NULL`];
    const params: unknown[] = [ws];
    let idx = 2;

    if (args.status && args.status !== "ALL") {
      conditions.push(`t.status = $${idx++}`);
      params.push(args.status);
    }
    if (args.priority) {
      conditions.push(`t.priority = $${idx++}`);
      params.push(args.priority);
    }
    if (args.due_from) {
      conditions.push(`t."dueDate" >= $${idx++}`);
      params.push(args.due_from);
    }
    if (args.due_to) {
      conditions.push(`t."dueDate" <= $${idx++}`);
      params.push(args.due_to + "T23:59:59.999Z");
    }

    let joins = "";
    if (args.project_name) {
      joins += ` JOIN "TaskProject" tp ON tp."taskId" = t.id JOIN "Project" proj ON proj.id = tp."projectId" AND ${projectMatchSQL("proj", idx++)}`;
      params.push(`%${args.project_name}%`);
    }
    const limit = args.limit ?? 50;

    const tasks = await query(
      `SELECT DISTINCT t.id, t.title, t.description, t.status, t.priority,
              t."dueDate", t."scheduledDate", t."completedAt", t."createdAt", t."createdVia",
              a.name AS "assigneeName"
       FROM "Task" t ${joins}
       LEFT JOIN "Person" a ON a.id = t."assigneePersonId" AND a."workspaceId" = t."workspaceId"
       WHERE ${conditions.join(" AND ")}
       ORDER BY t."dueDate" ASC NULLS LAST, t."createdAt" DESC
       LIMIT ${limit}`,
      params
    );

    // Enrich with project names
    if (tasks.length > 0) {
      const ids = tasks.map((t) => t.id);
      const projLinks = await query(
        `SELECT tp."taskId", p.name FROM "TaskProject" tp
         JOIN "Project" p ON p.id = tp."projectId"
         WHERE tp."taskId" = ANY($1)`,
        [ids]
      );

      const projMap = new Map<string, string[]>();
      for (const r of projLinks) {
        const arr = projMap.get(r.taskId as string) ?? [];
        arr.push(r.name as string);
        projMap.set(r.taskId as string, arr);
      }

      for (const t of tasks) {
        (t as Record<string, unknown>).projects = projMap.get(t.id as string) ?? [];
      }
    }

    return { content: [json({ count: tasks.length, tasks })] };
  }
);

// ─── TOOL: get_notes ───────────────────────────────────────

server.tool(
  "get_notes",
  "List and filter notes. Can filter by project, person, date range, and draft status.",
  {
    project_name: z.string().optional().describe("Filter by project name"),
    person_name: z.string().optional().describe("Filter by person name"),
    date_from: z.string().optional().describe("Date from (YYYY-MM-DD)"),
    date_to: z.string().optional().describe("Date to (YYYY-MM-DD)"),
    is_draft: z.boolean().optional().describe("Filter by draft status"),
    query: z.string().optional().describe("Search in title/body"),
    limit: z.number().int().min(1).max(200).optional().describe("Max results (default 30)"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const conditions = [`n."workspaceId" = $1`, `n."archivedAt" IS NULL`];
    const params: unknown[] = [ws];
    let idx = 2;
    let joins = "";

    if (args.is_draft !== undefined) {
      conditions.push(`n."isDraft" = $${idx++}`);
      params.push(args.is_draft);
    }
    if (args.date_from) {
      conditions.push(`n.date >= $${idx++}`);
      params.push(args.date_from);
    }
    if (args.date_to) {
      conditions.push(`n.date <= $${idx++}`);
      params.push(args.date_to + "T23:59:59.999Z");
    }
    if (args.query) {
      conditions.push(`(n.title ILIKE $${idx} OR ${noteBodyMatchSQL("n", idx)})`);
      params.push(`%${args.query}%`);
      idx++;
    }
    if (args.project_name) {
      joins += ` JOIN "NoteProject" np ON np."noteId" = n.id JOIN "Project" proj ON proj.id = np."projectId" AND ${projectMatchSQL("proj", idx++)}`;
      params.push(`%${args.project_name}%`);
    }
    if (args.person_name) {
      joins += ` JOIN "NotePerson" npe ON npe."noteId" = n.id JOIN "Person" per ON per.id = npe."personId" AND per.name ILIKE $${idx++}`;
      params.push(`%${args.person_name}%`);
    }

    const limit = args.limit ?? 30;

    const notes = await query(
      `SELECT DISTINCT n.id, n.title, n.body, n."bodyMd", n.date, n.time, n."isDraft",
              n."locationType", n."locationValue", n."createdAt", n."updatedAt", n."createdVia"
       FROM "Note" n ${joins}
       WHERE ${conditions.join(" AND ")}
       ORDER BY n.date DESC NULLS LAST, n."updatedAt" DESC
       LIMIT ${limit}`,
      params
    );

    // Enrich + extract text — prefer bodyMd (markdown), fall back to TipTap JSON
    const enriched: Record<string, unknown>[] = notes.map((n) => ({
      ...n,
      bodyPreview: noteText(n).slice(0, 500),
      body: undefined,
      bodyMd: undefined,
    }));

    if (notes.length > 0) {
      const ids = notes.map((n) => n.id);
      const [projLinks, personLinks, commentCounts] = await Promise.all([
        query(
          `SELECT np."noteId", p.name FROM "NoteProject" np
           JOIN "Project" p ON p.id = np."projectId" WHERE np."noteId" = ANY($1)`,
          [ids]
        ),
        query(
          `SELECT np."noteId", p.name FROM "NotePerson" np
           JOIN "Person" p ON p.id = np."personId" WHERE np."noteId" = ANY($1)`,
          [ids]
        ),
        query(
          `SELECT "noteId", COUNT(*)::int as count FROM "NoteAnnotation"
           WHERE "noteId" = ANY($1) AND "archivedAt" IS NULL GROUP BY "noteId"`,
          [ids]
        ),
      ]);

      const projMap = new Map<string, string[]>();
      for (const r of projLinks) {
        const arr = projMap.get(r.noteId as string) ?? [];
        arr.push(r.name as string);
        projMap.set(r.noteId as string, arr);
      }
      const personMap = new Map<string, string[]>();
      for (const r of personLinks) {
        const arr = personMap.get(r.noteId as string) ?? [];
        arr.push(r.name as string);
        personMap.set(r.noteId as string, arr);
      }
      const commentMap = new Map<string, number>();
      for (const r of commentCounts) {
        commentMap.set(r.noteId as string, r.count as number);
      }

      for (const n of enriched) {
        n.projects = projMap.get(n.id as string) ?? [];
        n.people = personMap.get(n.id as string) ?? [];
        n.commentCount = commentMap.get(n.id as string) ?? 0;
      }
    }

    return { content: [json({ count: enriched.length, notes: enriched })] };
  }
);

// ─── TOOL: get_task_detail ─────────────────────────────────

server.tool(
  "get_task_detail",
  "Get the full details of a specific task: its dated comments (newest first; they replaced the description), linked projects, notes, and routine info.",
  { task_id: z.string().describe("Task ID") },
  async ({ task_id }) => {
    const ws = getWorkspaceId();

    const tasks = await query(
      `SELECT * FROM "Task" WHERE id = $1 AND "workspaceId" = $2`,
      [task_id, ws]
    );

    if (tasks.length === 0) return { content: [json({ error: "Task not found" })] };
    const task = tasks[0];

    const [projects, routine, note, comments] = await Promise.all([
      query(
        `SELECT p.id, p.name FROM "TaskProject" tp JOIN "Project" p ON p.id = tp."projectId" WHERE tp."taskId" = $1`,
        [task_id]
      ),
      task.routineId
        ? query(`SELECT id, title FROM "Routine" WHERE id = $1`, [task.routineId])
        : Promise.resolve([]),
      task.noteId
        ? query(`SELECT id, title FROM "Note" WHERE id = $1`, [task.noteId])
        : Promise.resolve([]),
      query(
        `SELECT id, text, author, "createdAt", "editedAt" FROM "TaskComment" WHERE "taskId" = $1 AND "archivedAt" IS NULL ORDER BY "createdAt" DESC`,
        [task_id]
      ),
    ]);

    return {
      content: [
        json({
          id: task.id,
          title: task.title,
          comments,
          status: task.status,
          priority: task.priority,
          dueDate: task.dueDate,
          scheduledDate: task.scheduledDate,
          completedAt: task.completedAt,
          createdAt: task.createdAt,
          projects,
          routine: routine[0] ?? null,
          note: note[0] ?? null,
        }),
      ],
    };
  }
);

// ─── TOOL: get_note_detail ─────────────────────────────────

server.tool(
  "get_note_detail",
  "Get the full content of a specific note, including body text, comments, tasks, linked entities, and — for meetings held on Google Meet — Gemini's summary, next steps and details.",
  {
    note_id: z.string().describe("Note ID"),
    include_transcript: z
      .boolean()
      .optional()
      .describe("Also return the full Google Meet transcript (long — only when the summary isn't enough)"),
  },
  async ({ note_id, include_transcript }) => {
    const ws = getWorkspaceId();

    const [notes] = await Promise.all([
      query(
        `SELECT * FROM "Note" WHERE id = $1 AND "workspaceId" = $2`,
        [note_id, ws]
      ),
    ]);

    if (notes.length === 0) return { content: [json({ error: "Note not found" })] };
    const note = notes[0];

    const [comments, tasks, projects, people, meetingRecords, attachments] = await Promise.all([
      query(`SELECT id, "authorName", text, "createdAt" FROM "NoteAnnotation" WHERE "noteId" = $1 AND "archivedAt" IS NULL ORDER BY "createdAt"`, [note_id]),
      query(`SELECT id, title, status, priority, "dueDate" FROM "Task" WHERE "noteId" = $1 ORDER BY "createdAt"`, [note_id]),
      query(`SELECT p.id, p.name FROM "NoteProject" np JOIN "Project" p ON p.id = np."projectId" WHERE np."noteId" = $1`, [note_id]),
      query(`SELECT p.id, p.name FROM "NotePerson" np JOIN "Person" p ON p.id = np."personId" WHERE np."noteId" = $1`, [note_id]),
      query(
        `SELECT "docTitle", "docUrl", "meetingAt", "durationLabel", summary, "nextSteps", details
                ${include_transcript ? ", transcript" : ""}
         FROM "MeetingRecord" WHERE "noteId" = $1 ORDER BY "meetingAt"`,
        [note_id]
      ),
      // NOT-18: Drive documents attached to the note (read them with read_note_attachment).
      query(
        `SELECT id, name, "mimeType" AS type, "webViewLink" AS url, "modifiedTime", source
           FROM "NoteAttachment" WHERE "noteId" = $1 AND "archivedAt" IS NULL ORDER BY "createdAt"`,
        [note_id]
      ),
    ]);

    // Prefer bodyMd (markdown), fall back to extracting text from TipTap JSON
    const bodyText = noteText(note);

    return {
      content: [
        json({
          ...note,
          bodyText,
          bodyMd: note.bodyMd ?? undefined,
          body: undefined,
          comments,
          tasks,
          projects,
          people,
          meeting_records: meetingRecords,
          attachments,
        }),
      ],
    };
  }
);

// ─── TOOL: read_note_attachment ────────────────────────────

server.tool(
  "read_note_attachment",
  "Read the content of a Google Drive document attached to a note (listed under `attachments` by get_note_detail): Google Docs as Markdown, Sheets as CSV, Slides and PDFs as text. Read on demand; long documents are truncated.",
  {
    note_id: z.string().describe("Note ID"),
    attachment_id: z.string().describe("Attachment ID, from get_note_detail's attachments"),
  },
  async (args) => {
    // The note must be in this workspace before the app reads Drive for it.
    const rows = await query(
      `SELECT a.id FROM "NoteAttachment" a JOIN "Note" n ON n.id = a."noteId"
        WHERE a.id = $1 AND a."noteId" = $2 AND n."workspaceId" = $3 AND a."archivedAt" IS NULL`,
      [args.attachment_id, args.note_id, getWorkspaceId()]
    );
    if (rows.length === 0) return { content: [json({ success: false, error: "Attachment not found" })], isError: true };
    return callApp("read_note_attachment", args);
  }
);

// ─── TOOL: get_people ──────────────────────────────────────

server.tool(
  "get_people",
  "List people (contacts). Optionally search by name, email, company.",
  {
    query: z.string().optional().describe("Search query"),
    include_archived: z.boolean().optional().describe("Include archived"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const conditions = [`"workspaceId" = $1`];
    const params: unknown[] = [ws];
    let idx = 2;

    if (!args.include_archived) conditions.push(`"archivedAt" IS NULL`);
    if (args.query) {
      conditions.push(`(name ILIKE $${idx} OR email ILIKE $${idx} OR company ILIKE $${idx} OR title ILIKE $${idx} OR bio ILIKE $${idx})`);
      params.push(`%${args.query}%`);
      idx++;
    }

    const people = await query(
      `SELECT id, name, email, phone, company, title, bio,
              linkedin, twitter, instagram, facebook, "threeLetterCode", "createdVia"
       FROM "Person"
       WHERE ${conditions.join(" AND ")}
       ORDER BY name
       LIMIT 100`,
      params
    );

    return { content: [json({ count: people.length, people })] };
  }
);

// ─── TOOL: get_person_context ──────────────────────────────

server.tool(
  "get_person_context",
  "Get everything about a person: their details, tasks, notes, projects, and recent activity. Use this to understand the full context of your relationship with someone.",
  { person_name: z.string().describe("Person name (partial match)") },
  async ({ person_name }) => {
    const ws = getWorkspaceId();

    const people = await query(
      `SELECT * FROM "Person" WHERE "workspaceId" = $1 AND name ILIKE $2 AND "archivedAt" IS NULL LIMIT 1`,
      [ws, `%${person_name}%`]
    );

    if (people.length === 0) return { content: [json({ error: "Person not found" })] };
    const person = people[0];
    const pid = person.id as string;

    const [tasks, notes, projects] = await Promise.all([
      query(
        `SELECT t.id, t.title, t.status, t.priority, t."dueDate", t."completedAt"
         FROM "Task" t
         JOIN "TaskProject" tp ON tp."taskId" = t.id
         JOIN "ProjectPerson" pp ON pp."projectId" = tp."projectId"
         WHERE pp."personId" = $1 AND t."archivedAt" IS NULL
         ORDER BY t."dueDate" ASC NULLS LAST`,
        [pid]
      ),
      query(
        `SELECT n.id, n.title, n.date, n."isDraft"
         FROM "NotePerson" np JOIN "Note" n ON n.id = np."noteId"
         WHERE np."personId" = $1 AND n."archivedAt" IS NULL
         ORDER BY n.date DESC NULLS LAST`,
        [pid]
      ),
      query(
        `SELECT p.id, p.name, p.status
         FROM "ProjectPerson" pp JOIN "Project" p ON p.id = pp."projectId"
         WHERE pp."personId" = $1`,
        [pid]
      ),
    ]);

    const pendingTasks = tasks.filter((t) => t.status === "NOT_DONE");
    const completedTasks = tasks.filter((t) => t.status === "DONE");

    return {
      content: [
        json({
          person: {
            id: person.id,
            name: person.name,
            email: person.email,
            phone: person.phone,
            company: person.company,
            title: person.title,
            bio: person.bio,
            linkedin: person.linkedin,
            twitter: person.twitter,
          },
          pendingTasks: { count: pendingTasks.length, tasks: pendingTasks },
          completedTasks: { count: completedTasks.length, tasks: completedTasks },
          notes: { count: notes.length, notes },
          projects: { count: projects.length, projects },
        }),
      ],
    };
  }
);

// ─── TOOL: get_project_context ─────────────────────────────

server.tool(
  "get_project_context",
  `Get everything about a project: its stable slug, tasks, notes, people (with their role in the project and
emails for Gmail search), email domains, resources (Drive folders, Git repos, local folders / Claude Code,
URLs, infra services, Grist docs, Gmail labels, WhatsApp groups) and a progress summary.
Includes data from sub-projects (consolidated view).
People include email addresses — use these (and the email domains) to search Gmail for relevant emails about this project.`,
  { project_name: z.string().describe("Project name, alias or slug (e.g. 'acme/geral'); partial match") },
  async ({ project_name }) => {
    const ws = getWorkspaceId();
    const q = project_name.trim();

    // An exact slug wins; then an exact name or alias; then a partial match.
    const projects = await query(
      `SELECT * FROM "Project" WHERE "workspaceId" = $1 AND ${projectMatchSQL('"Project"', 2)}
       ORDER BY ("Project".slug = lower($3)) DESC, ("Project"."archivedAt" IS NULL) DESC,
                (normalize("Project".name, NFC) ILIKE normalize($3::text, NFC)) DESC,
                "Project"."isFavorite" DESC, "Project"."createdAt" DESC
       LIMIT 1`,
      [ws, `%${q}%`, q]
    );

    if (projects.length === 0) return { content: [json({ error: "Project not found" })] };
    const project = projects[0];
    const pid = project.id as string;

    // Get child project IDs for consolidated view
    const children = await query(
      `SELECT id, name, slug FROM "Project" WHERE "parentId" = $1 AND "workspaceId" = $2 AND "archivedAt" IS NULL`,
      [pid, ws]
    );
    const allIds = [pid, ...children.map((c) => c.id as string)];

    const [tasks, notes, people, resources] = await Promise.all([
      query(
        `SELECT DISTINCT t.id, t.title, t.status, t.priority, t."dueDate", t."completedAt"
         FROM "TaskProject" tp JOIN "Task" t ON t.id = tp."taskId"
         WHERE tp."projectId" = ANY($1) AND t."workspaceId" = $2 AND t."archivedAt" IS NULL
         ORDER BY t.status ASC, t."dueDate" ASC NULLS LAST`,
        [allIds, ws]
      ),
      query(
        `SELECT DISTINCT n.id, n.title, n.date, n."isDraft"
         FROM "NoteProject" np JOIN "Note" n ON n.id = np."noteId"
         WHERE np."projectId" = ANY($1) AND n."workspaceId" = $2 AND n."archivedAt" IS NULL
         ORDER BY n.date DESC NULLS LAST`,
        [allIds, ws]
      ),
      query(
        `SELECT DISTINCT ON (p.id) p.id, p.name, p.email, p.phone, p.company, p.title as role,
                lower(pp.role::text) as project_role, p.linkedin
         FROM "ProjectPerson" pp JOIN "Person" p ON p.id = pp."personId"
         WHERE pp."projectId" = ANY($1) AND p."workspaceId" = $2 AND p."archivedAt" IS NULL
         ORDER BY p.id, (pp."projectId" = $3) DESC`,
        [allIds, ws, pid]
      ),
      query(
        `SELECT r.id, r.type, r.label, r.url, r.value, r."externalId" as external_id, pr.slug as project_slug
         FROM "ProjectResource" r JOIN "Project" pr ON pr.id = r."projectId"
         WHERE r."projectId" = ANY($1) AND r."workspaceId" = $2 AND r."archivedAt" IS NULL
         ORDER BY (r."projectId" = $3) DESC, r.position ASC, r."createdAt" ASC`,
        [allIds, ws, pid]
      ),
    ]);

    const pending = tasks.filter((t) => t.status === "NOT_DONE");
    const done = tasks.filter((t) => t.status === "DONE");

    // Build Gmail search hints from people emails and the project's email domains
    const emailAddresses = people.filter((p) => p.email).map((p) => p.email as string);
    const domains = ((project.emailDomains as string[] | null) ?? []).map((d) => `@${d}`);
    const senders = [...emailAddresses, ...domains];
    const nameHint = (project.name as string).split(" ").slice(0, 3).join(" ");
    const gmailSearchHint = senders.length > 0
      ? `To find related emails, use gmail_search_messages with: from:(${senders.join(" OR ")}) OR to:(${senders.join(" OR ")}) ${nameHint}`
      : `To find related emails, use gmail_search_messages with: ${nameHint}`;

    return {
      content: [
        json({
          project: {
            id: project.id, slug: project.slug, name: project.name, aliases: project.aliases ?? [],
            description: project.description, status: project.status, parentId: project.parentId,
            email_domains: project.emailDomains ?? [],
          },
          subProjects: children.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
          progress: {
            total: tasks.length,
            done: done.length,
            pending: pending.length,
            percentage: tasks.length > 0 ? Math.round((done.length / tasks.length) * 100) : 0,
          },
          pendingTasks: pending,
          completedTasks: done.slice(0, 20),
          notes: notes,
          people: people,
          resources: resources.map((r) => ({ ...r, type: String(r.type).toLowerCase() })),
          gmail_search_hint: gmailSearchHint,
        }),
      ],
    };
  }
);

// ─── TOOL: get_projects ────────────────────────────────────

server.tool(
  "get_projects",
  "List all projects with task count summaries.",
  { include_archived: z.boolean().optional() },
  async (args) => {
    const ws = getWorkspaceId();
    const archiveFilter = args.include_archived ? "" : `AND p."archivedAt" IS NULL`;

    const projects = await query(
      `SELECT p.id, p.slug, p.name, p.description, p.status, p."parentId", p."createdAt", p."createdVia", p."emailDomains" as email_domains,
              COUNT(CASE WHEN t.status = 'NOT_DONE' AND t."archivedAt" IS NULL THEN 1 END)::int as pending_tasks,
              COUNT(CASE WHEN t.status = 'DONE' THEN 1 END)::int as done_tasks
       FROM "Project" p
       LEFT JOIN "TaskProject" tp ON tp."projectId" = p.id
       LEFT JOIN "Task" t ON t.id = tp."taskId"
       WHERE p."workspaceId" = $1 ${archiveFilter}
       GROUP BY p.id
       ORDER BY p.name`,
      [ws]
    );

    // Build hierarchy: attach children to parents
    const projectMap = new Map<string, Record<string, unknown>>();
    for (const p of projects) {
      projectMap.set(p.id as string, { ...p, children: [] });
    }
    for (const p of projects) {
      if (p.parentId && projectMap.has(p.parentId as string)) {
        const parent = projectMap.get(p.parentId as string)!;
        (parent.children as unknown[]).push({ id: p.id, slug: p.slug, name: p.name, pending_tasks: p.pending_tasks, done_tasks: p.done_tasks });
      }
    }

    return { content: [json({ count: projects.length, projects })] };
  }
);

// ─── TOOL: get_daily_summary ───────────────────────────────

server.tool(
  "get_daily_summary",
  "Get a summary of what happened on a specific date: journal entries, tasks completed, notes from that day. Useful to recall what happened on any given day. style 'voice' returns a few short spoken sentences instead (\"You have 4 tasks today, the first is …\").",
  {
    date: z.string().describe("Date (YYYY-MM-DD), defaults to today").optional(),
    style: z.enum(["full", "voice"]).optional().describe("'voice': short spoken sentences for use in the car (default 'full')"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const today = await workspaceToday(ws);
    const date = args.date ?? today;
    const dateStart = `${date}T00:00:00.000Z`;
    const dateEnd = `${date}T23:59:59.999Z`;

    const [journal, tasksCompleted, tasksDue, notes] = await Promise.all([
      query(
        `SELECT "eventType", "entityType", "entityId", metadata, "createdAt"
         FROM "JournalEntry"
         WHERE "workspaceId" = $1 AND date >= $2 AND date <= $3
         ORDER BY "createdAt"`,
        [ws, dateStart, dateEnd]
      ),
      query(
        `SELECT id, title, priority FROM "Task"
         WHERE "workspaceId" = $1 AND "completedAt" >= $2 AND "completedAt" <= $3`,
        [ws, dateStart, dateEnd]
      ),
      query(
        `SELECT id, title, status, priority FROM "Task"
         WHERE "workspaceId" = $1 AND "dueDate" >= $2 AND "dueDate" <= $3 AND "archivedAt" IS NULL`,
        [ws, dateStart, dateEnd]
      ),
      query(
        `SELECT id, title, body, "bodyMd", time, "locationType", "locationValue", "isDraft"
         FROM "Note"
         WHERE "workspaceId" = $1 AND date >= $2 AND date <= $3 AND "archivedAt" IS NULL
         ORDER BY time ASC NULLS LAST`,
        [ws, dateStart, dateEnd]
      ),
    ]);

    if (args.style === "voice") {
      // Open tasks of that day (scheduled or due) and today's overdue count.
      const [open, overdue] = await Promise.all([
        query(
          `SELECT id, title, priority FROM "Task"
           WHERE "workspaceId" = $1 AND "archivedAt" IS NULL AND status = 'NOT_DONE'
             AND (("scheduledDate" >= $2 AND "scheduledDate" <= $3) OR ("scheduledDate" IS NULL AND "dueDate" >= $2 AND "dueDate" <= $3))`,
          [ws, dateStart, dateEnd]
        ),
        date === today
          ? query<{ n: number }>(
              `SELECT COUNT(*)::int AS n FROM "Task"
               WHERE "workspaceId" = $1 AND "archivedAt" IS NULL AND status = 'NOT_DONE'
                 AND COALESCE("scheduledDate", "dueDate") < $2`,
              [ws, dateStart]
            )
          : Promise.resolve([{ n: 0 }]),
      ]);
      const spoken = spokenDailySummary({
        date, today,
        openTasks: open,
        overdueCount: Number(overdue[0]?.n ?? 0),
        meetings: notes.filter((n) => n.time),
        completed: tasksCompleted,
        notesCount: notes.length,
      });
      return { content: [json({ style: "voice", date, spoken, tasks_today: open.length, completed: tasksCompleted.length })] };
    }

    const notesWithText = notes.map((n) => ({
      ...n,
      bodyPreview: noteText(n).slice(0, 300),
      body: undefined,
      bodyMd: undefined,
    }));

    return {
      content: [
        json({
          date,
          journal: { count: journal.length, entries: journal },
          tasksCompleted: { count: tasksCompleted.length, tasks: tasksCompleted },
          tasksDue: { count: tasksDue.length, tasks: tasksDue },
          notes: { count: notesWithText.length, notes: notesWithText },
        }),
      ],
    };
  }
);

// ─── TOOL: get_routines ────────────────────────────────────

server.tool(
  "get_routines",
  "List recurring routines (habits, recurring tasks). Shows status, frequency, and recent task history.",
  { status: z.enum(["ACTIVE", "PAUSED", "ALL"]).optional() },
  async (args) => {
    const ws = getWorkspaceId();
    const statusFilter = args.status && args.status !== "ALL"
      ? `AND r.status = '${args.status}'`
      : `AND r.status != 'ARCHIVED'`;

    const routines = await query(
      `SELECT r.*,
              COUNT(CASE WHEN t.status = 'DONE' THEN 1 END)::int as completed_count,
              COUNT(CASE WHEN t.status = 'NOT_DONE' AND t."archivedAt" IS NULL THEN 1 END)::int as pending_count,
              MAX(t."completedAt") as last_completed
       FROM "Routine" r
       LEFT JOIN "Task" t ON t."routineId" = r.id
       WHERE r."workspaceId" = $1 ${statusFilter}
       GROUP BY r.id
       ORDER BY r.title`,
      [ws]
    );

    return { content: [json({ count: routines.length, routines })] };
  }
);

// ─── TOOL: create_task ─────────────────────────────────────

server.tool(
  "create_task",
  "Create a new task. Can optionally link to a project. Use due_date for deadline, scheduled_date for the day to work on it. Set assignee_name when SOMEONE ELSE is going to deliver it to the user (\"Ana will send the contract by Friday\"): that creates a follow-up instead of the user's own task, due_date is the deadline they agreed to and scheduled_date when to remind the user (default: the day after due_date, or in 14 days).",
  {
    title: z.string().describe("Task title"),
    description: z.string().optional().describe("Becomes the task's first dated comment"),
    priority: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]).optional().describe("Ignored for follow-ups"),
    due_date: z.string().optional().describe("Due date (YYYY-MM-DD); for a follow-up, the deadline the person agreed to"),
    scheduled_date: z.string().optional().describe("Scheduled date — the day to work on this task (YYYY-MM-DD); for a follow-up, when to remind the user"),
    project_name: z.string().optional().describe("Link to project by name, alias or slug. Omitted: Kogno routes it from cwd / emails / the assignee when one project is certain"),
    cwd: z.string().optional().describe("UNI-04: the agent's working folder (e.g. the Claude Code session folder). Without project_name, Kogno links the project that folder belongs to"),
    emails: z.array(z.string()).optional().describe("UNI-04: addresses involved (attendees, sender). Without project_name, a project's email domain or members decide"),
    assignee_name: z.string().optional().describe("Optional. Name of the person who will deliver it (makes it a follow-up). Omit for the user's own tasks."),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("create_task", args)
);

// ─── TOOL: create_note ─────────────────────────────────────

server.tool(
  "create_note",
  "Create a note. Body is markdown. For a meeting agenda (pauta) use create_meeting_agenda instead, so it shows under Agendas. Notes written because the user asked keep the default source 'human'; pass source 'agent' only for your own background memory notes, which the app hides from the user.",
  {
    title: z.string().describe("Note title"),
    body_text: z.string().optional().describe("Note body as markdown text"),
    date: z.string().optional().describe("Date (YYYY-MM-DD)"),
    is_draft: z.boolean().optional().describe("Create as draft (default false). Drafts are what the app lists as Agendas."),
    project_name: z.string().optional().describe("Link to project by name, alias or slug. Omitted: Kogno routes it from cwd / emails / the person when one project is certain"),
    person_name: z.string().optional().describe("Link to person by name"),
    cwd: z.string().optional().describe("UNI-04: the agent's working folder (e.g. the Claude Code session folder). Without project_name, Kogno links the project that folder belongs to"),
    emails: z.array(z.string()).optional().describe("UNI-04: addresses involved (attendees, sender). Without project_name, a project's email domain or members decide"),
    source: z.string().optional().describe("'human' (default) for notes the user asked for; 'agent' for hidden background memory notes"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("create_note", args)
);

// ─── Meeting agendas ───────────────────────────────────────
// An agenda is a draft note: the app lists open drafts under "Agendas" and
// turns them into minutes once the meeting happens.

function noteUrl(id: string): string {
  const base = process.env.MCP_PUBLIC_URL || process.env.APP_URL || process.env.BETTER_AUTH_URL || process.env.AUTH_URL || "http://localhost:3000";
  return `${base.replace(/\/$/, "")}/notes/${id}`;
}

server.tool(
  "create_meeting_agenda",
  "Create a meeting agenda (pauta) that the user sees under Agendas in Kogno. Use this whenever the user asks to prepare, draft, save or register an agenda or the points to discuss in a meeting, even if the meeting has no date yet, and whether the conversation happens by voice or text. Pass each discussion point as its own item. Returns the projects and people that could not be linked, with candidates, so you can ask the user.",
  {
    title: z.string().describe("Short meeting title, e.g. 'Meeting with the accountant about taxes'"),
    items: z.array(z.string()).optional().describe("The discussion points, one per item, in the order to discuss them"),
    notes: z.string().optional().describe("Extra context in markdown, placed after the points (goals, background, questions to ask)"),
    date: z.string().optional().describe("Meeting date (YYYY-MM-DD), if known"),
    time: z.string().optional().describe("Meeting start time (HH:MM, 24h), if known"),
    location_type: z.enum(["LOCATION", "VIDEO_CALL", "VOICE_CALL"]).optional().describe("How the meeting happens"),
    location: z.string().optional().describe("Address, meeting link or phone number"),
    people: z.array(z.string()).optional().describe("Names of the people attending (existing contacts)"),
    projects: z.array(z.string()).optional().describe("Project names this meeting is about; 'Parent > Child' for a sub-project"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("create_meeting_agenda", args)
);

server.tool(
  "add_agenda_items",
  "Add discussion points to a meeting agenda that already exists. Find it by agenda_id, or by a few words of its title. Points are appended after the existing ones.",
  {
    agenda_id: z.string().optional().describe("Agenda id, from create_meeting_agenda or get_agendas"),
    title_query: z.string().optional().describe("Words from the agenda title, used when there is no id"),
    items: z.array(z.string()).min(1).describe("New discussion points, one per item"),
    people: z.array(z.string()).optional().describe("More attendees to link"),
    projects: z.array(z.string()).optional().describe("More projects to link"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("add_agenda_items", args)
);

server.tool(
  "get_agendas",
  "List the meeting agendas (pautas) that are still open, i.e. prepared but not yet turned into minutes. Includes the agenda text, date, people and projects.",
  {
    query: z.string().optional().describe("Filter by words in the title or body"),
    limit: z.number().int().min(1).max(200).optional().describe("Max results (default 20)"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const params: unknown[] = [ws];
    let filter = "";
    if (args.query) {
      params.push(`%${args.query}%`);
      filter = `AND (n.title ILIKE $2 OR ${noteBodyMatchSQL("n", 2)})`;
    }
    params.push(args.limit ?? 20);
    const rows = await query(
      `SELECT n.id, n.title, n.date, n.time, n."locationType", n."locationValue", n."bodyMd", n."updatedAt", n."createdVia",
              ARRAY_AGG(DISTINCT per.name) FILTER (WHERE per.name IS NOT NULL) AS people,
              ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) AS projects
         FROM "Note" n
         LEFT JOIN "NotePerson" npe ON npe."noteId" = n.id
         LEFT JOIN "Person" per ON per.id = npe."personId"
         LEFT JOIN "NoteProject" np ON np."noteId" = n.id
         LEFT JOIN "Project" proj ON proj.id = np."projectId"
        WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL AND n."isDraft" = true
          AND n."needsReview" = false AND n.source <> 'agent' ${filter}
        GROUP BY n.id
        ORDER BY n.date ASC NULLS LAST, n."updatedAt" DESC
        LIMIT $${params.length}`,
      params
    );
    return { content: [json({ count: rows.length, agendas: rows.map((r) => ({ ...r, url: noteUrl(r.id as string) })) })] };
  }
);

// ─── TOOL: get_upcoming ────────────────────────────────────

server.tool(
  "get_upcoming",
  "Get upcoming tasks and scheduled notes for the next N days. Great for daily planning and understanding what's ahead.",
  { days: z.number().int().min(1).max(365).optional().describe("Number of days to look ahead (default 7)") },
  async (args) => {
    const ws = getWorkspaceId();
    const days = args.days ?? 7;
    // All-day dates (midnight UTC) from the user's today to today + days.
    const today = await workspaceToday(ws);
    const lastDay = addDays(today, days);
    const from = `${today}T00:00:00.000Z`;
    const to = `${lastDay}T23:59:59.999Z`;

    const [tasksDue, tasksScheduled, notes] = await Promise.all([
      query(
        `SELECT t.id, t.title, t.status, t.priority, t."dueDate"
         FROM "Task" t
         WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL AND t.status = 'NOT_DONE'
           AND t."dueDate" >= $2 AND t."dueDate" <= $3
         ORDER BY t."dueDate" ASC`,
        [ws, from, to]
      ),
      query(
        `SELECT t.id, t.title, t.status, t.priority, t."scheduledDate"
         FROM "Task" t
         WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL AND t.status = 'NOT_DONE'
           AND t."scheduledDate" >= $2 AND t."scheduledDate" <= $3
         ORDER BY t."scheduledDate" ASC`,
        [ws, from, to]
      ),
      query(
        `SELECT n.id, n.title, n.date, n.time, n."locationType", n."locationValue"
         FROM "Note" n
         WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL AND n."isDraft" = false
           AND n.date >= $2 AND n.date <= $3
         ORDER BY n.date ASC, n.time ASC NULLS LAST`,
        [ws, from, to]
      ),
    ]);

    // Also get overdue tasks
    const overdue = await query(
      `SELECT id, title, priority, "dueDate"
       FROM "Task"
       WHERE "workspaceId" = $1 AND "archivedAt" IS NULL AND status = 'NOT_DONE'
         AND "dueDate" < $2
       ORDER BY "dueDate" ASC`,
      [ws, from]
    );

    return {
      content: [
        json({
          period: { from: today, to: lastDay, days },
          overdue: { count: overdue.length, tasks: overdue },
          tasksDue: { count: tasksDue.length, tasks: tasksDue },
          tasksScheduled: { count: tasksScheduled.length, tasks: tasksScheduled },
          notes: { count: notes.length, notes },
        }),
      ],
    };
  }
);

// ─── TOOL: create_routine ─────────────────────────────────

server.tool(
  "create_routine",
  "Create a new recurring routine (habit, recurring task).",
  {
    title: z.string().describe("Routine title"),
    description: z.string().optional().describe("Routine description"),
    priority: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]).optional(),
    repeat_type: z.enum(["DAILY", "WEEKLY", "MONTHLY"]).describe("Repeat frequency"),
    repeat_interval: z.number().optional().describe("Repeat every N periods (default 1)"),
    repeat_days: z.array(z.number()).optional().describe("Weekdays array (0=Sun, 6=Sat) for WEEKLY"),
    repeat_month_by: z.enum(["DAY_OF_MONTH", "DAY_OF_WEEK"]).optional().describe("For MONTHLY routines"),
    start_date: z.string().optional().describe("Start date (YYYY-MM-DD), default today"),
    end_date: z.string().optional().describe("End date (YYYY-MM-DD)"),
    repeat_from: z.enum(["SCHEDULE", "COMPLETION"]).optional().describe("SCHEDULE (default): on fixed dates. COMPLETION: the next one counts from the day the last was done (backups, check-ups)"),
    important: z.boolean().optional().describe("Its tasks are starred: they can't wait, and Today shows them in the project's focus. false removes it"),
    project_name: z.string().optional().describe("Link to project by name"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("create_routine", args)
);

// ─── TOOL: update_routine ─────────────────────────────────

server.tool(
  "update_routine",
  "Update an existing routine. Only provided fields are changed.",
  {
    routine_id: z.string().describe("Routine ID"),
    title: z.string().optional(),
    description: z.string().optional(),
    priority: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]).optional(),
    status: z.enum(["ACTIVE", "PAUSED"]).optional(),
    repeat_type: z.enum(["DAILY", "WEEKLY", "MONTHLY"]).optional(),
    repeat_interval: z.number().optional(),
    repeat_days: z.array(z.number()).optional(),
    start_date: z.string().optional().describe("Start date (YYYY-MM-DD)"),
    end_date: z.string().optional().describe("End date (YYYY-MM-DD)"),
    repeat_from: z.enum(["SCHEDULE", "COMPLETION"]).optional().describe("SCHEDULE (default): on fixed dates. COMPLETION: the next one counts from the day the last was done (backups, check-ups)"),
    important: z.boolean().optional().describe("Its tasks are starred: they can't wait, and Today shows them in the project's focus. false removes it"),
    project_name: z.string().optional().describe("Link to project by name"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("update_routine", args)
);

// ─── TOOL: archive_routine ────────────────────────────────

server.tool(
  "archive_routine",
  "Archive a routine (soft delete).",
  { routine_id: z.string().describe("Routine ID") },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("archive_routine", args)
);

// ─── TOOL: update_task ────────────────────────────────────

server.tool(
  "update_task",
  "Update an existing task. Only provided fields are changed. Can change status, priority, dates, project link.",
  {
    task_id: z.string().describe("Task ID"),
    title: z.string().optional(),
    description: z.string().optional().describe("Added to the task as a new dated comment (tasks have comments, not a description)"),
    priority: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]).optional(),
    status: z.enum(["NOT_DONE", "DONE"]).optional(),
    due_date: z.string().optional().describe("Due date (YYYY-MM-DD)"),
    scheduled_date: z.string().optional().describe("Scheduled date (YYYY-MM-DD)"),
    project_name: z.string().optional().describe("Replace project link by name"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("update_task", args)
);

// ─── TOOL: add_task_comment (TSK-20) ──────────────────────

server.tool(
  "add_task_comment",
  "Add a dated comment to a task, signed as Claude: what was done, found or decided. Tasks keep comments (newest first) instead of a description; get_task_detail returns them.",
  {
    task_id: z.string().describe("Task ID"),
    text: z.string().describe("The comment"),
  },
  (args) => callApp("add_task_comment", args)
);

// ─── TOOLS: goals and focus (FOC-04) ────────────────────────────────

server.tool(
  "get_focus",
  "The user's goals and this week's focus plan. Goals: how much each project gets (minutes per day … year), minutes worked this period, and whether this week's plan covers the goal's pace. Week plan: each day's quota per project (no start time) and what was worked. Also the projects out of focus (open tasks, no goal), likely to stall.",
  { week: z.string().optional().describe("Any day of the week to show (YYYY-MM-DD); default this week") },
  (args) => callApp("get_focus", args)
);

server.tool(
  "set_focus",
  "Set, change or remove a project's goal: how much time it gets (minutes per day … year; on a parent it covers its sub-projects) and how often to review it. target_minutes 0 removes the goal. Only the fields given change. The days and quotas are the week's focus plan: plan_focus_week.",
  {
    project_name: z.string().describe("Project or parent project (resolved by name)"),
    target_minutes: z.number().int().min(0).optional().describe("Minutes per `per`; 0 removes the goal"),
    per: z.enum(["day", "week", "month", "bimester", "quarter", "semester", "year"]).optional(),
    review_every: z.enum(["week", "month", "bimester", "quarter", "semester", "year"]).nullable().optional(),
    kind: z.enum(["reserved_time", "hours_to_meet"]).optional().describe("reserved_time: the time is set aside; finishing the day's tasks early meets the day and a missed day leaves no debt. hours_to_meet (default): what a day misses moves to the quota days left in the period, and extra time counts"),
  },
  (args) => callApp("set_focus", args)
);

server.tool(
  "plan_focus_week",
  "Plan the week's focus: a daily quota of minutes per project (no start time; done any time that day). The plan is made fresh each week; copy_previous_week starts from last week's quotas. A quota of 0 removes that day. Only the days given change.",
  {
    week: z.string().optional().describe("Any day of the week to plan (YYYY-MM-DD); default this week"),
    copy_previous_week: z.boolean().optional().describe("First copy last week's quotas into empty days"),
    quotas: z.array(z.object({
      project_name: z.string(),
      minutes_by_day: z.record(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]), z.number().int().min(0).max(480)).describe("e.g. { mon: 90, wed: 90 }"),
    })).optional(),
  },
  (args) => callApp("plan_focus_week", args)
);

// ─── TOOLS: tracks (TRK-02: steps in order, no dates) ─────

server.tool(
  "create_track",
  "Create a track: an ordered list of steps (a course, a learning plan, a sequence). All steps are created in one call, in order and with no dates: only the next open step shows in Tasks and at the top of the project's focus session; Focus decides when the work happens.",
  {
    name: z.string().describe("Track name, e.g. 'Course: lesson 3'"),
    short_name: z.string().optional().describe("Short label for the task cards, e.g. 'PostHog' (shown as 'PostHog · 3/6')"),
    goal: z.string().optional().describe("What the user wants to get out of it"),
    project_name: z.string().optional().describe("Project for the steps (resolved by name); its goal sets the forecast"),
    steps: z.array(z.object({
      title: z.string(),
      description: z.string().optional().describe("Instructions, links"),
      estimate_minutes: z.number().int().positive().optional(),
    })).min(1).max(365).describe("The steps in order"),
  },
  (args) => callApp("create_track", args)
);

server.tool(
  "get_track",
  "A track's progress, next step, minutes left and the forecast end at its project goal's pace (shared by the active tracks under that goal; null without a goal). Without track_id or name, lists the active and paused tracks.",
  {
    track_id: z.string().optional(),
    name: z.string().optional().describe("Find by (part of) the name or short name"),
    status: z.enum(["ACTIVE", "PAUSED", "DONE"]).optional().describe("When listing"),
    steps_limit: z.number().int().min(0).max(365).optional().describe("Steps to return (default 20)"),
    steps_offset: z.number().int().min(0).optional(),
  },
  (args) => callApp("get_track", args)
);

server.tool(
  "update_track",
  "Change a track: rename it, pause it (its next step leaves Tasks), resume it, mark it done, add steps or reorder the open ones. Mark steps done with update_task.",
  {
    track_id: z.string().optional(),
    name_query: z.string().optional().describe("Find the track by name instead of track_id"),
    name: z.string().optional().describe("New name"),
    short_name: z.string().optional(),
    goal: z.string().optional(),
    status: z.enum(["active", "paused", "done"]).optional(),
    add_steps: z.array(z.object({
      title: z.string(),
      description: z.string().optional(),
      estimate_minutes: z.number().int().positive().optional(),
      after_order: z.number().int().min(0).optional().describe("Insert after this step number; default at the end"),
    })).optional(),
    reorder: z.array(z.string()).optional().describe("Task ids of ALL the open steps in the new order"),
  },
  (args) => callApp("update_track", args)
);

// ─── TOOL: archive_task ───────────────────────────────────

server.tool(
  "archive_task",
  "Archive a task (soft delete).",
  { task_id: z.string().describe("Task ID") },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("archive_task", args)
);

// ─── TOOL: update_note ────────────────────────────────────

server.tool(
  "update_note",
  "Update an existing note. Only provided fields are changed. Can update body, draft status, project/person links.",
  {
    note_id: z.string().describe("Note ID"),
    title: z.string().optional(),
    body_text: z.string().optional().describe("New body as markdown text"),
    date: z.string().optional().describe("Date (YYYY-MM-DD)"),
    is_draft: z.boolean().optional().describe("Draft status"),
    project_name: z.string().optional().describe("Replace project link by name"),
    person_name: z.string().optional().describe("Replace person link by name"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("update_note", args)
);

// ─── TOOL: archive_note ───────────────────────────────────

server.tool(
  "archive_note",
  "Archive a note (soft delete).",
  { note_id: z.string().describe("Note ID") },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("archive_note", args)
);

// ─── TOOL: create_person ──────────────────────────────────

server.tool(
  "create_person",
  "Create a new person (contact).",
  {
    name: z.string().describe("Person name"),
    email: z.string().optional(),
    phone: z.string().optional(),
    company: z.string().optional(),
    title: z.string().optional().describe("Job title"),
    bio: z.string().optional(),
    linkedin: z.string().optional(),
    twitter: z.string().optional(),
    instagram: z.string().optional(),
    facebook: z.string().optional(),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("create_person", args)
);

// ─── TOOL: update_person ──────────────────────────────────

server.tool(
  "update_person",
  "Update an existing person (contact). Only provided fields are changed.",
  {
    person_id: z.string().describe("Person ID"),
    name: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    company: z.string().optional(),
    title: z.string().optional().describe("Job title"),
    bio: z.string().optional(),
    linkedin: z.string().optional(),
    twitter: z.string().optional(),
    instagram: z.string().optional(),
    facebook: z.string().optional(),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("update_person", args)
);

// ─── TOOL: archive_person ─────────────────────────────────

server.tool(
  "archive_person",
  "Archive a person (soft delete).",
  { person_id: z.string().describe("Person ID") },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("archive_person", args)
);

// ─── TOOL: create_project ─────────────────────────────────

const RESOURCE_TYPE = z.enum(["drive_folder", "cloud_folder", "git_repo", "local_folder", "url", "infra_service", "grist_doc", "gmail_label", "whatsapp_group"]);
const RESOURCE_INPUT = z.object({
  type: RESOURCE_TYPE.optional().describe("Guessed from the url when omitted"),
  url: z.string().optional().describe("Link to open (Drive folder, repo, service, Grist doc, group invite…)"),
  value: z.string().optional().describe("Non-link identifier: local path, Gmail label, service name"),
  label: z.string().optional().describe("Display name; a Drive folder gets its real name when omitted"),
});
const PROJECT_ROLE = z.enum(["client", "partner", "accountant", "lawyer", "supplier", "other"]);

server.tool(
  "create_project",
  `Create a new project. Can optionally link to a parent project (its group). Returns the project's stable slug.
Where do the files live? (UNI-09) Ask the user and pass folder: { mode: "new" } creates a Drive folder named after
the project inside the group's Drive folder (or My Drive) and writes .kogno.json in it; { mode: "existing", url }
links a Drive folder; { mode: "none" } says explicitly there is none. Without folder, the project is created and
folder_suggestion says what "new" would do — offer it to the user.`,
  {
    name: z.string().describe("Project name"),
    description: z.string().optional(),
    status: z.enum(["ACTIVE", "ON_HOLD", "DONE"]).optional(),
    parent_project_name: z.string().optional().describe("Link to parent project by name"),
    email_domains: z.array(z.string()).optional().describe("Email domains of the project's organisations, e.g. ['acme.pt']"),
    resources: z.array(RESOURCE_INPUT).optional().describe("Folders and links to attach (Drive folder, repo, local folder…)"),
    folder: z.object({
      mode: z.enum(["new", "existing", "none"]),
      url: z.string().optional().describe("existing: the Drive folder link"),
      parent_url: z.string().optional().describe("new: the Drive folder to create it in (default: the group's folder)"),
    }).optional().describe("Where the project's files live; see the description"),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("create_project", args)
);

// ─── TOOL: resolve_project ────────────────────────────────

server.tool(
  "resolve_project",
  `Which Kogno project something belongs to (UNI-05): a local folder path (e.g. the Claude Code session folder),
an email address, or a link (Drive folder, repo, site). Uses the project's slug, aliases, resources (folders,
repos, links) and email domains. Returns { project: { id, slug, name, label } | null, rule, reason, candidates,
suggestion }. Call it before writing notes or tasks when the project is not obvious.`,
  {
    path: z.string().optional().describe("Local folder path (NFC or NFD; compared in NFC)"),
    email: z.string().optional().describe("An email address (its domain and the person decide)"),
    url: z.string().optional().describe("A link: Drive folder, Git repo, website"),
  },
  // The rules live in the app (src/lib/project-router.ts): one implementation.
  (args) => callApp("resolve_project", args)
);

// ─── TOOL: update_project ─────────────────────────────────

server.tool(
  "update_project",
  `Update an existing project. Only provided fields are changed. Renaming keeps the slug and the old name as an alias.
People are added or removed by name (members, with an optional role); resources (folders and links) are added
by url/value or removed by id (ids from get_project_context).`,
  {
    project_id: z.string().describe("Project ID"),
    name: z.string().optional(),
    description: z.string().optional(),
    status: z.enum(["ACTIVE", "ON_HOLD", "DONE"]).optional(),
    email_domains: z.array(z.string()).optional().describe("Replaces the project's email domains"),
    add_people: z.array(z.object({ name: z.string(), role: PROJECT_ROLE.optional() })).optional().describe("Members to add (or whose role to change), by name"),
    remove_people: z.array(z.string()).optional().describe("Members to remove, by name"),
    add_resources: z.array(RESOURCE_INPUT).optional(),
    remove_resource_ids: z.array(z.string()).optional(),
  },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("update_project", args)
);

// ─── TOOL: archive_project ────────────────────────────────

server.tool(
  "archive_project",
  "Archive a project (soft delete).",
  { project_id: z.string().describe("Project ID") },
  // Runs in the app, through the shared service layer (AUD-22).
  (args) => callApp("archive_project", args)
);

// ─── Milestones (TML-02) ─────────────────────────────────
// Run in the app (AUD-22): one implementation of the quick text, the fuzzy
// dates, the lines and the sensitivity rule (UNI-06).

const MILESTONE_CATEGORY = z.enum(["health", "home", "family", "work", "relationships", "other"]);
const MILESTONE_KIND = z.enum(["start", "change", "end", "single"]);
const EVIDENCE = z.object({
  type: z.enum(["note", "drive", "email", "url"]).optional().describe("Guessed for links when omitted"),
  ref: z.string().describe("Kogno note id, Drive link, Gmail message id or link"),
  label: z.string().optional(),
});

server.tool(
  "add_milestone",
  `Record a life milestone (Kogno › Milestones): a move, a job, a birth, a separation, a diagnosis, a medicine and each dose change.
Say it as a phrase in \`text\` ("Started Metformin 10 mg in March 2024", "today the dose of X went to 20 mg", "Moved to Lyon, March 2024")
or pass fields. Dates can be "2024-03-15", "2024-03", "march 2024", "2024" or "today". The area is inferred when missing (a dose means health).
Things that last are a line: a start, changes (doses) and an end; pass the medicine/condition/home as \`medication\` or \`line\`.
Returns \`confirmation\`: read it back to the user.`,
  {
    text: z.string().optional().describe("The milestone as one phrase; fields below override what it says"),
    title: z.string().optional().describe("Short title, when not using text"),
    category: MILESTONE_CATEGORY.optional().describe("Area; inferred when omitted"),
    kind: MILESTONE_KIND.optional().describe("start | change (e.g. a new dose) | end | single (a one-off event)"),
    date: z.string().optional().describe("When: 2024-03-15, 2024-03, 'march 2024', 2024, 'today' (default today)"),
    medication: z.string().optional().describe("The medicine this is about (makes it a health medication line)"),
    line: z.string().optional().describe("What a start/change/end is about when not a medicine: a condition, a home, a job"),
    dose: z.string().optional().describe("Dose, e.g. '10 mg'"),
    details: z.string().optional(),
    evidence: EVIDENCE.optional().describe("Where it is documented"),
    note_id: z.string().optional().describe("Shortcut for evidence: the Kogno note it comes from"),
  },
  (args) => callApp("add_milestone", args)
);

server.tool(
  "get_milestones",
  `List life milestones and lines (what lasts: medicines with their doses, homes, jobs). Each line has a summary that answers
"since when do I take X and in what doses". Health milestones are restricted: they are left out unless the user asks about health
or names the medicine/condition (category 'health', line, or include_restricted: true). style 'voice' adds a short \`spoken\` answer.`,
  {
    category: MILESTONE_CATEGORY.optional(),
    line: z.string().optional().describe("A line's name, e.g. the medicine ('metformin')"),
    query: z.string().optional().describe("Words in the title or details"),
    from: z.string().optional().describe("From date (2020, 2020-03, 2020-03-15)"),
    to: z.string().optional().describe("To date"),
    include_restricted: z.boolean().optional().describe("Include health and restricted milestones; only when the user asks"),
    limit: z.number().int().min(1).max(1000).optional().describe("Max milestones (default 200)"),
    style: z.enum(["full", "voice"]).optional(),
  },
  (args) => callApp("get_milestones", args)
);

server.tool(
  "update_milestone",
  "Change a milestone (ids from get_milestones). Only the fields given change; the date takes the same phrases as add_milestone. line: '' detaches it from its line.",
  {
    milestone_id: z.string(),
    title: z.string().optional(),
    category: MILESTONE_CATEGORY.optional(),
    kind: MILESTONE_KIND.optional(),
    date: z.string().optional(),
    dose: z.string().optional().describe("'' clears it"),
    line: z.string().optional(),
    details: z.string().optional(),
    evidence: EVIDENCE.optional(),
  },
  (args) => callApp("update_milestone", args)
);

server.tool(
  "archive_milestone",
  "Archive a milestone (soft delete).",
  { milestone_id: z.string() },
  (args) => callApp("archive_milestone", args)
);

server.tool(
  "import_milestones",
  `Fill the past (TML-03): create milestones from a list of proposals the user APPROVED, each with its evidence.
Dry run by default (nothing saved; returns what would be created, duplicates and the ones without evidence) — call again with
dry_run: false to save. Proposals without evidence are never saved: ask the user about them instead.`,
  {
    proposals: z.array(z.object({
      title: z.string().optional(),
      text: z.string().optional(),
      category: MILESTONE_CATEGORY.optional(),
      kind: MILESTONE_KIND.optional(),
      date: z.string(),
      date_precision: z.enum(["day", "month", "year"]).optional(),
      line: z.string().optional(),
      line_kind: z.enum(["medication", "condition", "other"]).optional(),
      dose: z.string().optional(),
      details: z.string().optional(),
      evidence: EVIDENCE.optional(),
    })).max(500),
    dry_run: z.boolean().optional().describe("Default true: only report. false: save."),
  },
  (args) => callApp("import_milestones", args)
);

// ─── Voice (VOZ-01) ──────────────────────────────────────

server.tool(
  "create_follow_up",
  `Someone else will deliver something to the user ("Ana said she'd send the contract by Friday"). Creates a follow-up:
due_date is the deadline they agreed to, remind_on when to remind the user (default: the day after the deadline, or in 14 days).
When the person is not a single known contact, nothing is created and the candidates are returned: ask the user.`,
  {
    person_name: z.string().describe("Who will deliver it (an existing contact)"),
    title: z.string().describe("What they will deliver, e.g. 'Send the signed contract'"),
    due_date: z.string().optional().describe("Their deadline (YYYY-MM-DD)"),
    remind_on: z.string().optional().describe("When to remind the user (YYYY-MM-DD)"),
    description: z.string().optional(),
    project_name: z.string().optional().describe("Project by name, alias or slug; omitted: routed from the person"),
  },
  (args) => callApp("create_follow_up", args)
);

server.tool(
  "add_meeting_note",
  `A quick note on the meeting that just ended (the most recent calendar event that ended in the last 2 hours, else the one
running now). The text is added to that meeting's note, which is created when it has none, linked to the event, its people and
project. Use it for "note for the meeting I just had: …".`,
  {
    text: z.string().describe("What to write down"),
    event_id: z.string().optional().describe("A specific calendar event (from the bar); default: the one that just ended"),
  },
  (args) => callApp("add_meeting_note", args)
);

server.tool(
  "create_calendar_event",
  `Creates an event on the user's own Google Calendar (primary calendar). Use it when the user asks to schedule something or
put it in the calendar ("put Marta's flight in my calendar", "book Friday 15:00 for the dentist"). Never adds guests, so no
invitation is sent to anyone. Times are local wall-clock times in time_zone (default: the user's time zone): convert a flight's
departure and arrival to that zone. Pass start and end, or date (and end_date) for an all-day event. An event with the same
title and start already in the calendar is reported instead of duplicated. Read the confirmation back to the user.`,
  {
    summary: z.string().describe("Title, e.g. '✈️ Marta's flight Porto → Geneva (LX2075)'"),
    start: z.string().optional().describe("Local start, YYYY-MM-DDTHH:MM in time_zone"),
    end: z.string().optional().describe("Local end, YYYY-MM-DDTHH:MM in time_zone"),
    date: z.string().optional().describe("All-day event: YYYY-MM-DD (instead of start/end)"),
    end_date: z.string().optional().describe("Last day of a multi-day all-day event (inclusive)"),
    time_zone: z.string().optional().describe("IANA zone of start/end, e.g. Europe/Lisbon; default: the user's"),
    location: z.string().optional(),
    description: z.string().optional().describe("Details: booking reference, flight number, baggage, address…"),
    reminder_minutes: z.array(z.number().int().min(0)).max(5).optional().describe("Popup reminders, minutes before (default 1440 and 180); [] for none"),
  },
  (args) => callApp("create_calendar_event", args)
);

// ─── TOOL: get_journal ────────────────────────────────────

server.tool(
  "get_journal",
  "Get journal entries (activity log). Filter by date range, entity type, and event type.",
  {
    date_from: z.string().optional().describe("From date (YYYY-MM-DD)"),
    date_to: z.string().optional().describe("To date (YYYY-MM-DD)"),
    entity_type: z.enum(["TASK", "NOTE", "PROJECT", "ROUTINE", "PERSON", "MILESTONE"]).optional(),
    event_type: z.enum(["CREATED", "EDITED", "COMPLETED", "ARCHIVED", "PAUSED", "ACTIVATED"]).optional(),
    limit: z.number().int().min(1).max(200).optional().describe("Max results (default 50)"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const conditions = [`"workspaceId" = $1`];
    const params: unknown[] = [ws];
    let idx = 2;

    if (args.date_from) {
      conditions.push(`date >= $${idx++}`);
      params.push(args.date_from);
    }
    if (args.date_to) {
      conditions.push(`date <= $${idx++}`);
      params.push(args.date_to + "T23:59:59.999Z");
    }
    if (args.entity_type) {
      conditions.push(`"entityType" = $${idx++}`);
      params.push(args.entity_type);
    }
    if (args.event_type) {
      conditions.push(`"eventType" = $${idx++}`);
      params.push(args.event_type);
    }

    const limit = args.limit ?? 50;

    const entries = await query(
      `SELECT id, date, "eventType", "entityType", "entityId", metadata, "createdAt"
       FROM "JournalEntry"
       WHERE ${conditions.join(" AND ")}
       ORDER BY date DESC
       LIMIT ${limit}`,
      params
    );

    return { content: [json({ count: entries.length, entries })] };
  }
);

// ─── TOOL: get_full_briefing ──────────────────────────────
// The "god view" — gives any LLM a complete understanding of the user's
// professional life in a single call: active projects, pending tasks,
// overdue items, recent activity, routines compliance, workload metrics.

server.tool(
  "get_full_briefing",
  `Get a comprehensive panoramic view of the user's entire professional context.
Returns: all active projects with progress, all pending/overdue tasks, recent notes,
people with recent activity, routine compliance, and workload metrics.
Use this FIRST when the user asks broad questions like "what are my priorities?",
"what should I focus on?", "how am I spending my time?", or any question
that requires understanding their full professional landscape.`,
  {
    include_completed_days: z.number().int().min(0).max(365).optional().describe("Include tasks completed in the last N days (default 7)"),
    style: z.enum(["full", "voice"]).optional().describe("'voice': a few short spoken sentences for use in the car instead of the full JSON (default 'full')"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const completedDays = args.include_completed_days ?? 7;
    const now = new Date();
    // The user's calendar day (workspace time zone), not the server's UTC day.
    const todayStr = await workspaceToday(ws, now);
    const pastDate = new Date(now.getTime() - completedDays * 86400000).toISOString();
    const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
    const next7 = `${addDays(todayStr, 7)}T23:59:59.999Z`;
    const next30 = `${addDays(todayStr, 30)}T23:59:59.999Z`;

    const [
      projects,
      overdueTasks,
      todayTasks,
      upcomingTasks,
      recentlyCompleted,
      recentNotes,
      routines,
      people,
      tasksByDay,
    ] = await Promise.all([
      // Active projects with task counts
      query(
        `SELECT p.id, p.name, p.description, p.status, p."parentId",
                COUNT(CASE WHEN t.status = 'NOT_DONE' AND t."archivedAt" IS NULL THEN 1 END)::int as pending,
                COUNT(CASE WHEN t.status = 'DONE' THEN 1 END)::int as done,
                MAX(t."updatedAt") as last_activity
         FROM "Project" p
         LEFT JOIN "TaskProject" tp ON tp."projectId" = p.id
         LEFT JOIN "Task" t ON t.id = tp."taskId"
         WHERE p."workspaceId" = $1 AND p."archivedAt" IS NULL AND p.status = 'ACTIVE'
         GROUP BY p.id
         ORDER BY last_activity DESC NULLS LAST`,
        [ws]
      ),
      // Overdue tasks — the app's single "overdue" rule (isOverdue in
      // src/lib/follow-ups.ts, default "Scheduled for" mode): open and its
      // board day, the scheduled day or else the deadline, is before today.
      query(
        `SELECT t.id, t.title, t.priority, t."dueDate", t."scheduledDate", t.progress,
                ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects
         FROM "Task" t
         LEFT JOIN "TaskProject" tp ON tp."taskId" = t.id
         LEFT JOIN "Project" proj ON proj.id = tp."projectId"
         WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL AND t.status = 'NOT_DONE'
           AND COALESCE(t."scheduledDate", t."dueDate") < $2
         GROUP BY t.id
         ORDER BY t."dueDate" ASC NULLS LAST`,
        [ws, todayStr]
      ),
      // Today's tasks
      query(
        `SELECT t.id, t.title, t.priority, t."dueDate", t."scheduledDate", t.progress,
                ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects
         FROM "Task" t
         LEFT JOIN "TaskProject" tp ON tp."taskId" = t.id
         LEFT JOIN "Project" proj ON proj.id = tp."projectId"
         WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL AND t.status = 'NOT_DONE'
           AND (t."scheduledDate"::date = $2::date OR t."dueDate"::date = $2::date)
         GROUP BY t.id
         ORDER BY t.priority ASC, t.title`,
        [ws, todayStr]
      ),
      // Next 7 days tasks (excluding today)
      query(
        `SELECT t.id, t.title, t.priority, t."dueDate", t."scheduledDate", t.progress,
                ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects
         FROM "Task" t
         LEFT JOIN "TaskProject" tp ON tp."taskId" = t.id
         LEFT JOIN "Project" proj ON proj.id = tp."projectId"
         WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL AND t.status = 'NOT_DONE'
           AND (
             (t."scheduledDate" > $2 AND t."scheduledDate" <= $3)
             OR (t."dueDate" > $2 AND t."dueDate" <= $3)
           )
         GROUP BY t.id
         ORDER BY COALESCE(t."scheduledDate", t."dueDate") ASC`,
        [ws, todayStr, next7]
      ),
      // Recently completed
      query(
        `SELECT t.id, t.title, t.priority, t."completedAt",
                ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects
         FROM "Task" t
         LEFT JOIN "TaskProject" tp ON tp."taskId" = t.id
         LEFT JOIN "Project" proj ON proj.id = tp."projectId"
         WHERE t."workspaceId" = $1 AND t.status = 'DONE' AND t."completedAt" >= $2
         GROUP BY t.id
         ORDER BY t."completedAt" DESC
         LIMIT 30`,
        [ws, pastDate]
      ),
      // Recent notes (last 7 days)
      query(
        `SELECT n.id, n.title, n.date, n."isDraft", n.source,
                ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects,
                ARRAY_AGG(DISTINCT per.name) FILTER (WHERE per.name IS NOT NULL) as people
         FROM "Note" n
         LEFT JOIN "NoteProject" np ON np."noteId" = n.id
         LEFT JOIN "Project" proj ON proj.id = np."projectId"
         LEFT JOIN "NotePerson" npe ON npe."noteId" = n.id
         LEFT JOIN "Person" per ON per.id = npe."personId"
         WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL AND n."createdAt" >= $2
         GROUP BY n.id
         ORDER BY n.date DESC NULLS LAST
         LIMIT 20`,
        [ws, weekAgo]
      ),
      // Routines with compliance
      query(
        `SELECT r.id, r.title, r.priority, r."repeatType", r."repeatInterval", r."repeatDays",
                COUNT(CASE WHEN t.status = 'DONE' AND t."completedAt" >= $2 THEN 1 END)::int as done_recent,
                COUNT(CASE WHEN t.status = 'NOT_DONE' AND t."archivedAt" IS NULL AND t."scheduledDate" <= $3 THEN 1 END)::int as pending,
                MAX(t."completedAt") as last_completed
         FROM "Routine" r
         LEFT JOIN "Task" t ON t."routineId" = r.id
         WHERE r."workspaceId" = $1 AND r.status = 'ACTIVE' AND r."archivedAt" IS NULL
         GROUP BY r.id
         ORDER BY r.title`,
        [ws, weekAgo, todayStr]
      ),
      // People with recent activity
      query(
        `SELECT DISTINCT p.id, p.name, p.email, p.company, p.title as role,
                (SELECT COUNT(*)::int FROM "NotePerson" np
                 JOIN "Note" n ON n.id = np."noteId"
                 WHERE np."personId" = p.id AND n."createdAt" >= $2 AND n."archivedAt" IS NULL
                ) as recent_notes,
                (SELECT COUNT(*)::int FROM "ProjectPerson" pp
                 JOIN "Project" proj ON proj.id = pp."projectId"
                 WHERE pp."personId" = p.id AND proj.status = 'ACTIVE' AND proj."archivedAt" IS NULL
                ) as active_projects
         FROM "Person" p
         WHERE p."workspaceId" = $1 AND p."archivedAt" IS NULL
         ORDER BY recent_notes DESC, active_projects DESC, p.name
         LIMIT 30`,
        [ws, weekAgo]
      ),
      // Workload: tasks scheduled per day next 30 days
      query(
        `SELECT t."scheduledDate"::date as day, COUNT(*)::int as count
         FROM "Task" t
         WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL AND t.status = 'NOT_DONE'
           AND t."scheduledDate" >= $2 AND t."scheduledDate" <= $3
         GROUP BY t."scheduledDate"::date
         ORDER BY day`,
        [ws, todayStr, next30]
      ),
    ]);

    // Compute summary metrics
    const totalPending = overdueTasks.length + todayTasks.length + upcomingTasks.length;
    const highPriPending = [...overdueTasks, ...todayTasks, ...upcomingTasks].filter(
      (t) => t.priority === "HIGH"
    ).length;
    const avgDailyLoad = tasksByDay.length > 0
      ? Math.round(tasksByDay.reduce((s, d) => s + (d.count as number), 0) / Math.max(tasksByDay.length, 1) * 10) / 10
      : 0;

    // Projects with zero pending tasks (possibly stalled)
    const stalledProjects = projects.filter(
      (p) => (p.pending as number) === 0 && (p.done as number) > 0
    );

    // Routines with pending overdue tasks (missed)
    const missedRoutines = routines.filter((r) => (r.pending as number) > 0);

    if (args.style === "voice") {
      const spoken = spokenBriefing({
        today: todayTasks, overdue: overdueTasks, next7Count: upcomingTasks.length,
        missedRoutines, highPriorityPending: highPriPending,
      });
      return { content: [json({ style: "voice", date: todayStr, spoken, today_count: todayTasks.length, overdue_count: overdueTasks.length })] };
    }

    return {
      content: [
        json({
          date: todayStr,
          summary: {
            total_pending_tasks: totalPending,
            overdue_count: overdueTasks.length,
            today_count: todayTasks.length,
            next_7_days_count: upcomingTasks.length,
            high_priority_pending: highPriPending,
            completed_last_week: recentlyCompleted.length,
            active_projects: projects.length,
            stalled_projects: stalledProjects.length,
            missed_routines: missedRoutines.length,
            avg_daily_load: avgDailyLoad,
          },
          overdue_tasks: overdueTasks,
          today_tasks: todayTasks,
          upcoming_tasks: upcomingTasks,
          recently_completed: recentlyCompleted,
          projects: projects.map((p) => ({
            id: p.id, name: p.name, description: p.description,
            status: p.status, parentId: p.parentId,
            pending: p.pending, done: p.done, last_activity: p.last_activity,
          })),
          stalled_projects: stalledProjects.map((p) => ({ id: p.id, name: p.name })),
          recent_notes: recentNotes,
          routines: routines.map((r) => ({
            id: r.id, title: r.title, priority: r.priority,
            repeatType: r.repeatType, repeatInterval: r.repeatInterval,
            done_this_week: r.done_recent, pending_overdue: r.pending,
            last_completed: r.last_completed,
          })),
          missed_routines: missedRoutines.map((r) => ({ id: r.id, title: r.title, pending: r.pending })),
          people_active: people.filter((p) => (p.recent_notes as number) > 0 || (p.active_projects as number) > 0),
          workload_next_30_days: tasksByDay,
        }),
      ],
    };
  }
);

// ─── TOOL: search_across_everything ──────────────────────
// Unified search across all entity types with a single query

server.tool(
  "search_across_everything",
  `Unified search across tasks, notes, projects, people, and routines.
Returns ranked results from all entity types in a single call.
Better than calling search + get_tasks + get_notes separately.
Each result includes entity type and relevant context.`,
  {
    query: z.string().describe("Search keywords"),
    entity_types: z.array(z.enum(["task", "note", "project", "person", "routine"])).optional().describe("Limit to specific entity types (default: all)"),
    include_completed: z.boolean().optional().describe("Include completed tasks (default false)"),
    limit: z.number().int().min(1).max(200).optional().describe("Max results per entity type (default 10)"),
  },
  async (args) => {
    const ws = getWorkspaceId();
    const pattern = `%${args.query}%`;
    const types = args.entity_types ?? ["task", "note", "project", "person", "routine"];
    const limit = args.limit ?? 10;
    const statusFilter = args.include_completed ? "" : `AND t.status = 'NOT_DONE'`;

    const results: Record<string, unknown[]> = {};

    const promises: Promise<void>[] = [];
    let noteEmbedding: string | null = null;

    if (types.includes("task")) {
      promises.push(
        query(
          `SELECT t.id, t.title, t.description, t.status, t.priority, t.progress,
                  t."dueDate", t."scheduledDate", t."completedAt",
                  ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects
           FROM "Task" t
           LEFT JOIN "TaskProject" tp ON tp."taskId" = t.id
           LEFT JOIN "Project" proj ON proj.id = tp."projectId"
           WHERE t."workspaceId" = $1 AND t."archivedAt" IS NULL ${statusFilter}
             AND (t.title ILIKE $2 OR t.description ILIKE $2)
           GROUP BY t.id
           ORDER BY t."updatedAt" DESC LIMIT ${limit}`,
          [ws, pattern]
        ).then((rows) => { results.tasks = rows; })
      );
    }

    if (types.includes("note")) {
      // Hybrid: keyword always, plus semantic (pgvector) when the query could
      // be embedded, merged with Reciprocal Rank Fusion.
      noteEmbedding = await fetchEmbedding(args.query);
      const pool = Math.min(Math.max(limit * 3, 30), 100);
      const noteCols = `n.id, n.title, n.date, n."isDraft", n.source,
                      ARRAY_AGG(DISTINCT proj.name) FILTER (WHERE proj.name IS NOT NULL) as projects,
                      ARRAY_AGG(DISTINCT per.name) FILTER (WHERE per.name IS NOT NULL) as people`;
      const noteJoins = `FROM "Note" n
               LEFT JOIN "NoteProject" np ON np."noteId" = n.id
               LEFT JOIN "Project" proj ON proj.id = np."projectId"
               LEFT JOIN "NotePerson" npe ON npe."noteId" = n.id
               LEFT JOIN "Person" per ON per.id = npe."personId"`;
      promises.push(
        Promise.all([
          query(
            `SELECT ${noteCols}, 0 AS similarity
             ${noteJoins}
             WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL
               AND (n.title ILIKE $2 OR ${noteBodyMatchSQL("n", 2)}
                    OR EXISTS (SELECT 1 FROM "MeetingRecord" m
                               WHERE m."noteId" = n.id AND (m.summary ILIKE $2 OR m.details ILIKE $2)))
             GROUP BY n.id
             ORDER BY (n.title ILIKE $2) DESC, n."updatedAt" DESC LIMIT ${pool}`,
            [ws, pattern]
          ),
          noteEmbedding
            ? query(
                // UNI-06: notes of restricted projects only take part in keyword search.
                `SELECT ${noteCols}, 1 - (n.embedding <=> $2::vector) AS similarity
                 ${noteJoins}
                 WHERE n."workspaceId" = $1 AND n."archivedAt" IS NULL
                   AND n."isDraft" = false AND n.embedding IS NOT NULL
                   AND NOT ${RESTRICTED_NOTE_SQL}
                 GROUP BY n.id, n.embedding
                 ORDER BY n.embedding <=> $2::vector
                 LIMIT ${pool}`,
                [ws, noteEmbedding]
              )
            : Promise.resolve([]),
        ]).then(([keyword, semantic]) => { results.notes = mergeHybridRows(keyword, semantic, limit); })
      );
    }

    if (types.includes("project")) {
      promises.push(
        query(
          `SELECT p.id, p.name, p.description, p.status, p."parentId",
                  COUNT(CASE WHEN t.status = 'NOT_DONE' AND t."archivedAt" IS NULL THEN 1 END)::int as pending_tasks
           FROM "Project" p
           LEFT JOIN "TaskProject" tp ON tp."projectId" = p.id
           LEFT JOIN "Task" t ON t.id = tp."taskId"
           WHERE p."workspaceId" = $1 AND p."archivedAt" IS NULL
             AND ${projectMatchSQL("p", 2)}
           GROUP BY p.id
           ORDER BY p.name LIMIT ${limit}`,
          [ws, pattern]
        ).then((rows) => { results.projects = rows; })
      );
    }

    if (types.includes("person")) {
      promises.push(
        query(
          `SELECT p.id, p.name, p.email, p.phone, p.company, p.title as role
           FROM "Person" p
           WHERE p."workspaceId" = $1 AND p."archivedAt" IS NULL
             AND (p.name ILIKE $2 OR p.email ILIKE $2 OR p.company ILIKE $2 OR p.title ILIKE $2)
           ORDER BY p.name LIMIT ${limit}`,
          [ws, pattern]
        ).then((rows) => { results.people = rows; })
      );
    }

    if (types.includes("routine")) {
      promises.push(
        query(
          `SELECT r.id, r.title, r.description, r.status, r."repeatType"
           FROM "Routine" r
           WHERE r."workspaceId" = $1 AND r."archivedAt" IS NULL
             AND (r.title ILIKE $2 OR r.description ILIKE $2)
           ORDER BY r.title LIMIT ${limit}`,
          [ws, pattern]
        ).then((rows) => { results.routines = rows; })
      );
    }

    await Promise.all(promises);

    const totalResults = Object.values(results).reduce((s, arr) => s + arr.length, 0);

    return {
      content: [json({ query: args.query, searchType: noteEmbedding ? "hybrid" : "keyword", total_results: totalResults, ...results })],
    };
  }
);

  return server;
}
