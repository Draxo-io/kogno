import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getOnboardingStatus } from "@/server/services/onboarding"

export const dynamic = "force-dynamic"

/** GET /api/onboarding — which of the three first steps this workspace has done (L12). */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json(await getOnboardingStatus(workspaceId)))
}
