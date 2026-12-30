import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { rateLimit } from "@/server/rate-limit"
import { withServiceErrors } from "@/server/http"
import { savePhotoToGoogle } from "@/server/services/avatars"

/**
 * POST — "Save photo to Google Contacts" (PPL-01). Only ever called by that
 * button. 403 { code: "scope_missing" } → the page asks for the `contacts`
 * permission (startGoogleConsent("contactsWrite")).
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const limited = await rateLimit(workspaceId, "avatarLookup")
  if (limited) return limited
  return withServiceErrors(async () => NextResponse.json(await savePhotoToGoogle(workspaceId, id)))
}
