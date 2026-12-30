import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { buildWorkspaceExport } from "@/server/services/export"

export const dynamic = "force-dynamic"

/** GET /api/export — everything in the workspace as one JSON file (L13). */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  const payload = await buildWorkspaceExport(workspaceId)
  const filename = `kogno-export-${payload.exportedAt.slice(0, 10)}.json`
  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  })
}
