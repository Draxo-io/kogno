import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { generateRoutineTasks } from "@/lib/routine-generator"

/**
 * POST /api/routines/generate-all
 *
 * Generates tasks for all active routines. Called automatically when
 * the user opens the tasks view, ensuring routine tasks are always
 * up to date even if the daily cron fails.
 *
 * Idempotent: never creates duplicates.
 */
export async function POST() {
  const workspaceId = await getWorkspaceId()

  const routines = await prisma.routine.findMany({
    where: { workspaceId, status: "ACTIVE", archivedAt: null },
    select: { id: true },
  })

  // Two at a time: each routine takes a pooled connection (and its own
  // advisory lock); all of them at once could drain the pool for every
  // other request of the page.
  const results = await mapWithConcurrency(routines, GENERATE_CONCURRENCY, (r) => generateRoutineTasks(r.id))

  let total = 0
  const failures: { routineId: string; error: string }[] = []
  results.forEach((r, i) => {
    if (r.status === "fulfilled") total += r.value.length
    else {
      const error = r.reason instanceof Error ? r.reason.message : String(r.reason)
      failures.push({ routineId: routines[i].id, error })
      console.error(`[generate-all] routine ${routines[i].id} failed:`, error)
    }
  })

  return NextResponse.json({ routines: routines.length, tasksCreated: total, failed: failures.length, failures })
}

const GENERATE_CONCURRENCY = 2

/** Promise.allSettled with at most `limit` calls running at once (results in input order). */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i]) }
      } catch (reason) {
        results[i] = { status: "rejected", reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
