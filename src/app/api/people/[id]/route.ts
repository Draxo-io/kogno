import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { exactDuplicateIndex } from "@/lib/people-dedup"
import { withServiceErrors } from "@/server/http"
import { archivePerson, updatePerson } from "@/server/services/people"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params

  const person = await prisma.person.findFirst({
    where: { id, workspaceId },
    include: {
      // The person's own meetings and notes — not archived, not the agent's
      // hidden memory notes. Newest first, for the timeline.
      notes: {
        where: { note: { archivedAt: null, source: { not: "agent" } } },
        // Lite rows: the timeline shows title, date and whether it is an agenda.
        include: { note: { select: { id: true, title: true, isDraft: true, date: true, time: true, needsReview: true, createdVia: true } } },
        orderBy: { note: { date: "desc" } },
      },
      projects: { include: { project: { include: { parent: { select: { id: true, name: true } } } } } },
    },
  })

  if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })

  // Other active contacts sharing an email, phone or the exact name, so the
  // page can offer to merge them.
  let possibleDuplicates: { id: string; name: string }[] = []
  if (!person.archivedAt) {
    const everyone = await prisma.person.findMany({
      where: { workspaceId, archivedAt: null },
      select: { id: true, name: true, email: true, phone: true, emails: true, phones: true },
    })
    const others = exactDuplicateIndex(everyone).get(person.id)
    if (others) possibleDuplicates = everyone.filter((p) => others.has(p.id)).map((p) => ({ id: p.id, name: p.name }))
  }

  return NextResponse.json({ ...person, possibleDuplicates })
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const body = await req.json()
  return withServiceErrors(async () => NextResponse.json(await updatePerson(workspaceId, id, body)))
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await archivePerson(workspaceId, id)))
}
