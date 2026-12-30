import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { getGoogleAccount } from "@/lib/google-token"
import { hasFeatureScopes } from "@/lib/google-scopes"
import { getMeetImportStatus } from "@/server/services/integration-status"

/**
 * GET /api/meetings/status — the last Meet import (NOT-01, NOT-02):
 * { connected, lastRunAt, lastSuccessAt, error, errorCode, result }.
 * `connected` is false without Google or without the Drive scope.
 */
export async function GET() {
  const session = await getSession()
  const workspaceId = session.user.workspaceId!
  const [account, status] = await Promise.all([getGoogleAccount(session.user.id), getMeetImportStatus(workspaceId)])
  const connected = !!account && hasFeatureScopes("drive", account.scope)
  return NextResponse.json({
    connected,
    hasGoogle: !!account,
    lastRunAt: status?.lastRunAt ?? null,
    lastSuccessAt: status?.lastSuccessAt ?? null,
    error: status?.lastError ?? (account && !connected ? "Google Drive is not connected" : null),
    errorCode: status?.lastErrorCode ?? (account && !connected ? "scope_missing" : null),
    result: status?.lastResult ?? null,
  })
}
