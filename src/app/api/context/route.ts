import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { noteMarkdown } from "@/lib/note-body"
import { NO_STORE } from "@/server/context-key"
import { workspaceForContextKey } from "@/server/context-auth"
import { resolveProject } from "@/server/services/project-router"
import { projectContextMarkdown, unlinkedFolderLine } from "@/server/services/project-context"

// API-key-protected endpoint that returns a markdown briefing
// for injection into Claude Code sessions via SessionStart hook.
// Key is stored per-workspace in the database (contextApiKey field).
//
// UNI-05: ?path=<the session's folder, NFC> (and/or ?slug= from .kogno.json)
// returns only that project's context; a folder linked to no project gets a
// one-line suggestion instead (or, with &fallback=global, that line followed
// by the global briefing). Without path/slug: the global briefing, as before.

const text = (body: string) =>
  new NextResponse(body, { headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE } })

export async function GET(req: NextRequest) {
  // Authenticate via per-workspace key, as a Bearer header only (the
  // generated hook has always sent it that way; ?key= leaked into logs).
  const workspaceId = await workspaceForContextKey(req.headers.get("authorization"))
  if (!workspaceId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const sp = req.nextUrl.searchParams
  const path = sp.get("path")?.normalize("NFC") ?? null
  const slug = sp.get("slug")
  let unlinked: string | null = null
  if (path || slug) {
    const resolved = await resolveProject(workspaceId, { path, slug, home: sp.get("home") })
    if (resolved.project) {
      return text(await projectContextMarkdown(workspaceId, resolved.project.id, { rule: resolved.rule, reason: resolved.reason, confirm: resolved.confirm }))
    }
    unlinked = unlinkedFolderLine(resolved)
    if (sp.get("fallback") !== "global") return text(unlinked)
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayStr = today.toISOString().split("T")[0]

  const in7Days = new Date(today)
  in7Days.setDate(today.getDate() + 7)

  const ago48h = new Date(Date.now() - 48 * 60 * 60 * 1000)
  const ago30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  // Fetch all data in parallel
  const [todayTasks, upcomingTasks, activeProjects, recentNotes, agentNotes] = await Promise.all([
    // Tasks due or scheduled today
    prisma.task.findMany({
      where: {
        workspaceId,
        status: "NOT_DONE",
        archivedAt: null,
        OR: [
          { scheduledDate: { gte: today, lt: in7Days } },
          { dueDate: { gte: today, lt: in7Days } },
        ],
      },
      include: { projects: { include: { project: { select: { name: true } } } } },
      orderBy: [{ scheduledDate: "asc" }, { dueDate: "asc" }],
      take: 20,
    }),

    // Overdue tasks
    prisma.task.findMany({
      where: {
        workspaceId,
        status: "NOT_DONE",
        archivedAt: null,
        OR: [
          { scheduledDate: { lt: today } },
          { dueDate: { lt: today } },
        ],
      },
      orderBy: { dueDate: "asc" },
      take: 10,
      select: { id: true, title: true, dueDate: true, scheduledDate: true, priority: true },
    }),

    // Active projects
    prisma.project.findMany({
      where: { workspaceId, archivedAt: null, parentId: null },
      select: {
        id: true,
        name: true,
        tasks: {
          where: { task: { status: "NOT_DONE", archivedAt: null } },
          select: { taskId: true },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),

    // Recent human/voice notes (last 48h)
    prisma.note.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        isDraft: false,
        source: { in: ["human", "voice"] },
        updatedAt: { gte: ago48h },
      },
      select: { title: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 8,
    }),

    // Agent notes (last 30 days) — context from previous sessions
    prisma.note.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        source: "agent",
        updatedAt: { gte: ago30d },
      },
      select: { title: true, body: true, bodyMd: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),
  ])

  // Build markdown briefing
  const lines: string[] = []
  if (unlinked) lines.push(unlinked, "")
  lines.push(`## 🧠 Kogno context — ${todayStr}`)
  lines.push("")

  // Overdue
  if (upcomingTasks.length > 0) {
    lines.push(`### 🔴 Overdue (${upcomingTasks.length})`)
    for (const t of upcomingTasks.slice(0, 5)) {
      const date = t.dueDate ?? t.scheduledDate
      const dateStr = date ? new Date(date).toISOString().split("T")[0] : "no date"
      lines.push(`- ${t.priority !== "NONE" ? `[${t.priority}] ` : ""}${t.title} _(${dateStr})_`)
    }
    if (upcomingTasks.length > 5) lines.push(`- _...and ${upcomingTasks.length - 5} more_`)
    lines.push("")
  }

  // Upcoming tasks
  if (todayTasks.length > 0) {
    lines.push(`### 📅 Next 7 days (${todayTasks.length} tasks)`)
    for (const t of todayTasks.slice(0, 10)) {
      const date = t.scheduledDate ?? t.dueDate
      const dateStr = date ? new Date(date).toISOString().split("T")[0] : ""
      const project = t.projects[0]?.project?.name ?? ""
      lines.push(`- ${t.title}${dateStr ? ` _(${dateStr})_` : ""}${project ? ` · ${project}` : ""}`)
    }
    lines.push("")
  }

  // Active projects
  const projectsWithTasks = activeProjects.filter((p) => p.tasks.length > 0)
  if (projectsWithTasks.length > 0) {
    lines.push("### 📁 Active projects")
    for (const p of projectsWithTasks) {
      const pending = p.tasks.length
      lines.push(`- **${p.name}** — ${pending} pending task${pending !== 1 ? "s" : ""}`)
    }
    lines.push("")
  }


  // Recent notes
  if (recentNotes.length > 0) {
    lines.push("### 📝 Recent notes (48h)")
    for (const n of recentNotes) {
      lines.push(`- "${n.title}"`)
    }
    lines.push("")
  }

  // Agent notes (previous session context)
  if (agentNotes.length > 0) {
    lines.push("### 🤖 Context from previous sessions")
    for (const n of agentNotes) {
      const preview = noteMarkdown(n).split("\n").find((l) => l.trim().length > 20) ?? ""
      lines.push(`- **${n.title}**${preview ? `: ${preview.slice(0, 120)}` : ""}`)
    }
    lines.push("")
  }

  lines.push("---")
  lines.push("_Query Kogno via MCP for full details on any item above._")

  return new NextResponse(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE },
  })
}
