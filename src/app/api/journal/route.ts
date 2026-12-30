import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"

const DAYS_PER_PAGE = 30

export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { searchParams } = req.nextUrl

  const page = Math.max(1, parseInt(searchParams.get("page") || "1"))
  const entityType = searchParams.get("entityType")

  // Page 1 = today back 30 days, page 2 = 31-60 days ago, etc.
  const now = new Date()
  const endDate = new Date(now)
  endDate.setDate(endDate.getDate() - (page - 1) * DAYS_PER_PAGE)
  endDate.setHours(23, 59, 59, 999)

  const startDate = new Date(endDate)
  startDate.setDate(startDate.getDate() - DAYS_PER_PAGE + 1)
  startDate.setHours(0, 0, 0, 0)

  const [entries, olderCount] = await Promise.all([
    prisma.journalEntry.findMany({
      where: {
        workspaceId,
        date: { gte: startDate, lte: endDate },
        ...(entityType && { entityType: entityType as "TASK" | "NOTE" | "PROJECT" | "ROUTINE" }),
      },
      orderBy: { date: "desc" },
    }),
    prisma.journalEntry.count({
      where: {
        workspaceId,
        date: { lt: startDate },
        ...(entityType && { entityType: entityType as "TASK" | "NOTE" | "PROJECT" | "ROUTINE" }),
      },
    }),
  ])

  return NextResponse.json({ entries, hasMore: olderCount > 0 })
}
