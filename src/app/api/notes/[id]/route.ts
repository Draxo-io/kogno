import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getOptionalSession, getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { archiveNote, updateNote } from "@/server/services/notes"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params

  const note = await prisma.note.findFirst({
    where: { id, workspaceId },
    include: {
      projects: { include: { project: { include: { parent: { select: { id: true, name: true } } } } } },
      people: { include: { person: true } },
      annotations: { where: { archivedAt: null }, orderBy: { createdAt: "asc" } },
      tasks: {
        where: { archivedAt: null },
        orderBy: { createdAt: "desc" },
      },
      meetingRecords: { orderBy: { meetingAt: "asc" } },
      attachments: { where: { archivedAt: null }, orderBy: { createdAt: "asc" } },
      // Follow-ups agreed in this meeting (they have no noteId of their own).
      agreedTasks: {
        where: { archivedAt: null },
        select: { id: true, title: true, status: true, assigneePersonId: true },
      },
    },
  })

  if (!note) return NextResponse.json({ error: "Not found" }, { status: 404 })
  // The signed-in user's name tells "I do" from "Others do" in Gemini's next steps.
  const session = await getOptionalSession()
  return NextResponse.json({ ...note, viewer: { name: session?.user.name ?? null, email: session?.user.email ?? null } })
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson<Record<string, any>>(req) // eslint-disable-line @typescript-eslint/no-explicit-any
    return NextResponse.json(
      await updateNote(workspaceId, id, {
        title: b.title,
        body: b.body,
        bodyMd: b.bodyMd,
        date: b.date,
        time: b.time,
        locationType: b.locationType,
        locationValue: b.locationValue,
        locationLink: b.locationLink,
        locationLat: b.locationLat,
        locationLng: b.locationLng,
        isDraft: b.isDraft,
        needsReview: b.needsReview,
        projectIds: b.projectIds,
        personIds: b.personIds,
        ...(b.archivedAt === null && { archivedAt: null }),
      }),
    )
  })
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await archiveNote(workspaceId, id)))
}
