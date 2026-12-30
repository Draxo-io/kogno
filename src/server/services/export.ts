/**
 * L13 — the full export of a workspace, for Settings → Export your data, the
 * pending-deletion screen and the Drive backup. Every table that holds the
 * user's data; join tables ride along through `include`. Auth, sessions,
 * OAuth/MCP tokens, push subscriptions and API keys are left out on purpose
 * (secrets). Attachments are Google Drive links: their metadata is exported,
 * the files stay in the user's Drive. Embeddings are not selected (derived).
 */
import { prisma } from "@/lib/prisma"
import { noteMarkdown } from "@/lib/note-body"

export const EXPORT_VERSION = "4"

export async function buildWorkspaceExport(workspaceId: string) {
  const where = { workspaceId }
  const asc = { createdAt: "asc" } as const
  const [
    projects, people, tasks, notes, routines, journal,
    topics, noteExtracts, postponements, timeEntries, timeline, milestones, milestoneLines,
    meetingRecords, attachments, projectResources, projectOperations, seriesRules, chatMessages, auditLog,
  ] = await Promise.all([
    prisma.project.findMany({ where, include: { people: true }, orderBy: asc }),
    prisma.person.findMany({ where, orderBy: asc }),
    prisma.task.findMany({ where, include: { projects: true, people: true }, orderBy: asc }),
    prisma.note.findMany({
      where,
      include: { projects: true, people: true, topics: true, annotations: { orderBy: asc } },
      orderBy: asc,
    }),
    prisma.routine.findMany({ where, include: { projects: true }, orderBy: asc }),
    prisma.journalEntry.findMany({ where, orderBy: asc }),
    prisma.topic.findMany({ where, orderBy: asc }),
    prisma.noteExtract.findMany({ where, orderBy: asc }),
    prisma.taskPostponement.findMany({ where, orderBy: { postponedAt: "asc" } }),
    prisma.timeEntry.findMany({ where, orderBy: { startedAt: "asc" } }),
    prisma.timelineEntry.findMany({ where, orderBy: asc }),
    prisma.milestone.findMany({ where, orderBy: asc }),
    prisma.milestoneLine.findMany({ where, orderBy: asc }),
    prisma.meetingRecord.findMany({ where, orderBy: asc }),
    prisma.noteAttachment.findMany({ where, orderBy: asc }),
    prisma.projectResource.findMany({ where }),
    prisma.projectOperation.findMany({ where, orderBy: asc }),
    prisma.calendarSeriesRule.findMany({ where, orderBy: asc }),
    prisma.chatMessage.findMany({ where, orderBy: asc }),
    prisma.auditLog.findMany({ where, orderBy: asc }),
  ])

  const data = {
    projects, people, tasks,
    // bodyMd is the canonical body (NOT-20); legacy `body` JSON rides along as a backup.
    notes: notes.map((n) => ({ ...n, bodyMd: noteMarkdown(n) || null })),
    routines, journal,
    topics, noteExtracts, postponements, timeEntries, timeline, milestones, milestoneLines,
    meetingRecords, attachments, projectResources, projectOperations, seriesRules, chatMessages, auditLog,
  }
  return {
    exportedAt: new Date().toISOString(),
    version: EXPORT_VERSION,
    counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) as Record<keyof typeof data, number>,
    ...data,
  }
}
