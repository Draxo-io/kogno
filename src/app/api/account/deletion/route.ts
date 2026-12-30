import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { cancelAccountDeletion, getDeletionState, requestAccountDeletion } from "@/server/services/account-deletion"

export const dynamic = "force-dynamic"

/** GET — the pending deletion, or { deletion: null } (L13). */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json({ deletion: await getDeletionState(workspaceId) }))
}

/** POST { confirmEmail } — requests the deletion of the account. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    const b = await readJson(req)
    return NextResponse.json({ deletion: await requestAccountDeletion(workspaceId, b.confirmEmail) })
  })
}

/** DELETE — cancels a pending deletion. */
export async function DELETE() {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    await cancelAccountDeletion(workspaceId)
    return NextResponse.json({ deletion: null })
  })
}
