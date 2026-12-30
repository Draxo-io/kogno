import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId, getSession } from "@/lib/session"
import { logJournalEntry } from "@/lib/journal"
import { readJson, withServiceErrors } from "@/server/http"
import { invalid, notFound } from "@/server/services/errors"

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const session = await getSession()
  const { id } = await params

  return withServiceErrors(async () => {
    const note = await prisma.note.findFirst({ where: { id, workspaceId }, select: { id: true } })
    if (!note) throw notFound()

    const { text } = await readJson<{ text?: unknown }>(req)
    if (typeof text !== "string" || !text.trim()) throw invalid("text is required")

    const annotation = await prisma.noteAnnotation.create({
      data: {
        noteId: id,
        authorName: session.user.name || "Unknown",
        text,
      },
    })
    await logJournalEntry(workspaceId, "EDITED", "NOTE", id, { action: "annotation_added", annotationId: annotation.id })

    return NextResponse.json(annotation, { status: 201 })
  })
}
