import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { createFollowUp, createTask, taskInclude, withCounters } from "@/server/services/tasks"
import { routeForWorkspace } from "@/server/services/project-router"
import { hiddenTrackSteps } from "@/server/services/tracks"

/** Without ?status, the DONE tasks of the last DONE_WINDOW_DAYS come with the open ones. */
const DONE_WINDOW_DAYS = 14
const MAX_TAKE = 1000

/**
 * GET /api/tasks
 * Default: every open task plus the ones done in the last 14 days (the board
 * and the "Done" column). `?status=DONE&take=200` loads older done tasks
 * (most recent first) for the list's "Done" filter and the search;
 * `?status=NOT_DONE` only the open ones; `?doneDays=30` changes the window.
 * Each task carries `workedCount` / `postponedCount` (TSK-10) and its
 * routine as { id, title }. `?until=YYYY-MM-DD` (HOME-01, Today): only the
 * open tasks whose board day (scheduled, else due — `boardDay`) is on or
 * before that day: today's and the overdue ones.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { searchParams } = req.nextUrl

  const status = searchParams.get("status")
  const projectId = searchParams.get("projectId")
  const personId = searchParams.get("personId")
  const priority = searchParams.get("priority")
  const takeParam = Number(searchParams.get("take"))
  const take = Number.isFinite(takeParam) && takeParam > 0 ? Math.min(Math.floor(takeParam), MAX_TAKE) : undefined

  const includeAgent = searchParams.get("includeAgent") === "true"
  const untilParam = searchParams.get("until")
  const until = untilParam && /^\d{4}-\d{2}-\d{2}$/.test(untilParam) ? new Date(`${untilParam}T00:00:00.000Z`) : null
  // ?doneDays=30 widens (or narrows) the window of done tasks that come along.
  const doneDaysParam = Number(searchParams.get("doneDays"))
  const doneDays = Number.isFinite(doneDaysParam) && doneDaysParam > 0 ? Math.min(Math.floor(doneDaysParam), 3650) : DONE_WINDOW_DAYS
  const doneSince = new Date(Date.now() - doneDays * 24 * 60 * 60 * 1000)

  // TRK-02: a track's later steps (and a paused track's) wait out of the lists.
  const hidden = status === "DONE" ? [] : await hiddenTrackSteps(workspaceId)
  const tasks = await prisma.task.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      ...(hidden.length && { id: { notIn: hidden } }),
      // Hide agent-created tasks from the default view (use ?includeAgent=true to include)
      ...(!includeAgent && { source: "human" }),
      // Hide tasks whose parent routine has been archived
      NOT: { routine: { archivedAt: { not: null } } },
      ...(until ? { status: "NOT_DONE" as const } : status === "DONE" || status === "NOT_DONE" ? { status } : {}),
      ...(priority && { priority: priority as "HIGH" | "MEDIUM" | "LOW" | "NONE" }),
      ...(projectId && { projects: { some: { projectId } } }),
      AND: [
        // Today: the board day (scheduled, else due) on or before `until`.
        ...(until
          ? [{ OR: [{ scheduledDate: { lte: until } }, { scheduledDate: null, dueDate: { lte: until } }] }]
          : []),
        // No status asked: open tasks and the recently done ones.
        ...(!status && !until
          ? [{
              OR: [
                { status: "NOT_DONE" as const },
                { status: "DONE" as const, completedAt: { gte: doneSince } },
                // Done before completedAt existed: its last change stands in.
                { status: "DONE" as const, completedAt: null, updatedAt: { gte: doneSince } },
              ],
            }]
          : []),
        ...(personId
          ? [{
              OR: [
                // Directly linked to this person
                { people: { some: { personId } } },
                // Tasks linked to a note that involves this person
                { note: { people: { some: { personId } } } },
                // Tasks in projects where this person is a member
                { projects: { some: { project: { people: { some: { personId } } } } } },
              ],
            }]
          : []),
      ],
    },
    include: { ...taskIncludeWithoutPostponements, routine: { select: { id: true, title: true } } },
    orderBy: status === "DONE"
      ? [{ completedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }]
      : [{ dueDate: "asc" }, { createdAt: "desc" }],
    ...(take && { take }),
  })

  // TSK-10 counters from one grouped count instead of every postponement row.
  const counts = await postponementCounts(workspaceId, tasks.map((t) => t.id))
  return NextResponse.json(tasks.map((t) => ({
    ...t,
    workedCount: counts.get(t.id)?.WORKED ?? 0,
    postponedCount: counts.get(t.id)?.POSTPONED ?? 0,
    replannedCount: counts.get(t.id)?.REPLANNED ?? 0,
  })))
}

// The list counts postponements with groupBy (below), not by loading the rows.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { postponements: _rows, ...taskIncludeWithoutPostponements } = taskInclude

async function postponementCounts(workspaceId: string, taskIds: string[]) {
  const out = new Map<string, Partial<Record<"WORKED" | "POSTPONED" | "SNOOZED" | "REPLANNED", number>>>()
  if (!taskIds.length) return out
  const rows = await prisma.taskPostponement.groupBy({
    by: ["taskId", "kind"],
    where: { workspaceId, taskId: { in: taskIds }, kind: { in: ["WORKED", "POSTPONED", "REPLANNED"] } },
    _count: { _all: true },
  })
  for (const r of rows) {
    const entry = out.get(r.taskId) ?? {}
    entry[r.kind] = r._count._all
    out.set(r.taskId, entry)
  }
  return out
}

export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const {
    title, description, priority, dueDate, scheduledDate, projectIds: projectIds_, personIds, noteId,
    assigneePersonId, agreedInNoteId, remindOn, followUpOfId, today, routeProject, starred,
  } = await req.json()
  return withServiceErrors(async () => {
    // UNI-04 (quick capture): no project typed → the people decide, when certain.
    let projectIds = projectIds_
    if (routeProject === true && !(Array.isArray(projectIds) && projectIds.length)) {
      const people = [...(Array.isArray(personIds) ? personIds : []), ...(typeof assigneePersonId === "string" ? [assigneePersonId] : [])]
      if (people.length) {
        const r = await routeForWorkspace(workspaceId, { personIds: people })
        if (!r.needsReview && r.projectIds.length) projectIds = r.projectIds
      }
    }
    // "Who does it?" another person → a follow-up (spec 2.1b). `remindOn`
    // (or scheduledDate) is when to remind me; dueDate is their deadline.
    const task = assigneePersonId
      ? await createFollowUp(workspaceId, {
          title, description, dueDate, remindOn: remindOn ?? scheduledDate, projectIds, personIds,
          // Created from a meeting note: it was agreed there.
          assigneePersonId, agreedInNoteId: agreedInNoteId ?? noteId, noteId, today,
        })
      : await createTask(workspaceId, { title, description, priority, dueDate, scheduledDate, projectIds, personIds, noteId, followUpOfId, starred: starred === true, today })
    return NextResponse.json(withCounters(task), { status: 201 })
  })
}
