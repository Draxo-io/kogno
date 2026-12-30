import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { readJson, withServiceErrors } from "@/server/http"
import { recordBackupStatus } from "@/server/services/settings"

/**
 * POST /api/cron/backup-status — the server's backup script reports
 * { ok, lastDumpAt, offsiteAt, hourlyCopies, note } after each run, so
 * Settings → Privacy and data shows the backups' state (SET-01).
 * Protected by CRON_SECRET (Authorization: Bearer …), fail closed.
 */
export async function POST(req: Request) {
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return withServiceErrors(async () => NextResponse.json(await recordBackupStatus(await readJson(req))))
}
