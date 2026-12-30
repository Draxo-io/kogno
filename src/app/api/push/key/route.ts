import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { vapidConfig } from "@/server/services/push"

/** GET /api/push/key — the VAPID public key the browser subscribes with (null when push isn't set up). */
export async function GET() {
  await getWorkspaceId()
  return NextResponse.json({ publicKey: vapidConfig()?.publicKey ?? null })
}
