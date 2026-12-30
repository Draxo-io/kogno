import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { undoAgentAction } from "@/server/services/agent-activity"

/** POST — undo an agent's creation (archives it) or archive (restores it). SET-01, AI & MCP. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await undoAgentAction(workspaceId, id)))
}
