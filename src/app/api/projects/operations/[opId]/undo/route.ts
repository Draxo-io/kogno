import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { undoOperation } from "@/server/services/project-operations"

/** POST — reverts the Kogno side of a reorganisation (UNI-08). The local script has its own --undo. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ opId: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { opId } = await params
  return withServiceErrors(async () => NextResponse.json(await undoOperation(workspaceId, opId)))
}
