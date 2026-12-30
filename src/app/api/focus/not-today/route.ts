import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { notToday, undoNotToday } from "@/server/services/focus-tasks"

/** POST /api/focus/not-today (TDY-02) — { id } moves a focus to the project's next day; { undo } puts it back. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = await req.json().catch(() => ({}))
  return withServiceErrors(async () => NextResponse.json(
    body?.undo ? await undoNotToday(workspaceId, body.undo) : await notToday(workspaceId, String(body?.id ?? "")),
  ))
}
