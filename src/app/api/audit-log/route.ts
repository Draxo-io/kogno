import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { noteMarkdown } from "@/lib/note-body"
import { getWorkspaceId } from "@/lib/session"
import { entityHref, undoKindOf } from "@/server/services/agent-activity"

export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { searchParams } = new URL(req.url)

  // "read" | "write" | "archive" | "changes" (write + archive: "only what changed") | null (all)
  const action = searchParams.get("action")
  const tool = searchParams.get("tool")
  const limit = Math.min(parseInt(searchParams.get("limit") ?? "50"), 200)
  const cursor = searchParams.get("cursor") // for pagination

  const where: Record<string, unknown> = { workspaceId }
  if (action === "changes") where.action = { in: ["write", "archive"] }
  else if (action) where.action = action
  if (tool) where.tool = tool

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
  })

  const hasMore = logs.length > limit
  if (hasMore) logs.pop()

  // For notes created by AI, attach the note content for inline preview
  const noteIds = logs
    .filter((l) => l.entityType === "note" && (l.action === "write" || l.action === "archive"))
    .map((l) => l.entityId)
    .filter(Boolean) as string[]

  let noteMap: Record<string, { title: string; bodyMd: string | null }> = {}
  if (noteIds.length > 0) {
    const notes = await prisma.note.findMany({
      where: { id: { in: noteIds }, workspaceId },
      select: { id: true, title: true, body: true, bodyMd: true },
    })
    noteMap = Object.fromEntries(notes.map((n) => [n.id, { title: n.title, bodyMd: noteMarkdown(n) || null }]))
  }

  const enriched = logs.map((l) => ({
    ...l,
    notePreview: l.entityId && noteMap[l.entityId] ? noteMap[l.entityId] : undefined,
    // SET-01: a link to what was touched, and whether "Undo" applies
    href: entityHref(l.entityType, l.entityId),
    undo: undoKindOf(l),
  }))

  return NextResponse.json({
    logs: enriched,
    nextCursor: hasMore ? logs[logs.length - 1].id : null,
  })
}
