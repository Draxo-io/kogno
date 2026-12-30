import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { invalid } from "@/server/services/errors"
import { applyOperation, listOperations, parseOpParams, planOperation } from "@/server/services/project-operations"

/** GET — the project's reorganisations (UNI-08), newest first, with whether they were undone. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await listOperations(workspaceId, id)))
}

/**
 * POST { kind: RENAME|MOVE|PROMOTE|MERGE|SPLIT, …params, dryRun?: true, confirm?: true }
 *   dryRun: true  → { plan } — nothing changes;
 *   confirm: true → applies the Kogno side in one transaction and returns
 *                   { operationId, plan, projectId }. The local steps (Drive
 *                   folder, Claude Code memory) are in the script at
 *                   GET /api/projects/operations/<operationId>/script.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    const op = parseOpParams(b.kind, b)
    if (b.dryRun === true) return NextResponse.json({ plan: await planOperation(workspaceId, id, op) })
    if (b.confirm !== true) throw invalid("Review the plan first: send dryRun: true, then confirm: true")
    return NextResponse.json(await applyOperation(workspaceId, id, op), { status: 201 })
  })
}
