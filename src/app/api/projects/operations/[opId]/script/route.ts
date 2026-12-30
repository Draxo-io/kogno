import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { operationScript } from "@/server/services/project-operations"

/**
 * GET — the local script of a reorganisation (UNI-08): scripts/reorg/apply-op.py
 * with the plan embedded. Dry run by default; --apply writes an undo file.
 * ?format=json returns the plan only (for `apply-op.py plan.json`).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ opId: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { opId } = await params
  return withServiceErrors(async () => {
    const { filename, script, plan } = await operationScript(workspaceId, opId)
    if (req.nextUrl.searchParams.get("format") === "json") return NextResponse.json(plan)
    return new NextResponse(script, {
      headers: {
        "Content-Type": "text/x-python; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    })
  })
}
