import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/generated/prisma/client"
import { getWorkspaceId } from "@/lib/session"
import { exactDuplicateIndex } from "@/lib/people-dedup"
import { createPerson } from "@/server/services/people"

export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const archived = req.nextUrl.searchParams.get("archived")
  const q = req.nextUrl.searchParams.get("q")?.trim()

  const active = req.nextUrl.searchParams.get("active")
  // ?view=picker: only what the pickers and filters show (usePeople).
  const picker = req.nextUrl.searchParams.get("view") === "picker"

  const where: Prisma.PersonWhereInput = {
    workspaceId,
    ...(archived === "true" ? { archivedAt: { not: null } } : archived === "all" ? {} : { archivedAt: null }),
    ...(active === "true" && { isFavorite: true }),
    ...(q && {
      OR: [
        { name:  { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
      ],
    }),
  }
  const take = q ? 10 : undefined

  // Flag people who share an email, phone or identical name with another
  // active contact, so pickers can warn before linking the wrong one. Only
  // meaningful over the full list, not a 10-row search page.
  const duplicates = <T extends Parameters<typeof exactDuplicateIndex>[0][number]>(rows: T[]) =>
    q ? new Map<string, Set<string>>() : exactDuplicateIndex(rows)

  if (picker) {
    const people = await prisma.person.findMany({
      where,
      select: {
        id: true, name: true, threeLetterCode: true, avatarUrl: true, avatarSource: true, importedFromGoogle: true,
        email: true, phone: true, company: true,
        // Only for the duplicate flag; not sent.
        emails: true, phones: true,
        _count: { select: { notes: true } },
      },
      orderBy: { name: "asc" },
      take,
    })
    const dupIndex = duplicates(people)
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    return NextResponse.json(people.map(({ emails, phones, ...p }) => ({ ...p, possibleDuplicate: dupIndex.has(p.id) })))
  }

  const people = await prisma.person.findMany({
    where,
    include: { _count: { select: { notes: true, tasks: true, projects: true } } },
    orderBy: { name: "asc" },
    take,
  })
  const dupIndex = duplicates(people)
  return NextResponse.json(people.map((p) => ({ ...p, possibleDuplicate: dupIndex.has(p.id) })))
}

export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = await req.json()

  // ?force=1 skips the name check (the user explicitly confirmed). Email and
  // phone duplicates are always returned, never bypassed.
  const force = req.nextUrl.searchParams.get("force") === "1"
  const res = await createPerson(workspaceId, body, { onNameConflict: force ? "create" : "ask" })

  if (res.status === "existing") {
    return NextResponse.json(res.person, { status: 200, headers: { "X-Duplicate": `${res.matchedBy}_duplicate` } })
  }
  if (res.status === "name_conflict") {
    return NextResponse.json({ type: "name_conflict", candidates: res.candidates }, { status: 409 })
  }
  return NextResponse.json(res.person, { status: 201 })
}
