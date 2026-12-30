import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { subscribe, unsubscribe } from "@/server/services/push"

/** POST /api/push/subscriptions { subscription, deviceType } — this device turns notifications on. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const b = await req.json().catch(() => ({}))
  return withServiceErrors(async () => {
    const row = await subscribe(workspaceId, b.subscription, b.deviceType, req.headers.get("user-agent"))
    return NextResponse.json({ id: row.id, deviceType: row.deviceType }, { status: 201 })
  })
}

/** DELETE /api/push/subscriptions?endpoint=… — this device turns them off. */
export async function DELETE(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  await unsubscribe(workspaceId, req.nextUrl.searchParams.get("endpoint") ?? "")
  return NextResponse.json({ ok: true })
}
