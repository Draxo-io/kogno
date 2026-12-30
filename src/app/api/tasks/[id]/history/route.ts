import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { taskHistory } from "@/server/services/tasks"

/** GET /api/tasks/<id>/history?today=YYYY-MM-DD → { events: [{ at, label }] } (follow-up dialog). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const today = req.nextUrl.searchParams.get("today")
  return withServiceErrors(async () => NextResponse.json({ events: await taskHistory(workspaceId, id, today) }))
}
