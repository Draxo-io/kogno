/**
 * What the new note / agenda dialog suggests (NOT-13, NOT-15, NOT-16):
 * recent projects, the project's most repeated titles (with the people and
 * place of the last note with each), the project's usual people, platforms
 * by use and the places already used.
 */

import { prisma } from "@/lib/prisma"
import { frequentTitles } from "@/lib/note-titles"
import { rankPlatforms } from "@/lib/meeting-platform"

const personSelect = { id: true, name: true, avatarUrl: true, threeLetterCode: true } as const

export async function noteSuggestions(workspaceId: string, projectId?: string | null) {
  const base = { workspaceId, archivedAt: null, NOT: { source: "agent" } } as const

  const [recent, projectNotes, videoNotes, placeNotes, members] = await Promise.all([
    // Recent projects: by the latest note that uses them.
    prisma.noteProject.findMany({
      where: { note: base, project: { workspaceId, archivedAt: null } },
      select: { projectId: true, project: { select: { id: true, name: true, parent: { select: { id: true, name: true } } } }, note: { select: { date: true, createdAt: true } } },
      orderBy: { note: { createdAt: "desc" } },
      take: 300,
    }),
    prisma.note.findMany({
      where: { ...base, ...(projectId ? { projects: { some: { projectId } } } : {}) },
      select: {
        id: true, title: true, date: true, createdAt: true, locationType: true, locationValue: true, locationLink: true,
        people: { select: { person: { select: personSelect } } },
      },
      orderBy: { createdAt: "desc" },
      take: projectId ? 300 : 150,
    }),
    prisma.note.findMany({
      where: { ...base, locationType: "VIDEO_CALL", locationValue: { not: null } },
      select: { locationValue: true },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.note.findMany({
      where: { ...base, locationType: "LOCATION", locationValue: { not: null } },
      select: { locationValue: true, locationLat: true, locationLng: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    projectId
      ? prisma.projectPerson.findMany({ where: { projectId, project: { workspaceId }, person: { archivedAt: null } }, select: { person: { select: personSelect } } })
      : Promise.resolve([]),
  ])

  const seen = new Set<string>()
  const recentProjects = recent
    .filter((r) => (seen.has(r.projectId) ? false : (seen.add(r.projectId), true)))
    .slice(0, 8)
    .map((r) => r.project)

  const titles = frequentTitles(projectNotes, 8).map((t) => ({
    title: t.title,
    count: t.count,
    lastDate: t.lastDate,
    people: t.last.people.map((p) => p.person),
    locationType: t.last.locationType,
    locationValue: t.last.locationValue,
    locationLink: t.last.locationLink,
  }))

  // Usual people: members of the project first, then the most frequent in its notes.
  const counts = new Map<string, { person: (typeof members)[number]["person"]; count: number }>()
  for (const m of members) counts.set(m.person.id, { person: m.person, count: 1000 })
  if (projectId) {
    for (const n of projectNotes) for (const p of n.people) {
      const c = counts.get(p.person.id)
      counts.set(p.person.id, { person: p.person, count: (c?.count ?? 0) + 1 })
    }
  }
  const projectPeople = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 10).map((c) => c.person)

  const places = new Map<string, { name: string; lat: number | null; lng: number | null; count: number }>()
  for (const n of placeNotes) {
    const name = n.locationValue!.trim()
    const key = name.toLowerCase()
    const p = places.get(key) ?? { name, lat: null, lng: null, count: 0 }
    p.count++
    if (p.lat === null && n.locationLat !== null && n.locationLng !== null) {
      p.lat = n.locationLat
      p.lng = n.locationLng
    }
    places.set(key, p)
  }

  return {
    recentProjects,
    titles,
    projectPeople,
    platforms: rankPlatforms(videoNotes.map((n) => n.locationValue)),
    places: [...places.values()].sort((a, b) => b.count - a.count).slice(0, 12),
  }
}
