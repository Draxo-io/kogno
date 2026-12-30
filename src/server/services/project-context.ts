/**
 * UNI-05: the Claude Code briefing for ONE project — what the SessionStart
 * hook injects when the session opens inside a linked folder: open tasks,
 * recent notes and decisions, people with their roles, and the resources.
 * Sub-projects are included (consolidated, like get_project_context).
 *
 * UNI-06: an effectively RESTRICTED project only says which project it is
 * (no task or note titles reach the cloud model); a CONFIDENTIAL one lists
 * titles without previews.
 */

import { prisma } from "@/lib/prisma"
import { noteMarkdown } from "@/lib/note-body"
import { RESOURCE_META, type ResourceType } from "@/lib/project-resources"
import { effectiveSensitivity } from "./sensitivity"
import type { ResolvedProject } from "./project-router"

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

export async function projectContextMarkdown(workspaceId: string, projectId: string, how?: { rule: string; reason: string; confirm?: boolean }): Promise<string> {
  const p = await prisma.project.findFirst({
    where: { id: projectId, workspaceId },
    select: {
      id: true, name: true, slug: true, description: true, sensitivity: true, emailDomains: true,
      parent: { select: { name: true, sensitivity: true } },
      children: { where: { archivedAt: null }, select: { id: true, name: true } },
      resources: { where: { archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { type: true, label: true, url: true, value: true } },
      people: { where: { person: { archivedAt: null } }, select: { role: true, person: { select: { name: true, email: true } } } },
    },
  })
  if (!p) return ""
  const level = effectiveSensitivity(p)
  const ids = [p.id, ...p.children.map((c) => c.id)]
  const label = p.parent ? `${p.parent.name} › ${p.name}` : p.name

  const lines: string[] = []
  lines.push(`## Kogno project: ${label}`)
  lines.push(`slug \`${p.slug}\` · use it as project_name in Kogno MCP calls (create_note, create_task, get_project_context).`)
  if (how && how.rule !== "explicit") lines.push(`_Matched by ${how.reason}${how.confirm ? " — not certain: add a .kogno.json to confirm" : ""}._`)
  if (p.description) lines.push("", p.description.trim().slice(0, 400))

  if (p.resources.length > 0) {
    lines.push("", "### Resources")
    for (const r of p.resources.slice(0, 15)) {
      const kind = RESOURCE_META[r.type as ResourceType]?.label ?? r.type
      lines.push(`- ${kind}: ${r.label ?? r.value ?? r.url}${r.url && r.label ? ` — ${r.url}` : r.value && r.label && r.value !== r.label ? ` — ${r.value}` : ""}`)
    }
  }
  if (p.people.length > 0) {
    lines.push("", "### People")
    for (const m of p.people.slice(0, 15)) lines.push(`- ${m.person.name}${m.role ? ` (${m.role.toLowerCase()})` : ""}${m.person.email ? ` <${m.person.email}>` : ""}`)
  }
  if (p.emailDomains.length) lines.push("", `Email domains: ${p.emailDomains.map((d) => `@${d}`).join(", ")}`)

  if (level === "RESTRICTED") {
    lines.push("", "_Restricted project: tasks and notes are not injected here. Read them through the Kogno MCP only when the user asks._")
    return lines.join("\n")
  }

  const ago30d = new Date(Date.now() - 30 * 86_400_000)
  const [tasks, notes, agentNotes] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, archivedAt: null, status: "NOT_DONE", projects: { some: { projectId: { in: ids } } } },
      select: { title: true, dueDate: true, scheduledDate: true, priority: true, assignee: { select: { name: true } } },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { scheduledDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: 15,
    }),
    prisma.note.findMany({
      where: { workspaceId, archivedAt: null, isDraft: false, NOT: { source: "agent" }, projects: { some: { projectId: { in: ids } } } },
      select: { title: true, date: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 8,
    }),
    prisma.note.findMany({
      where: { workspaceId, archivedAt: null, source: "agent", updatedAt: { gte: ago30d }, projects: { some: { projectId: { in: ids } } } },
      select: { title: true, body: true, bodyMd: true },
      orderBy: { updatedAt: "desc" },
      take: 6,
    }),
  ])

  lines.push("", `### Open tasks (${tasks.length}${tasks.length === 15 ? "+" : ""})`)
  if (tasks.length === 0) lines.push("- none")
  for (const t of tasks) {
    const when = day(t.dueDate) ?? day(t.scheduledDate)
    lines.push(`- ${t.priority !== "NONE" ? `[${t.priority}] ` : ""}${t.title}${when ? ` _(${when})_` : ""}${t.assignee ? ` · waiting on ${t.assignee.name}` : ""}`)
  }
  if (notes.length > 0) {
    lines.push("", "### Recent notes")
    for (const n of notes) lines.push(`- "${n.title}"${n.date ? ` _(${day(n.date)})_` : ""}`)
  }
  if (agentNotes.length > 0) {
    lines.push("", "### Decisions and context from earlier sessions")
    for (const n of agentNotes) {
      const preview = level === "NORMAL" ? noteMarkdown(n).split("\n").find((l) => l.trim().length > 20)?.trim() ?? "" : ""
      lines.push(`- **${n.title}**${preview ? `: ${preview.slice(0, 140)}` : ""}`)
    }
  }
  lines.push("", "---", `_Save session notes with create_note (source "agent", project_name "${p.slug}")._`)
  return lines.join("\n")
}

/** The one line for a folder that isn't linked to a project (UNI-09, the other way round). */
export function unlinkedFolderLine(resolved: Pick<ResolvedProject, "suggestion" | "candidates">): string {
  const first = resolved.suggestion ?? resolved.candidates[0] ?? null
  return first
    ? `This folder isn't linked to a Kogno project. Link it to “${first.label}” (slug ${first.slug}) or create one? (Kogno → project → Folders and links, or add a .kogno.json here.)`
    : "This folder isn't linked to a Kogno project. Link it to an existing project or create one? (Kogno → New project, or add a .kogno.json here.)"
}
