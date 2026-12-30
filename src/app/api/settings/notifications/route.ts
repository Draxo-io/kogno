import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getNotificationSettings, listSeriesRules, updateNotificationSettings } from "@/server/services/calendar-suggestions"

/** GET /api/settings/notifications — settings, series rules and this workspace's devices. */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  const [settings, rules, devices] = await Promise.all([
    getNotificationSettings(workspaceId),
    listSeriesRules(workspaceId),
    prisma.pushSubscription.findMany({
      where: { workspaceId, archivedAt: null },
      select: { id: true, endpoint: true, deviceType: true, userAgent: true, createdAt: true, lastSuccessAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ])
  return NextResponse.json({ settings, rules, devices, pushConfigured: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) })
}

/** PATCH /api/settings/notifications — any subset of the settings. */
export async function PATCH(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = await req.json().catch(() => ({}))
  return withServiceErrors(async () => NextResponse.json(await updateNotificationSettings(workspaceId, body ?? {})))
}
