/**
 * Agent activity (SET-01, Settings → AI & MCP): what the MCP agents did, with
 * a link to what they touched and "Undo" for the actions that can be undone
 * safely — a creation (the record is archived) and an archive (the record is
 * restored). Edits keep no "before" copy, so they cannot be undone here.
 */

import { prisma } from "@/lib/prisma"
import { archiveNote, updateNote } from "./notes"
import { archivePerson, updatePerson } from "./people"
import { archiveProject, updateProject } from "./projects"
import { archiveRoutine, updateRoutine } from "./routines"
import { archiveTask, restoreTask } from "./tasks"
import { archiveMilestone, restoreMilestone } from "./milestones"
import { invalid, notFound } from "./errors"

export type UndoKind = "archive_created" | "restore_archived"

const ENTITY_TYPES = ["task", "note", "project", "person", "routine", "milestone"] as const
type EntityType = (typeof ENTITY_TYPES)[number]

/** What undoing an audit entry would do, or null when it can't be undone. Pure. */
export function undoKindOf(entry: { tool: string; action: string; entityType: string | null; entityId: string | null; undoneAt?: Date | string | null }): UndoKind | null {
  if (entry.undoneAt || !entry.entityId || !entry.entityType) return null
  if (!(ENTITY_TYPES as readonly string[]).includes(entry.entityType)) return null
  if (entry.action === "write" && /^(create_|add_milestone$)/.test(entry.tool)) return "archive_created"
  if (entry.action === "archive" && /^archive_/.test(entry.tool)) return "restore_archived"
  return null
}

/** The page of the record an entry touched. Pure. */
export function entityHref(entityType: string | null, entityId: string | null): string | null {
  if (!entityType || !entityId) return null
  switch (entityType) {
    case "note": return `/notes/${entityId}`
    case "project": return `/projects/${entityId}`
    case "person": return `/people/${entityId}`
    case "routine": return `/routines/${entityId}`
    case "task": return `/tasks?task=${entityId}`
    case "milestone": return "/milestones"
    default: return null
  }
}

async function run(kind: UndoKind, type: EntityType, ws: string, id: string): Promise<void> {
  if (kind === "archive_created") {
    switch (type) {
      case "task": await archiveTask(ws, id); return
      case "note": await archiveNote(ws, id); return
      case "project": await archiveProject(ws, id); return
      case "person": await archivePerson(ws, id); return
      case "routine": await archiveRoutine(ws, id); return
      case "milestone": await archiveMilestone(ws, id); return
    }
  }
  switch (type) {
    case "task": await restoreTask(ws, id); return
    case "note": await updateNote(ws, id, { archivedAt: null }); return
    case "project": await updateProject(ws, id, { status: "ACTIVE" }); return
    case "person": await updatePerson(ws, id, { archivedAt: null }); return
    case "routine": await updateRoutine(ws, id, { status: "ACTIVE" }); return
    case "milestone": await restoreMilestone(ws, id); return
  }
}

/** Undoes one agent action of this workspace (once). */
export async function undoAgentAction(workspaceId: string, auditId: string) {
  const entry = await prisma.auditLog.findFirst({ where: { id: auditId, workspaceId } })
  if (!entry) throw notFound("Activity not found")
  if (entry.undoneAt) throw invalid("Already undone")
  const kind = undoKindOf(entry)
  if (!kind) throw invalid("This action can't be undone from here")
  await run(kind, entry.entityType as EntityType, workspaceId, entry.entityId!)
  const undoneAt = new Date()
  await prisma.auditLog.updateMany({ where: { id: entry.id, workspaceId }, data: { undoneAt } })
  return { undone: true, kind, undoneAt }
}
