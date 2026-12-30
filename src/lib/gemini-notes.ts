/**
 * gemini-notes.ts
 * Imports Google Meet "Anotações do Gemini" from Drive.
 *
 * A run lists the Gemini notes the user owns (cheap: metadata only) and
 * exports just the ones that are new or changed since last import. Only
 * documents the user owns are imported: Meet saves them in the user's own
 * Drive, and a document someone else shared under a "Notes by Gemini" name
 * must not be able to write into the user's notes. Regular runs only list
 * documents modified since the last success (minus a margin, `modifiedSince`);
 * runMeetImport does a full listing at most once a day, which also retries
 * a failed document.
 *
 * Where a document lands:
 *   - it names a calendar event that already has a note → attached to it
 *   - otherwise → a new note named after the event (or by Claude when Meet
 *     only says "Reunião iniciada às …"). An occurrence of a recurring series
 *     takes the projects and people of the series' last reviewed note (NOT-05);
 *     otherwise the attendees' email domain or their projects decide (UNI-04,
 *     src/lib/project-router.ts).
 *     It waits in "To Review" only without history and without a clear
 *     project, or when a time match is in doubt (NOT-06, src/lib/meet-review.ts).
 */

import { prisma } from "./prisma"
import { getGoogleToken } from "./google-token"
import { normalizeSearch } from "./utils"
import { createNote } from "@/server/services/notes"
import { suggestMeetingTitle } from "./meeting-title"
import { inheritFromSeries, pickInheritanceSource, seriesIdOf } from "./calendar-series"
import { isTimeMatchCertain, needsMeetReview } from "./meet-review"
import { routeProject } from "./project-router"
import { loadProjectIndex } from "@/server/services/project-router"
import {
  isGeminiNotesTitle,
  parseGeminiNotes,
  parseTitle,
  type ParsedGeminiNotes,
  type ParsedTitle,
} from "./gemini-notes-parser"

const DRIVE_FILES = "https://www.googleapis.com/drive/v3/files"
const DEFAULT_BUDGET_MS = 240_000

interface DriveFile {
  id: string
  name: string
  modifiedTime: string
  webViewLink?: string
}

export interface Participant {
  name?: string
  email?: string
  personId?: string
}

export interface ImportPlanItem {
  file: string
  action: "create" | "attach" | "update" | "unchanged" | "failed"
  title?: string | null
  noteId?: string
  people?: string[]
  error?: string
}

export interface SyncResult {
  scanned: number
  created: number
  attached: number
  updated: number
  unchanged: number
  failed: number
  /** True when the time budget ran out; the rest is picked up next run. */
  partial: boolean
  items: ImportPlanItem[]
}

/** The Drive query (exported for tests): the user's own Gemini notes, optionally modified after a moment. */
export function geminiDocsQuery(modifiedSince?: Date | null): string {
  return [
    "mimeType='application/vnd.google-apps.document'",
    "trashed=false",
    "'me' in owners",
    "(name contains 'Anotações do Gemini' or name contains 'Notes by Gemini')",
    ...(modifiedSince ? [`modifiedTime > '${modifiedSince.toISOString()}'`] : []),
  ].join(" and ")
}

async function listGeminiDocs(token: string, modifiedSince?: Date | null): Promise<DriveFile[]> {
  const q = geminiDocsQuery(modifiedSince)
  const files: DriveFile[] = []
  let pageToken: string | undefined
  do {
    const url = new URL(DRIVE_FILES)
    url.searchParams.set("q", q)
    url.searchParams.set("fields", "nextPageToken, files(id,name,modifiedTime,webViewLink)")
    url.searchParams.set("orderBy", "modifiedTime")
    url.searchParams.set("pageSize", "100")
    url.searchParams.set("supportsAllDrives", "true")
    url.searchParams.set("includeItemsFromAllDrives", "true")
    if (pageToken) url.searchParams.set("pageToken", pageToken)
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) throw new Error(`Drive list failed (${res.status}): ${await res.text()}`)
    const data = await res.json()
    files.push(...(data.files ?? []))
    pageToken = data.nextPageToken
  } while (pageToken)
  // `contains` matches word prefixes, so keep only real Gemini notes.
  return files.filter((f) => isGeminiNotesTitle(f.name))
}

async function exportMarkdown(token: string, fileId: string): Promise<string> {
  const url = `${DRIVE_FILES}/${encodeURIComponent(fileId)}/export?mimeType=text%2Fmarkdown`
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(`Drive export failed (${res.status})`)
  return res.text()
}

// ─── Participants ─────────────────────────────────────────

type KnownPerson = {
  id: string
  name: string
  email: string | null
  emails: unknown
  projects: { project: { id: string; name: string } }[]
}

const nameKey = (s: string) => normalizeSearch(s).replace(/\s+/g, " ").trim()
const firstLast = (s: string) => {
  const parts = nameKey(s).split(" ")
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0]
}

function resolveParticipants(
  parsed: ParsedGeminiNotes,
  people: KnownPerson[],
  owner: { name: string | null; email: string },
) {
  const byEmail = new Map<string, KnownPerson>()
  const byName = new Map<string, KnownPerson[]>()
  for (const p of people) {
    const addresses = [p.email, ...(Array.isArray(p.emails) ? (p.emails as { value?: string }[]).map((e) => e?.value) : [])]
    for (const a of addresses) if (a) byEmail.set(a.trim().toLowerCase(), p)
    for (const key of new Set([nameKey(p.name), firstLast(p.name)])) {
      byName.set(key, [...(byName.get(key) ?? []), p])
    }
  }
  const ownerEmail = owner.email.toLowerCase()
  const ownerNames = owner.name ? new Set([nameKey(owner.name), firstLast(owner.name)]) : new Set<string>()
  const isOwnerName = (n: string) => ownerNames.has(nameKey(n)) || ownerNames.has(firstLast(n))
  // A name only counts when it points at exactly one contact — a wrong link is
  // worse than a missing one.
  const findByName = (n: string) => {
    const hits = byName.get(nameKey(n)) ?? byName.get(firstLast(n)) ?? []
    return hits.length === 1 ? hits[0] : undefined
  }

  const participants: Participant[] = []
  const matched = new Map<string, KnownPerson>()

  for (const email of parsed.emails) {
    if (email === ownerEmail) continue
    const person = byEmail.get(email)
    if (person) matched.set(person.id, person)
    participants.push({ email, ...(person && { name: person.name, personId: person.id }) })
  }
  for (const speaker of parsed.speakers) {
    if (isOwnerName(speaker)) continue
    const person = findByName(speaker)
    if (person && matched.has(person.id)) continue // already listed through their email
    if (person) matched.set(person.id, person)
    participants.push({ name: speaker, ...(person && { personId: person.id }) })
  }

  return {
    participants,
    personIds: [...matched.keys()],
    personNames: [...matched.values()].map((p) => p.name),
  }
}

function fallbackTitle(t: ParsedTitle): string {
  if (!t.date) return "Google Meet meeting"
  const [, m, d] = t.date.split("-")
  return `Meeting on ${d}/${m}${t.time ? ` at ${t.time}` : ""}`
}

// Minutes apart a handwritten note may start. When people can't confirm the
// match (one side has none), only a much closer start counts.
const MATCH_WINDOW_MIN = 45
const MATCH_WINDOW_NO_PEOPLE_MIN = 20
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number)
  return h * 60 + m
}

/**
 * Minutes the user wrote by hand for this meeting, before notes were linked to
 * calendar events: same day, and a start close enough — confirmed by a shared
 * participant whenever both sides list people. With several candidates, the
 * one titled like the event wins, then the one sharing the most people.
 * Anything still ambiguous returns nothing: a separate note in "To Review"
 * beats a wrong merge.
 */
async function findHandwrittenNote(workspaceId: string, title: ParsedTitle, personIds: string[]) {
  if (!title.date || !title.time) return null
  const candidates = await prisma.note.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      date: new Date(title.date),
      calendarEventId: null,
      meetingRecords: { none: {} },
      NOT: { source: "agent" },
    },
    select: { id: true, title: true, time: true, people: { select: { personId: true } } },
  })
  const start = toMinutes(title.time)
  const meetingPeople = new Set(personIds)
  const fits = candidates
    .map((note) => ({
      note,
      shared: note.people.filter((p) => meetingPeople.has(p.personId)).length,
      gap: note.time ? Math.abs(toMinutes(note.time) - start) : null,
      bothHavePeople: note.people.length > 0 && meetingPeople.size > 0,
    }))
    .filter((c) =>
      c.bothHavePeople
        ? c.shared > 0 && (c.gap === null || c.gap <= MATCH_WINDOW_MIN)
        : c.gap !== null && c.gap <= MATCH_WINDOW_NO_PEOPLE_MIN,
    )
  const wanted = title.eventTitle ? nameKey(title.eventTitle) : null
  // NOT-06: only a doubtful time match goes to "To Review".
  const verdict = (c: (typeof fits)[number]) => ({
    note: c.note,
    certain: isTimeMatchCertain({ sameTitle: !!wanted && nameKey(c.note.title) === wanted, sharedPeople: c.shared, gapMin: c.gap }),
  })
  if (fits.length <= 1) return fits[0] ? verdict(fits[0]) : null

  if (wanted) {
    const sameTitle = fits.filter((c) => nameKey(c.note.title) === wanted)
    if (sameTitle.length === 1) return verdict(sameTitle[0])
  }
  const ranked = [...fits].sort((a, b) => b.shared - a.shared)
  // Picked among several candidates: always worth a look.
  return ranked[0].shared > ranked[1].shared ? { note: ranked[0].note, certain: false } : null
}

/** NOT-05: projects, people and title of the last reviewed note of the event's series. */
async function seriesInheritance(workspaceId: string, calendarEventId: string | null, personIds: string[], eventTitle: string | null) {
  const seriesId = seriesIdOf(calendarEventId)
  if (!seriesId) return null
  const notes = await prisma.note.findMany({
    where: { workspaceId, archivedAt: null, needsReview: false, calendarEventId: { startsWith: `${seriesId}_` } },
    select: {
      id: true, title: true, date: true, calendarEventId: true, needsReview: true, archivedAt: true,
      projects: { select: { projectId: true } }, people: { select: { personId: true } },
    },
    orderBy: { date: "desc" },
    take: 20,
  })
  const source = pickInheritanceSource(
    notes.map((n) => ({ ...n, projectIds: n.projects.map((p) => p.projectId), personIds: n.people.map((p) => p.personId) })),
    seriesId,
    calendarEventId,
  )
  return source ? inheritFromSeries(source, { personIds, title: eventTitle }) : null
}

const isUniqueViolation = (err: unknown) =>
  typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002"

// ─── Sync ─────────────────────────────────────────────────

export async function syncGeminiNotes(
  workspaceId: string,
  options: {
    dryRun?: boolean
    budgetMs?: number
    /** Only list documents modified after this moment (incremental run); none = every document. */
    modifiedSince?: Date | null
  } = {},
): Promise<SyncResult> {
  const { dryRun = false, budgetMs = DEFAULT_BUDGET_MS, modifiedSince = null } = options
  const deadline = Date.now() + budgetMs

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { userId: true, user: { select: { name: true, email: true } } },
  })
  if (!workspace) throw new Error("Workspace not found")
  const token = await getGoogleToken(workspace.userId)
  if (!token) throw new Error("No Google access token")

  const [files, existing, people, index] = await Promise.all([
    listGeminiDocs(token, modifiedSince),
    prisma.meetingRecord.findMany({
      where: { workspaceId },
      select: { id: true, driveFileId: true, docModifiedAt: true },
    }),
    prisma.person.findMany({
      where: { workspaceId, archivedAt: null },
      select: {
        id: true, name: true, email: true, emails: true,
        projects: { select: { project: { select: { id: true, name: true } } } },
      },
    }),
    loadProjectIndex(workspaceId),
  ])
  const known = new Map(existing.map((r) => [r.driveFileId, r]))

  const result: SyncResult = {
    scanned: files.length, created: 0, attached: 0, updated: 0, unchanged: 0, failed: 0, partial: false, items: [],
  }

  for (const file of files) {
    const modifiedAt = new Date(file.modifiedTime)
    const previous = known.get(file.id)
    if (previous && previous.docModifiedAt >= modifiedAt) {
      result.unchanged++
      continue
    }
    if (Date.now() > deadline) {
      result.partial = true
      break
    }

    try {
      const title = parseTitle(file.name)
      const parsed = parseGeminiNotes(await exportMarkdown(token, file.id))
      const who = resolveParticipants(parsed, people, workspace.user)
      const record = {
        docTitle: file.name,
        docUrl: file.webViewLink ?? `https://docs.google.com/document/d/${file.id}/edit`,
        docModifiedAt: modifiedAt,
        calendarEventId: parsed.calendarEventId,
        meetingAt: title.meetingAt,
        summary: parsed.summary,
        nextSteps: JSON.parse(JSON.stringify(parsed.nextSteps)),
        details: parsed.details,
        transcript: parsed.transcript,
        durationLabel: parsed.durationLabel,
        participants: JSON.parse(JSON.stringify(who.participants)),
      }

      // A newer version of a document already imported: refresh the record only.
      if (previous) {
        if (!dryRun) await prisma.meetingRecord.update({ where: { id: previous.id }, data: record })
        result.updated++
        result.items.push({ file: file.name, action: "update" })
        continue
      }

      const byEvent = parsed.calendarEventId
        ? await prisma.note.findFirst({
            where: { workspaceId, calendarEventId: parsed.calendarEventId, archivedAt: null },
            select: { id: true, title: true, people: { select: { personId: true } } },
          })
        : null
      const timeMatch = byEvent ? null : await findHandwrittenNote(workspaceId, title, who.personIds)
      const byTime = timeMatch?.note ?? null
      const target = byEvent ?? byTime

      if (target) {
        if (!dryRun) {
          await prisma.$transaction(async (tx) => {
            if (byTime) {
              // Matched by time, not by event: ask the user to confirm only when
              // in doubt (NOT-06), and remember the event so the calendar bar
              // stops offering it.
              await tx.note.update({
                where: { id: target.id },
                data: {
                  needsReview: needsMeetReview({ match: "time", timeMatchCertain: timeMatch!.certain }),
                  ...(parsed.calendarEventId && { calendarEventId: parsed.calendarEventId }),
                },
              })
            }
            await tx.meetingRecord.create({
              data: { ...record, workspaceId, noteId: target.id, driveFileId: file.id },
            })
            // Add participants the user hadn't linked yet; never remove any.
            const linked = new Set(target.people.map((p) => p.personId))
            const missing = who.personIds.filter((id) => !linked.has(id))
            if (missing.length > 0) {
              await tx.notePerson.createMany({
                data: missing.map((personId) => ({ noteId: target.id, personId })),
                skipDuplicates: true,
              })
            }
          })
        }
        result.attached++
        result.items.push({
          file: file.name,
          action: "attach",
          title: `${target.title}${byTime ? `  [by time${timeMatch!.certain ? "" : ", to review"}]` : ""}`,
          noteId: target.id,
          people: who.personNames,
        })
        continue
      }

      const inherited = await seriesInheritance(workspaceId, parsed.calendarEventId, who.personIds, title.eventTitle)
      // UNI-04: series (NOT-05) → attendee domain → people; else "To Review".
      const route = routeProject(
        {
          seriesProjectIds: inherited?.projectIds ?? [],
          emails: who.participants.flatMap((p) => (p.email ? [p.email] : [])),
          personIds: who.personIds,
        },
        index,
      )
      const projectIds = route.needsReview ? [] : route.projectIds
      const personIds = inherited?.personIds ?? who.personIds
      const noteTitle =
        title.eventTitle ??
        inherited?.title ??
        (dryRun
          ? null
          : await suggestMeetingTitle({
              workspaceId,
              summary: parsed.summary,
              details: parsed.details,
              speakers: who.participants.flatMap((p) => (p.name ? [p.name] : [])),
              ownerName: workspace.user.name,
            })) ??
        fallbackTitle(title)

      let noteId: string | undefined
      if (!dryRun) {
        // The note and its MeetingRecord are created together; the notes
        // service journals and promotes the people inside the same transaction.
        const note = await prisma.$transaction(async (tx) => {
          const { note: created } = await createNote(
            workspaceId,
            {
              title: noteTitle,
              date: title.date,
              time: title.time,
              locationType: "VIDEO_CALL",
              locationValue: "Google Meet",
              isDraft: false,
              // NOT-06: only a meeting with no history and no clear project waits in "To Review".
              needsReview: needsMeetReview({ match: "none", inherited: !!inherited, clearProject: projectIds.length > 0 }),
              createdVia: "IMPORT",
              calendarEventId: parsed.calendarEventId,
              personIds,
              projectIds,
            },
            { db: tx, journalMeta: { origin: "gemini" } },
          )
          await tx.meetingRecord.create({
            data: { ...record, workspaceId, noteId: created.id, driveFileId: file.id },
          })
          return created
        })
        noteId = note.id
      }
      result.created++
      result.items.push({
        file: file.name,
        action: "create",
        title: title.eventTitle ?? (dryRun ? "(AI title)" : noteTitle),
        noteId,
        people: who.personNames,
      })
    } catch (err) {
      // Another run imported the same document first.
      if (isUniqueViolation(err)) {
        result.unchanged++
        continue
      }
      console.error(`Gemini notes import failed for ${file.id}:`, err)
      result.failed++
      result.items.push({ file: file.name, action: "failed", error: err instanceof Error ? err.message : String(err) })
    }
  }

  return result
}
