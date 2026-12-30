import { NextRequest, NextResponse } from "next/server"
import { getOptionalSession } from "@/lib/session"
import { getGoogleAccount, getGoogleToken, hasScope } from "@/lib/google-token"
import { GOOGLE_FEATURE_SCOPES, isGoogleFeature } from "@/lib/google-scopes"

/**
 * A Google access token for the Picker, refreshed when it expires within 5
 * minutes. `?need=drive`: 403 { error: "scope_missing" } when the grant has
 * no Drive access, so the app asks to connect Drive instead of opening a
 * Picker that only shows Google's "403. That's an error".
 */
export async function GET(req: NextRequest) {
  const session = await getOptionalSession()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const accessToken = await getGoogleToken(session.user.id, { minValiditySec: 300 })
  if (!accessToken) {
    return NextResponse.json({ error: "No Google account linked" }, { status: 404 })
  }
  const need = req.nextUrl.searchParams.get("need")
  if (isGoogleFeature(need)) {
    // Read after the refresh above, which stores the scopes Google really grants.
    const account = await getGoogleAccount(session.user.id)
    if (!GOOGLE_FEATURE_SCOPES[need].every((s) => hasScope(account?.scope, s))) {
      return NextResponse.json({ error: "scope_missing", feature: need }, { status: 403 })
    }
  }
  return NextResponse.json({ accessToken })
}
