import type { Prisma } from "@/generated/prisma/client"
import { prisma } from "./prisma"

export type JournalEventType = "CREATED" | "EDITED" | "COMPLETED" | "ARCHIVED" | "PAUSED" | "ACTIVATED"
// PERSON since 20261009000002 (person merge), MILESTONE since
// 20261013000001 (TML-01: milestones and their lines; metadata never holds
// titles, so health facts stay out of the journal).
export type JournalEntityType = "TASK" | "NOTE" | "PROJECT" | "ROUTINE" | "PERSON" | "MILESTONE"

const DAY_MS = 86_400_000

/** A plain edit: EDITED with no `action` (worked_on, postponed, starred…) in its metadata. */
function isPlainEdit(metadata: unknown): boolean {
  return !(metadata && typeof metadata === "object" && !Array.isArray(metadata) && "action" in metadata)
}

/**
 * Journals one write. Plain edits (EDITED without an `action`) are folded into
 * one entry per entity per day (UTC day, like the MCP's daily summary), whose
 * time and metadata move to the latest edit. Entries that carry an action are
 * events in their own right ("worked on it", "postponed", "merged") and are
 * always kept, never overwritten by a later edit.
 */
export async function logJournalEntry(
  workspaceId: string,
  eventType: JournalEventType,
  entityType: JournalEntityType,
  entityId: string,
  metadata?: Record<string, unknown>,
  // Pass the transaction client to journal inside a transaction.
  db: Prisma.TransactionClient = prisma,
) {
  const now = new Date()

  if (eventType === "EDITED" && isPlainEdit(metadata)) {
    const dayStart = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS)
    const dayEnd = new Date(dayStart.getTime() + DAY_MS)

    const sameDay = await db.journalEntry.findMany({
      where: { workspaceId, eventType: "EDITED", entityType, entityId, date: { gte: dayStart, lt: dayEnd } },
      select: { id: true, metadata: true },
      orderBy: { date: "desc" },
    })
    const existing = sameDay.find((e) => isPlainEdit(e.metadata))

    if (existing) {
      await db.journalEntry.update({
        where: { id: existing.id },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        data: { date: now, ...(metadata ? { metadata: metadata as any } : {}) },
      })
      return
    }
  }

  await db.journalEntry.create({
    data: {
      workspaceId,
      date: now,
      eventType,
      entityType,
      entityId,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      metadata: metadata ? (metadata as any) : undefined,
    },
  })
}
