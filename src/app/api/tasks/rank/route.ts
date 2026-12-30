import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { setTaskRanks } from "@/server/services/tasks"

/** TSK-22: POST { ranks: { [taskId]: number } } — the hidden order after a move. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    const body = await readJson<{ ranks?: Record<string, unknown> }>(req)
    return NextResponse.json({ updated: await setTaskRanks(workspaceId, body.ranks ?? {}) })
  })
}
