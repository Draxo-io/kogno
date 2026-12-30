import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { bulkCreateMilestones } from "@/server/services/milestones"

/**
 * POST /api/milestones/bulk — TML-03 plumbing: creates milestones from an
 * approved proposal list. Body: { proposals: MilestoneProposal[], apply?: true }.
 * **Dry run unless `apply: true`.** Each proposal needs evidence { type, ref };
 * duplicates are skipped, so a second run is safe.
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    const b = await readJson<{ proposals?: unknown; apply?: unknown }>(req)
    return NextResponse.json(await bulkCreateMilestones(workspaceId, b.proposals, { apply: b.apply === true }))
  })
}
