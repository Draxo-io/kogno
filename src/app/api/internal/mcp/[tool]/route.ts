import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { checkInternalToken } from "@/server/internal-auth"
import { runMcpWriteTool } from "@/server/mcp-tools"

/**
 * POST /api/internal/mcp/<tool>
 * Body: { workspaceId: string, args: object }
 *
 * Called only by the MCP server (mcp-server/src/app-client.ts) for its write
 * tools, so they run through the same service layer as the app (AUD-22).
 * Auth: INTERNAL_API_TOKEN (Bearer). The workspace comes from the MCP's OAuth
 * token (or WORKSPACE_ID for the local stdio server) and is checked to exist.
 *
 * Response: { result: <the tool's JSON payload>, isError?: true }
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  if (!checkInternalToken(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const { tool } = await params
  const body = await req.json().catch(() => null) as { workspaceId?: unknown; args?: unknown } | null
  const workspaceId = body?.workspaceId
  if (typeof workspaceId !== "string" || !workspaceId) {
    return NextResponse.json({ error: "workspaceId required" }, { status: 400 })
  }
  const args = body?.args
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return NextResponse.json({ error: "args must be an object" }, { status: 400 })
  }

  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } })
  if (!workspace) return NextResponse.json({ error: "unknown workspace" }, { status: 403 })

  try {
    const result = await runMcpWriteTool(workspaceId, tool, args as Record<string, unknown>)
    if (!result) return NextResponse.json({ error: `unknown tool: ${tool}` }, { status: 404 })
    return NextResponse.json({ result: result.payload, ...(result.isError && { isError: true }) })
  } catch (err) {
    console.error(`internal MCP tool ${tool} failed:`, err)
    return NextResponse.json({ error: "internal error" }, { status: 500 })
  }
}
