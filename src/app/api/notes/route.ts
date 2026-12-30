import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { createNote } from "@/server/services/notes"
import { attachCalendarFiles } from "@/server/services/attachments"
import { noteListSelect } from "@/server/services/note-list"

export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { searchParams } = req.nextUrl

  const isDraft = searchParams.get("isDraft")
  const projectId = searchParams.get("projectId")
  const personId = searchParams.get("personId")
  const excludeId = searchParams.get("excludeId")
  const archived = searchParams.get("archived")
  const dateFrom = searchParams.get("dateFrom")
  const dateTo = searchParams.get("dateTo")
  const source = searchParams.get("source") // "human" | "agent" | "voice" | "all"
  const review = searchParams.get("review") === "1" // only notes waiting in "To Review"
  // Optional cap (e.g. ?take=12 for pickers); default: every matching note.
  const takeParam = Number(searchParams.get("take"))
  const take = Number.isFinite(takeParam) && takeParam > 0 ? Math.min(Math.floor(takeParam), 500) : undefined

  const notes = await prisma.note.findMany({
    where: {
      workspaceId,
      ...(archived === "true" ? { archivedAt: { not: null } } : archived === "all" ? {} : { archivedAt: null }),
      ...(isDraft !== null && { isDraft: isDraft === "true" }),
      // Default: human + voice notes. Pass source=all to include agent notes too.
      ...(source === "all"
        ? {}
        : source
          ? { source }
          : { source: { in: ["human", "voice"] } }),
      ...(projectId && { projects: { some: { projectId } } }),
      ...(personId && { people: { some: { personId } } }),
      ...(excludeId && { id: { not: excludeId } }),
      ...(review && { needsReview: true }),
      ...(dateFrom || dateTo
        ? {
            date: {
              ...(dateFrom && { gte: new Date(dateFrom) }),
              ...(dateTo && { lte: new Date(dateTo + "T23:59:59.999Z") }),
            },
          }
        : {}),
    },
    // Lite shape (no body / annotations): the list only shows cards and rows;
    // the detail loads the full note from GET /api/notes/<id>.
    select: noteListSelect,
    orderBy: { updatedAt: "desc" },
    ...(take && { take }),
  })

  return NextResponse.json(notes)
}

export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const b = await req.json()

  return withServiceErrors(async () => {
    const { note, created } = await createNote(
      workspaceId,
      {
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
        // NOT-04: "Is this the meeting X?" accepted → linked to the event.
        calendarEventId: typeof b.calendarEventId === "string" && b.calendarEventId ? b.calendarEventId : null,
        eventEndAt: b.eventEndAt,
        // The schema default for notes created here has always been "draft".
        isDraft: b.isDraft ?? true,
        projectIds: b.projectIds,
        personIds: b.personIds,
      },
      // 10 s idempotency window: double-submits, re-renders and retries
      // return the note just created instead of duplicating it.
      { idempotencyWindowMs: 10_000 },
    )
    // Drive files on the calendar invite enter on their own (NOT-18).
    if (created && Array.isArray(b.driveFiles) && b.driveFiles.length) {
      await attachCalendarFiles(workspaceId, note.id, b.driveFiles)
    }
    return NextResponse.json(note, { status: created ? 201 : 200 })
  })
}
