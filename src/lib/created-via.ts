/**
 * created-via.ts
 * How a record was created (APP | MCP | IMPORT | SYSTEM). Records created
 * through the MCP (Claude, voice) show a small "MCP" badge. Pure module.
 */

export type CreatedVia = "APP" | "MCP" | "IMPORT" | "SYSTEM"

/** The badge appears only for MCP records. */
export function showMcpBadge(record: { createdVia?: string | null } | null | undefined): boolean {
  return record?.createdVia === "MCP"
}

/** MCP create tools → the entity they create (for the backfill from AuditLog). */
export const MCP_CREATE_TOOLS: Record<string, "task" | "note" | "person" | "routine" | "project"> = {
  create_task: "task",
  create_note: "note",
  create_meeting_agenda: "note",
  create_person: "person",
  create_routine: "routine",
  create_project: "project",
}

export interface AuditRow {
  tool: string
  action?: string | null
  entityId: string | null
  entityType?: string | null
}

/**
 * The records to mark as MCP, by table, from AuditLog rows: only create tools
 * with an entity id, each id once. Updates, reads and archives never count.
 */
export function backfillTargets(rows: AuditRow[]): Record<"task" | "note" | "person" | "routine" | "project", string[]> {
  const out = { task: new Set<string>(), note: new Set<string>(), person: new Set<string>(), routine: new Set<string>(), project: new Set<string>() }
  for (const row of rows) {
    const entity = MCP_CREATE_TOOLS[row.tool]
    if (!entity || !row.entityId) continue
    if (row.action && row.action === "read") continue
    out[entity].add(row.entityId)
  }
  return {
    task: [...out.task], note: [...out.note], person: [...out.person], routine: [...out.routine], project: [...out.project],
  }
}
