import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { prisma } from "@/lib/prisma"
import { runMeetImport } from "@/server/services/integration-status"

/** Cron (every 15 min): import Google Meet "Anotações do Gemini" for every workspace with Google linked. */
export async function GET(req: Request) {
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const workspaces = await prisma.workspace.findMany({
    where: { user: { accounts: { some: { provider: "google" } } } },
    select: { id: true },
  })

  const results = []
  for (const ws of workspaces) {
    try {
      const r = await runMeetImport(ws.id)
      results.push({
        workspaceId: ws.id,
        scanned: r.scanned, created: r.created, attached: r.attached,
        updated: r.updated, failed: r.failed, partial: r.partial,
      })
    } catch (err) {
      results.push({ workspaceId: ws.id, error: err instanceof Error ? err.message : String(err) })
    }
  }

  return NextResponse.json({ workspaces: workspaces.length, results })
}
