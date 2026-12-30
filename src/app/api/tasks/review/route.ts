import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { applyReview, type ReviewDecision } from "@/server/services/tasks"

/**
 * POST /api/tasks/review — TSK-11 "Review overdue", applied in one go.
 * Body: { decisions: [{ id, action: done|worked|postpone|delivered|snooze|follow_up_task|cancel, date? }], today? }
 * Response: { applied, results: [{ id, ok, error? }] }
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = (await req.json().catch(() => ({}))) as { decisions?: ReviewDecision[]; today?: string }
  return withServiceErrors(async () => NextResponse.json(await applyReview(workspaceId, body.decisions ?? [], body.today ?? null)))
}
