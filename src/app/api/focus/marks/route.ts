import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { focusMarks } from "@/server/services/focus"

/** GET /api/focus/marks (FOC-03) — { [projectId]: "own" | "parent" } for the projects in focus. */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json(await focusMarks(workspaceId)))
}
