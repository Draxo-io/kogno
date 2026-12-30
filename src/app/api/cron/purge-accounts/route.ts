import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { purgeDueAccounts } from "@/server/services/account-deletion"

/**
 * Cron (daily, L13): purges the accounts whose deletion was requested more
 * than ACCOUNT_DELETION_GRACE_DAYS ago (30 by default).
 */
export async function GET(req: Request) {
  // Fail closed, same as the other crons.
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return NextResponse.json(await purgeDueAccounts())
}
