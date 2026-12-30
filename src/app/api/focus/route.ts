import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { createBlock, focusDay } from "@/server/services/focus"

/** GET /api/focus?day=YYYY-MM-DD (FOC-01) — { day, blocks, budgets, reviewsDue }. */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json(await focusDay(workspaceId, req.nextUrl.searchParams.get("day"))))
}

/** POST /api/focus — { projectId, day?, startTime?, minutes?, kind? } → the new block. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  return withServiceErrors(async () => NextResponse.json(await createBlock(workspaceId, body), { status: 201 }))
}
