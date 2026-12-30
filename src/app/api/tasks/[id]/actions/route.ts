import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { invalid } from "@/server/services/errors"
import {
  archiveTask, convertToMyTask, createFollowUpTask, markDelivered, nudge, postpone,
  setStar, snooze, withCounters, workedOn,
} from "@/server/services/tasks"
import { workspaceToday } from "@/server/services/workspace-day"

/**
 * POST /api/tasks/<id>/actions
 * Body: { action, date?, note?, channel?, today?, routineMode? } — `today` is the client's
 * calendar day ("YYYY-MM-DD"), used for defaults such as the star's day.
 *
 * worked_on (date, note?) · postpone (date) · star · unstar        — my tasks (TSK-10, TSK-12)
 * deliver · snooze (date, note?) · nudge (channel) · follow_up_task
 * · convert · cancel                                               — follow-ups (spec 2.1b)
 *
 * Response: the task ({ ...task, workedCount, postponedCount }); follow_up_task
 * returns { task: <the new task of mine> }; cancel returns { archived: true }.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === "string" ? body.action : ""
  const date = typeof body.date === "string" ? body.date : ""
  const note = typeof body.note === "string" ? body.note : null
  const today = typeof body.today === "string" ? body.today : null
  // TRK-01: a track step moved later — "stack" (only it) or "shift" (the rest too).
  // RTN-02: a routine task moved past its next occurrence — "skip" (default) or "shift".
  const routineMode = typeof body.routineMode === "string" ? body.routineMode : null

  return withServiceErrors(async () => {
    const needDate = () => { if (!date) throw invalid("date is required") ; return date }
    switch (action) {
      case "worked_on": return NextResponse.json(withCounters(await workedOn(workspaceId, id, needDate(), note, routineMode)))
      case "postpone": return NextResponse.json(withCounters(await postpone(workspaceId, id, needDate(), routineMode)))
      // Without a day from the client: the workspace's day (its time zone), not the UTC one.
      case "star": return NextResponse.json(withCounters(await setStar(workspaceId, id, date || today || (await workspaceToday(workspaceId)))))
      case "unstar": return NextResponse.json(withCounters(await setStar(workspaceId, id, null)))
      case "deliver": return NextResponse.json(withCounters(await markDelivered(workspaceId, id)))
      case "snooze": return NextResponse.json(withCounters(await snooze(workspaceId, id, needDate(), note)))
      case "nudge": return NextResponse.json(withCounters(await nudge(workspaceId, id, typeof body.channel === "string" ? body.channel : "other", today)))
      case "follow_up_task": return NextResponse.json({ task: withCounters(await createFollowUpTask(workspaceId, id, today)) }, { status: 201 })
      case "convert": return NextResponse.json(withCounters(await convertToMyTask(workspaceId, id)))
      case "cancel": await archiveTask(workspaceId, id, { reason: "cancelled" }); return NextResponse.json({ archived: true })
      default: throw invalid(`Unknown action: ${action || "(none)"}`)
    }
  })
}
