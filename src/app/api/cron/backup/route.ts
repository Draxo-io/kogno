import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { runBackup } from "@/lib/backup-drive"

/**
 * POST /api/cron/backup
 * Called nightly by your scheduler (see docs/self-hosting.md).
 * Protected by CRON_SECRET: send it as Authorization: Bearer {secret}.
 */
export async function GET(req: Request) {
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const started = Date.now()
  const results = await runBackup()
  const elapsed = Date.now() - started

  const allOk = results.every((r) => r.success || r.skipped)

  return NextResponse.json(
    {
      ok: allOk,
      elapsed_ms: elapsed,
      backups: results,
    },
    { status: allOk ? 200 : 500 }
  )
}
