import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { healthMilestonesEnabled } from "@/lib/features"
import { readJson, withServiceErrors } from "@/server/http"
import { birthDateOf, createMilestone, listMilestones, type MilestoneInput } from "@/server/services/milestones"

/**
 * GET /api/milestones?category=&line=&q=&from=&to= — the Milestones page
 * (TML-01): milestones, lines with their summaries, and the birth date for
 * the seven-year view. The app is the user's own screen, so restricted
 * (health) milestones are included; the MCP leaves them out unless asked.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const q = req.nextUrl.searchParams
  return withServiceErrors(async () => {
    const [list, birthDate] = await Promise.all([
      listMilestones(workspaceId, {
        category: q.get("category"), line: q.get("line"), query: q.get("q"), from: q.get("from"), to: q.get("to"),
        includeRestricted: true,
        // A note's milestones box: ?projectIds=a,b&noteId=x
        projectIds: q.get("projectIds")?.split(",").filter(Boolean) ?? null,
        evidenceNoteId: q.get("noteId"),
      }),
      birthDateOf(workspaceId),
    ])
    return NextResponse.json({ ...list, birthDate, healthEnabled: healthMilestonesEnabled() })
  })
}

/**
 * POST /api/milestones — { text } (the one-line quick add, "Started X 10 mg —
 * Mar 2024") and/or fields (title, category, kind, date, line, dose, details,
 * evidence { type, ref, label }, today). Returns the milestone and a one-line
 * confirmation.
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    const b = await readJson<MilestoneInput>(req)
    const res = await createMilestone(workspaceId, { ...b, createdVia: "APP" }, { origin: "app" })
    return NextResponse.json(res, { status: 201 })
  })
}
