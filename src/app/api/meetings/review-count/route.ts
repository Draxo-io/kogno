import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"

/** GET /api/meetings/review-count — how many imported notes wait in "To Review". */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  const count = await prisma.note.count({
    where: { workspaceId, needsReview: true, archivedAt: null },
  })
  return NextResponse.json({ count })
}
