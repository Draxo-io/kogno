import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { projectFocus } from "@/server/services/focus"

/** GET /api/projects/<id>/focus (FOC-03) — { focus, coveredBy, settings }. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await projectFocus(workspaceId, id, req.nextUrl.searchParams.get("today"))))
}
