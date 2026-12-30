/**
 * The MCP server's write tools, implemented on the service layer (AUD-22).
 *
 * The MCP container keeps each tool's name, input schema (zod) and
 * description, and forwards the validated arguments to
 * POST /api/internal/mcp/<tool>. This module turns them into service calls
 * and returns exactly the JSON payload the tool used to return, so claude.ai
 * and the voice/CarPlay flow see no change. Read tools still query SQL
 * directly in mcp-server/src/server.ts.
 */

import { addComment } from "@/server/services/task-comments"
import { prisma } from "@/lib/prisma"
import { mcpPublicUrl } from "@/lib/app-url"
import { ForeignIdError } from "@/lib/workspace-guard"
import { dateOnlyString } from "./services/dates"
import { ServiceError } from "./services/errors"
import { addNoteLinks, archiveNote, createNote, updateNote } from "./services/notes"
import { archivePerson, createPerson, resolvePersonByName, updatePerson } from "./services/people"
import { addProjectMember, archiveProject, createProject, removeProjectMember, resolveProjectByName, updateProject } from "./services/projects"
import { addProjectResource, removeProjectResource, type ResourceInput } from "./services/project-resources"
import { archiveRoutine, createRoutine, updateRoutine } from "./services/routines"
import { archiveTask, createFollowUp, createTask, updateTask } from "./services/tasks"
import { createTrack, findTrack, getTrack, listTracks, updateTrack } from "./services/tracks"
import { copyPreviousWeek, listFocus, parseWeekdays, projectFocus, setQuota, weekPlan } from "./services/focus"

import { noteMarkdown } from "@/lib/note-body"
import { readAttachment } from "./services/attachments"
import { createProjectWithFolder, parseFolderChoice, suggestFolder } from "./services/project-create"
import { personIdsForEmails, resolveProject, routeForWorkspace } from "./services/project-router"
import { archiveMilestone, bulkCreateMilestones, createMilestone, listMilestones, updateMilestone, type EvidenceInput } from "./services/milestones"
import { saveCalendarNote } from "./services/calendar-notes"
import { getNotificationSettings } from "./services/calendar-suggestions"
import { createCalendarEvent, getMeetingsNeedingMinutes, type MeetingCandidate } from "@/lib/calendar"
import { appendAgendaPoints } from "@/lib/agenda-points"
import { meetingNotePayload } from "@/lib/meeting-note-payload"
import { CATEGORY_LABEL, formatMilestoneDate, type MilestoneCategory } from "@/lib/milestones"
import { listSpoken, plural, quoted, spokenDay } from "@/lib/spoken"

export type ToolResult = { payload: unknown; isError?: boolean }
type Args = Record<string, unknown>
type Handler = (workspaceId: string, args: Args) => Promise<ToolResult>

/** FOC-05: a goal's kind, as the MCP names it. */
const kindName = (m: string) => (m === "RESERVED" ? "reserved_time" : "hours_to_meet")

const ok = (payload: unknown): ToolResult => ({ payload })
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined)
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

function noteUrl(id: string): string {
  const base = mcpPublicUrl()
  return `${base.replace(/\/$/, "")}/notes/${id}`
}

// ─── Linking by name ───────────────────────────────────────

type Linked = { id: string; name: string }
type Unmatched = { name: string; candidates: string[] }
type LinkResult = { linked: Linked[]; unmatched: Unmatched[] }

async function resolveProjects(workspaceId: string, names: string[]): Promise<LinkResult & { ids: string[] }> {
  const out: LinkResult & { ids: string[] } = { linked: [], unmatched: [], ids: [] }
  for (const raw of names) {
    const name = raw.trim()
    if (!name) continue
    const r = await resolveProjectByName(workspaceId, name)
    if (r.pick) {
      out.ids.push(r.pick.id)
      out.linked.push({ id: r.pick.id, name: r.pick.label })
    } else {
      out.unmatched.push({ name, candidates: r.candidates })
    }
  }
  return out
}

async function resolvePeople(workspaceId: string, names: string[]): Promise<LinkResult & { ids: string[] }> {
  const out: LinkResult & { ids: string[] } = { linked: [], unmatched: [], ids: [] }
  for (const raw of names) {
    const name = raw.trim()
    if (!name) continue
    const r = await resolvePersonByName(workspaceId, name)
    if (r.pick) {
      out.ids.push(r.pick.id)
      out.linked.push(r.pick)
    } else {
      out.unmatched.push({ name, candidates: r.candidates })
    }
  }
  return out
}

/** UNI-02: adds the resources an MCP call passed; invalid ones are reported, never fatal. */
async function addResources(workspaceId: string, projectId: string, raw: unknown) {
  const added: { id: string; type: string; label: string | null; url: string | null; value: string | null }[] = []
  const failed: { input: unknown; error: string }[] = []
  if (!Array.isArray(raw)) return { added, failed }
  for (const r of raw.slice(0, 20)) {
    const input = (r ?? {}) as Record<string, unknown>
    try {
      const row = await addProjectResource(workspaceId, projectId, {
        type: str(input.type) ?? null, url: str(input.url) ?? null, value: str(input.value) ?? null, label: str(input.label) ?? null, createdVia: "MCP",
      } satisfies ResourceInput)
      added.push({ id: row.id, type: row.type.toLowerCase(), label: row.label, url: row.url, value: row.value })
    } catch (err) {
      if (err instanceof ServiceError && err.status === 400) failed.push({ input: r, error: err.message })
      else throw err
    }
  }
  return { added, failed }
}

/** Links the named projects and people to a note, keeping the links it has. */
async function linkNoteByName(workspaceId: string, noteId: string, projects: string[], people: string[]) {
  const p = await resolveProjects(workspaceId, projects)
  const q = await resolvePeople(workspaceId, people)
  await addNoteLinks(workspaceId, noteId, { projectIds: p.ids, personIds: q.ids })
  return {
    linked_projects: p.linked, unmatched_projects: p.unmatched,
    linked_people: q.linked, unmatched_people: q.unmatched,
  }
}

/**
 * "Replace the project link by name" for the update tools: a resolved name
 * becomes the only project; "" clears; an unresolved name changes nothing and
 * is reported.
 */
async function replacementProject(workspaceId: string, name: string | undefined) {
  if (name === undefined) return { projectIds: undefined, unmatched: [] as Unmatched[] }
  if (!name.trim()) return { projectIds: [] as string[], unmatched: [] as Unmatched[] }
  const r = await resolveProjects(workspaceId, [name])
  return r.ids.length ? { projectIds: r.ids, unmatched: [] } : { projectIds: undefined, unmatched: r.unmatched }
}

async function replacementPerson(workspaceId: string, name: string | undefined) {
  if (name === undefined) return { personIds: undefined, unmatched: [] as Unmatched[] }
  if (!name.trim()) return { personIds: [] as string[], unmatched: [] as Unmatched[] }
  const r = await resolvePeople(workspaceId, [name])
  return r.ids.length ? { personIds: r.ids, unmatched: [] } : { personIds: undefined, unmatched: r.unmatched }
}

const withUnmatched = (key: string, list: Unmatched[]) => (list.length ? { [key]: list } : {})

/**
 * UNI-04: no project named → route from the agent's folder, the addresses
 * and the people involved. Only a certain match is linked; several
 * candidates are reported for the agent to ask.
 */
async function routeWhenUnnamed(ws: string, a: Args, personIds: string[]) {
  const cwd = str(a.cwd)
  const emails = strList(a.emails)
  if (!cwd && emails.length === 0 && personIds.length === 0) return null
  const people = [...new Set([...personIds, ...(emails.length ? await personIdsForEmails(ws, emails) : [])])]
  const r = await routeForWorkspace(ws, { paths: cwd ? [cwd] : [], emails, personIds: people })
  if (r.projectIds.length === 1 && !r.needsReview) {
    const p = await prisma.project.findFirst({ where: { id: r.projectIds[0], workspaceId: ws }, select: { id: true, name: true, slug: true } })
    if (p) return { ids: [p.id], routed: { id: p.id, name: p.name, slug: p.slug, rule: r.rule, reason: r.reason } }
  }
  if (r.candidates.length === 0) return null
  const cands = await prisma.project.findMany({ where: { id: { in: r.candidates }, workspaceId: ws }, select: { name: true, slug: true } })
  return { ids: [] as string[], suggestions: cands.map((c) => ({ name: c.name, slug: c.slug })) }
}

const routedPayload = (r: Awaited<ReturnType<typeof routeWhenUnnamed>>) =>
  r?.routed ? { project_routed: r.routed } : r?.suggestions?.length ? { project_suggestions: r.suggestions } : {}

// ─── Agendas ───────────────────────────────────────────────

function agendaBody(items: string[], notes: string | undefined): string {
  const parts: string[] = []
  if (items.length > 0) parts.push(items.map((it, i) => `${i + 1}. ${it.trim()}`).join("\n"))
  if (notes && notes.trim()) parts.push(notes.trim())
  return parts.join("\n\n")
}

// ─── Spoken confirmations (VOZ-01) ─────────────────────────
// Every write tool returns `confirmation`: one short sentence of what was
// saved and where, ready to be read out in the car.

function followUpSentence(person: string, title: string, due: string | null, remind: string | null, project?: string | null): string {
  const by = due ? ` by ${spokenDay(due)}` : ""
  const remindText = remind ? `; I'll remind you on ${spokenDay(remind)}` : ""
  return `Saved in Follow-ups: ${person} will deliver ${quoted(title)}${by}${project ? `, in ${project}` : ""}${remindText}.`
}

function noteProjectName(links: { linked_projects: Linked[] }, routed: Awaited<ReturnType<typeof routeWhenUnnamed>>): string | null {
  return links.linked_projects[0]?.name ?? routed?.routed?.name ?? null
}

function evidenceArg(a: Args): EvidenceInput | undefined {
  const e = a.evidence && typeof a.evidence === "object" ? (a.evidence as Record<string, unknown>) : null
  if (e) return { type: str(e.type), ref: str(e.ref), label: str(e.label) }
  if (str(a.note_id)) return { type: "NOTE", ref: str(a.note_id) }
  return undefined
}

type MilestoneRow = Awaited<ReturnType<typeof createMilestone>>["milestone"]

function milestonePayload(m: MilestoneRow) {
  const date = m.date.toISOString().slice(0, 10)
  return {
    id: m.id,
    title: m.title,
    category: m.category.toLowerCase(),
    kind: m.kind.toLowerCase(),
    date,
    date_precision: m.datePrecision.toLowerCase(),
    date_text: formatMilestoneDate(date, m.datePrecision, "long"),
    dose: m.dose,
    line: m.line ? { id: m.line.id, title: m.line.title, kind: m.line.kind.toLowerCase() } : null,
    evidence: m.evidenceRef ? { type: m.evidenceType?.toLowerCase() ?? null, ref: m.evidenceRef, label: m.evidenceLabel } : null,
  }
}

const shownIn = (category: string) => `Milestones › ${CATEGORY_LABEL[category as MilestoneCategory] ?? category}`

const CALENDAR_ERROR: Record<string, string> = {
  no_account: "Kogno has no Google account to read the calendar from. Connect Google in Settings → Integrations.",
  scope_missing: "Kogno can't read your calendar yet. Turn on Calendar in Settings → Integrations.",
  no_token: "Kogno lost access to your Google account. Reconnect it in Settings → Integrations.",
  api_error: "Google Calendar didn't answer. Try again in a moment.",
}

const CALENDAR_WRITE_ERROR: Record<string, string> = {
  ...CALENDAR_ERROR,
  scope_missing: "Kogno can't create calendar events yet. In Settings → Integrations → Calendar, click “Let Claude create events”.",
}

/** The meeting a quick note goes to: the one that ended most recently (≤ 2 h), else the one running now. */
export function pickRecentMeeting(meetings: MeetingCandidate[], eventId?: string | null): MeetingCandidate | null {
  if (eventId) return meetings.find((m) => m.eventId === eventId) ?? null
  const ended = meetings.filter((m) => m.status === "ended").sort((a, b) => b.end.localeCompare(a.end))
  if (ended.length) return ended[0]
  return meetings.filter((m) => m.status === "in_progress").sort((a, b) => b.start.localeCompare(a.start))[0] ?? null
}

// ─── Tools ─────────────────────────────────────────────────

const tools: Record<string, Handler> = {
  async create_task(ws, a) {
    const project = str(a.project_name) ? await resolveProjects(ws, [str(a.project_name)!]) : null
    // assignee_name (optional): someone else delivers it → a follow-up
    // (spec 2.1b). An unresolved name creates the user's own task and is
    // reported, like an unresolved project.
    const assignee = str(a.assignee_name)?.trim() ? await resolvePeople(ws, [str(a.assignee_name)!]) : null
    const assigneeId = assignee?.ids[0]
    const routed = project ? null : await routeWhenUnnamed(ws, a, assigneeId ? [assigneeId] : [])
    const projectIds = project?.ids ?? (routed?.ids.length ? routed.ids : undefined)
    // Tasks the user asks Claude for are the user's own tasks: they keep
    // source "human" so they show in the default task list (voice/CarPlay).
    const task = assigneeId
      ? await createFollowUp(ws, {
          title: str(a.title) ?? "",
          description: str(a.description),
          dueDate: str(a.due_date),
          remindOn: str(a.scheduled_date),
          projectIds,
          assigneePersonId: assigneeId,
          source: "human",
          createdVia: "MCP",
        }, { origin: "mcp" })
      : await createTask(ws, {
          title: str(a.title) ?? "",
          description: str(a.description),
          priority: str(a.priority),
          dueDate: str(a.due_date),
          scheduledDate: str(a.scheduled_date),
          projectIds,
          source: "human",
          createdVia: "MCP",
        }, { origin: "mcp" })
    const linkedProject = project?.linked[0] ?? (routed?.routed ? { id: routed.routed.id, name: routed.routed.name } : null)
    const due = dateOnlyString(task.dueDate)
    const scheduled = dateOnlyString(task.scheduledDate)
    return ok({
      success: true,
      task: {
        id: task.id,
        title: task.title,
        priority: task.priority,
        dueDate: due,
        scheduledDate: scheduled,
        project: linkedProject,
        ...(assigneeId && { kind: "follow_up", assignee: assignee!.linked[0] }),
      },
      ...routedPayload(routed),
      ...withUnmatched("unmatched_projects", project?.unmatched ?? []),
      ...withUnmatched("unmatched_assignee", assignee?.unmatched ?? []),
      confirmation: assigneeId
        ? followUpSentence(assignee!.linked[0].name, task.title, due, scheduled, linkedProject?.name)
        : `Saved in Tasks: ${quoted(task.title)}${due ? `, due ${spokenDay(due)}` : scheduled ? `, for ${spokenDay(scheduled)}` : ""}${linkedProject ? `, in ${linkedProject.name}` : ""}.`,
    })
  },

  // TSK-20: a dated comment on a task, signed as Claude.
  async add_task_comment(ws, a) {
    const id = str(a.task_id) ?? ""
    const task = await addComment(ws, id, str(a.text), "claude")
    return ok({ success: true, task_id: id, confirmation: `Comment added to ${quoted(task.title)}.` })
  },

  async update_task(ws, a) {
    const id = str(a.task_id) ?? ""
    const project = await replacementProject(ws, str(a.project_name))
    const updated = await updateTask(ws, id, {
      title: str(a.title),
      description: str(a.description),
      createdVia: "MCP",
      priority: str(a.priority),
      status: str(a.status),
      dueDate: str(a.due_date),
      scheduledDate: str(a.scheduled_date),
      projectIds: project.projectIds,
    })
    const doneNow = str(a.status) === "DONE"
    return ok({
      success: true, task_id: id, ...withUnmatched("unmatched_projects", project.unmatched),
      confirmation: `${doneNow ? "Marked done" : "Updated"} in Tasks: ${quoted(updated?.task?.title ?? str(a.title))}.`,
    })
  },

  async archive_task(ws, a) {
    const id = str(a.task_id) ?? ""
    const task = await archiveTask(ws, id)
    return ok({ success: true, task_id: id, confirmation: `Archived from Tasks: ${quoted(task?.title)}.` })
  },

  async create_note(ws, a) {
    const source = str(a.source) ?? "human"
    const { note } = await createNote(ws, {
      title: str(a.title),
      bodyMd: str(a.body_text) ?? null,
      date: str(a.date),
      isDraft: typeof a.is_draft === "boolean" ? a.is_draft : false,
      source,
      createdVia: "MCP",
    }, { journalMeta: { origin: "mcp" } })
    const links = await linkNoteByName(ws, note.id, strList([a.project_name]), strList([a.person_name]))
    // UNI-04: no project named → the agent's folder, the addresses, the person.
    const routed = str(a.project_name)?.trim() ? null : await routeWhenUnnamed(ws, a, links.linked_people.map((p) => p.id))
    if (routed?.routed) await addNoteLinks(ws, note.id, { projectIds: routed.ids, personIds: [] })
    return ok({
      success: true,
      note: { id: note.id, title: note.title, isDraft: note.isDraft, date: str(a.date), source, url: noteUrl(note.id) },
      ...links,
      ...(routed?.routed && { linked_projects: [{ id: routed.routed.id, name: routed.routed.name }] }),
      ...routedPayload(routed),
      ...(source === "agent" && { visibility: "hidden from the user's note lists (agent memory note)" }),
      confirmation: source === "agent"
        ? `Saved a hidden memory note: ${quoted(note.title)}.`
        : `Saved in Notes: ${quoted(note.title)}${noteProjectName(links, routed) ? `, in ${noteProjectName(links, routed)}` : ""}.`,
    })
  },

  async update_note(ws, a) {
    const id = str(a.note_id) ?? ""
    const project = await replacementProject(ws, str(a.project_name))
    const person = await replacementPerson(ws, str(a.person_name))
    const note = await updateNote(ws, id, {
      title: str(a.title),
      bodyMd: str(a.body_text),
      date: str(a.date),
      isDraft: typeof a.is_draft === "boolean" ? a.is_draft : undefined,
      projectIds: project.projectIds,
      personIds: person.personIds,
    })
    return ok({
      success: true,
      note_id: id,
      ...withUnmatched("unmatched_projects", project.unmatched),
      ...withUnmatched("unmatched_people", person.unmatched),
      confirmation: `Updated in Notes: ${quoted(note?.title ?? str(a.title))}.`,
    })
  },

  async archive_note(ws, a) {
    const id = str(a.note_id) ?? ""
    const note = await archiveNote(ws, id)
    return ok({ success: true, note_id: id, confirmation: `Archived from Notes: ${quoted(note?.title)}.` })
  },

  async create_meeting_agenda(ws, a) {
    const title = str(a.title) ?? ""
    const body = agendaBody(strList(a.items), str(a.notes))

    // Retrying the same request (common over voice) updates the agenda
    // created a moment ago instead of leaving a duplicate.
    const recent = await prisma.note.findFirst({
      where: {
        workspaceId: ws,
        archivedAt: null,
        isDraft: true,
        title: { equals: title.trim(), mode: "insensitive" },
        createdAt: { gt: new Date(Date.now() - 30 * 60_000) },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    })

    let id: string
    if (recent) {
      id = recent.id
      // Only what was said this time overrides what is stored.
      await updateNote(ws, id, {
        bodyMd: body || null,
        ...(str(a.date) && { date: str(a.date) }),
        ...(str(a.time) && { time: str(a.time) }),
        ...(str(a.location_type) && { locationType: str(a.location_type) }),
        ...(str(a.location) && { locationValue: str(a.location) }),
      })
    } else {
      const { note } = await createNote(ws, {
        title,
        bodyMd: body || null,
        date: str(a.date),
        time: str(a.time) ?? null,
        locationType: str(a.location_type) ?? null,
        locationValue: str(a.location) ?? null,
        isDraft: true,
        source: "human",
        createdVia: "MCP",
      }, { journalMeta: { origin: "mcp", kind: "agenda" } })
      id = note.id
    }

    const links = await linkNoteByName(ws, id, strList(a.projects), strList(a.people))
    const stored = await prisma.note.findFirst({ where: { id, workspaceId: ws }, select: { date: true, time: true } })
    return ok({
      success: true,
      updated_existing: !!recent,
      agenda: { id, title, date: dateOnlyString(stored?.date), time: stored?.time || null, items: strList(a.items).length, url: noteUrl(id) },
      shown_in: "Notes › Agendas",
      ...links,
      confirmation: `${recent ? "Updated" : "Saved"} in Notes › Agendas: ${quoted(title)}${stored?.date ? `, for ${spokenDay(dateOnlyString(stored.date))}` : ""}${strList(a.items).length ? `, with ${plural(strList(a.items).length, "point")}` : ""}.`,
    })
  },

  async add_agenda_items(ws, a) {
    const items = strList(a.items)
    const agendaId = str(a.agenda_id)
    const titleQuery = str(a.title_query)
    const rows = agendaId
      ? await prisma.note.findMany({ where: { id: agendaId, workspaceId: ws, archivedAt: null }, select: { id: true, title: true, body: true, bodyMd: true } })
      : titleQuery
        ? await prisma.note.findMany({
            where: { workspaceId: ws, archivedAt: null, isDraft: true, title: { contains: titleQuery, mode: "insensitive" } },
            orderBy: { updatedAt: "desc" },
            take: 5,
            select: { id: true, title: true, body: true, bodyMd: true },
          })
        : []
    if (rows.length === 0) {
      return ok({ success: false, error: "No open agenda found. Use get_agendas to list them, or create_meeting_agenda to start one." })
    }
    if (rows.length > 1) {
      return ok({ success: false, error: "Several agendas match; ask the user which one and pass agenda_id.", candidates: rows.map((r) => ({ id: r.id, title: r.title })) })
    }
    const agenda = rows[0]
    // Continues the numbering of a numbered list if the body has one (NOT-22 shares it).
    const body = appendAgendaPoints(noteMarkdown(agenda), items)
    await updateNote(ws, agenda.id, { bodyMd: body })

    const links = await linkNoteByName(ws, agenda.id, strList(a.projects), strList(a.people))
    return ok({
      success: true,
      agenda: { id: agenda.id, title: agenda.title, url: noteUrl(agenda.id) },
      items_added: items.length,
      ...links,
      confirmation: `Added ${plural(items.length, "point")} to the agenda ${quoted(agenda.title)} in Notes › Agendas.`,
    })
  },

  async create_routine(ws, a) {
    const project = str(a.project_name) ? await resolveProjects(ws, [str(a.project_name)!]) : null
    const routine = await createRoutine(ws, {
      title: str(a.title) ?? "",
      description: str(a.description),
      priority: str(a.priority),
      repeatType: str(a.repeat_type) ?? "",
      repeatInterval: typeof a.repeat_interval === "number" ? a.repeat_interval : undefined,
      repeatDays: Array.isArray(a.repeat_days) ? (a.repeat_days as number[]) : undefined,
      repeatMonthBy: str(a.repeat_month_by),
      repeatFrom: str(a.repeat_from),
      important: typeof a.important === "boolean" ? a.important : undefined,
      startDate: str(a.start_date),
      endDate: str(a.end_date),
      projectIds: project?.ids,
      createdVia: "MCP",
    })
    return ok({
      success: true,
      routine: { id: routine.id, title: routine.title, repeatType: routine.repeatType, startDate: dateOnlyString(routine.startDate) },
      ...withUnmatched("unmatched_projects", project?.unmatched ?? []),
      confirmation: `Saved in Routines: ${quoted(routine.title)}, ${String(routine.repeatType).toLowerCase()}, from ${spokenDay(dateOnlyString(routine.startDate))}.`,
    })
  },

  async update_routine(ws, a) {
    const id = str(a.routine_id) ?? ""
    // The resolved project becomes the routine's only project; its pending tasks follow.
    const project = await replacementProject(ws, str(a.project_name))
    const routine = await updateRoutine(ws, id, {
      title: str(a.title),
      description: str(a.description),
      priority: str(a.priority),
      status: str(a.status),
      repeatType: str(a.repeat_type),
      repeatInterval: typeof a.repeat_interval === "number" ? a.repeat_interval : undefined,
      repeatDays: Array.isArray(a.repeat_days) ? (a.repeat_days as number[]) : undefined,
      repeatFrom: str(a.repeat_from),
      important: typeof a.important === "boolean" ? a.important : undefined,
      startDate: str(a.start_date),
      endDate: str(a.end_date),
      projectIds: project.projectIds?.length ? project.projectIds : undefined,
    })
    return ok({ success: true, routine_id: id, ...withUnmatched("unmatched_projects", project.unmatched), confirmation: `Updated in Routines: ${quoted(routine?.title ?? str(a.title))}.` })
  },

  async archive_routine(ws, a) {
    const id = str(a.routine_id) ?? ""
    const routine = await archiveRoutine(ws, id)
    return ok({ success: true, routine_id: id, confirmation: `Archived from Routines: ${quoted(routine?.title)}.` })
  },

  // ─── Tracks (TRK-02: steps in order, no dates) ─────────────────────────────────────

  async create_track(ws, a) {
    const project = str(a.project_name) ? await resolveProjects(ws, [str(a.project_name)!]) : null
    const steps = Array.isArray(a.steps)
      ? (a.steps as Args[]).map((x) => ({ title: x?.title, description: x?.description, estimateMinutes: x?.estimate_minutes }))
      : []
    const res = await createTrack(ws, {
      name: a.name, shortName: a.short_name, goal: a.goal, projectId: project?.ids[0] ?? null,
      steps, createdVia: "MCP",
    })
    return ok({
      success: true,
      ...trackPayload(res),
      ...withUnmatched("unmatched_projects", project?.unmatched ?? []),
      confirmation: `Track ${quoted(res.track.name)} created: ${plural(res.progress.total, "step")}, in order. The next one shows up when you focus on ${res.track.project?.name ?? "its project"}${res.forecastEnd ? `; at the goal's pace it ends around ${spokenDay(res.forecastEnd)}` : ""}.`,
    })
  },

  async get_track(ws, a) {
    if (!str(a.track_id) && !str(a.name)) {
      const tracks = await listTracks(ws, { status: a.status })
      return ok({ tracks: tracks.map((t) => trackPayload({ ...t, steps: [] }).track) })
    }
    const t = await findTrack(ws, { id: str(a.track_id), name: str(a.name) })
    const limit = typeof a.steps_limit === "number" ? a.steps_limit : 20
    const offset = typeof a.steps_offset === "number" ? a.steps_offset : 0
    return ok(trackPayload(await getTrack(ws, t.id, { stepsLimit: limit, stepsOffset: offset })))
  },

  async update_track(ws, a) {
    const t = await findTrack(ws, { id: str(a.track_id), name: str(a.name_query) })
    const add = Array.isArray(a.add_steps)
      ? (a.add_steps as Args[]).map((x) => ({ title: x?.title, description: x?.description, estimateMinutes: x?.estimate_minutes, afterOrder: x?.after_order }))
      : undefined
    const res = await updateTrack(ws, t.id, {
      name: a.name, shortName: a.short_name, goal: a.goal, status: a.status, addSteps: add, reorder: a.reorder,
    })
    return ok({
      success: true,
      ...trackPayload(res),
      changes: res.changes,
      confirmation: `Updated track ${quoted(res.track.name)}${res.changes.length ? `: ${res.changes.join("; ")}` : ""}.${res.forecastEnd ? ` At the goal's pace it ends around ${spokenDay(res.forecastEnd)}.` : ""}`,
    })
  },

  // ─── Focus (FOC-03) ──────────────────────────────────────

  async get_focus(ws, a) {
    const { focus, outOfFocus } = await listFocus(ws)
    const plan = await weekPlan(ws, { week: str(a.week) })
    return ok({
      goals: focus.map((f) => ({
        project: f.project.name, project_id: f.project.id, target_minutes: f.minutes, per: f.unit.toLowerCase(), kind: kindName(f.mode),
        worked_minutes_this_period: f.worked, period: f.period, review_every: f.reviewEvery?.toLowerCase() ?? null,
        minutes_a_week_at_this_pace: f.week.asked, planned_this_week: f.week.planned, plan_short_of_goal: f.week.short,
      })),
      week_plan: {
        week_start: plan.week,
        days: plan.days,
        rows: plan.rows.map((r) => ({
          project: r.project.name, has_goal: !!r.goal, kind: r.goal ? kindName(r.goal.mode) : null, planned_minutes: r.planned, minutes_a_week_at_goal_pace: r.asked,
          minutes_owed_this_period: r.bank?.balance ?? null,
          quotas: Object.fromEntries(plan.days.map((d) => [d, r.quotas[d] ? { minutes: r.quotas[d].minutes, worked: r.quotas[d].worked, done_for_the_day: r.quotas[d].done, ...(r.quotas[d].extra && { make_up_minutes: r.quotas[d].extra }) } : null])),
        })),
        previous_week_planned: plan.previousWeekPlanned,
      },
      out_of_focus: outOfFocus.map((p) => ({ project: p.name, open_tasks: p.openTasks, times_postponed: p.postponed, last_activity: p.lastActivity })),
      urls: { goals: `${mcpPublicUrl().replace(/\/$/, "")}/goals`, focus: `${mcpPublicUrl().replace(/\/$/, "")}/focus` },
    })
  },

  async set_focus(ws, a) {
    const project = await resolveProjects(ws, [str(a.project_name) ?? ""])
    const id = project.ids[0]
    if (!id) return { payload: { success: false, error: "Project not found", ...withUnmatched("unmatched_projects", project.unmatched) }, isError: true }
    const clear = a.target_minutes === 0 || a.target_minutes === null
    await updateProject(ws, id, clear
      ? { focusMinutes: null, focusUnit: null, reviewEvery: null }
      : {
          ...(a.target_minutes !== undefined && { focusMinutes: a.target_minutes }),
          ...(a.per !== undefined && { focusUnit: String(a.per).toUpperCase() }),
          ...(a.review_every !== undefined && { reviewEvery: a.review_every === null ? null : String(a.review_every).toUpperCase() }),
          ...(a.kind !== undefined && { focusMode: a.kind === "reserved_time" ? "RESERVED" : a.kind === "hours_to_meet" ? "HOURS" : null }),
        })
    const { focus } = await projectFocus(ws, id)
    return ok({
      success: true,
      goal: focus ? { project: focus.project.name, target_minutes: focus.minutes, per: focus.unit.toLowerCase(), kind: kindName(focus.mode), planned_this_week: focus.week.planned, plan_short_of_goal: focus.week.short } : null,
      confirmation: clear || !focus
        ? `Removed the goal of ${quoted(project.linked[0]?.name)}.`
        : `Goal of ${quoted(focus.project.name)}: ${focus.minutes} min per ${focus.unit.toLowerCase()}, ${focus.mode === "RESERVED" ? "reserved time" : "hours to meet"}.${focus.week.short ? ` This week's focus plan gives ${focus.week.planned} min of about ${focus.week.asked}.` : ""}`,
    })
  },

  // FOC-04: the week's focus plan, a daily quota per project (no start time).
  async plan_focus_week(ws, a) {
    const week = str(a.week)
    if (a.copy_previous_week === true) await copyPreviousWeek(ws, { week })
    const plan = await weekPlan(ws, { week })
    const unmatched: Unmatched[] = []
    const set: string[] = []
    for (const q of (Array.isArray(a.quotas) ? a.quotas : []) as Args[]) {
      const project = await resolveProjects(ws, [str(q?.project_name) ?? ""])
      const id = project.ids[0]
      if (!id) { unmatched.push(...project.unmatched); continue }
      const byDay = (q?.minutes_by_day ?? {}) as Record<string, unknown>
      for (const [key, value] of Object.entries(byDay)) {
        const [dow] = parseWeekdays([key])
        if (dow === undefined || typeof value !== "number") continue
        const day = plan.days[(dow + 6) % 7]
        await setQuota(ws, { projectId: id, day, minutes: value })
        set.push(`${project.linked[0]?.name ?? "?"} ${key} ${value} min`)
      }
    }
    return ok({
      success: true, week_start: plan.week, ...withUnmatched("unmatched_projects", unmatched),
      confirmation: `Focus plan for the week of ${plan.week}${a.copy_previous_week === true ? ", copied from last week" : ""}${set.length ? `: ${set.join(", ")}` : ""}.`,
    })
  },

  async create_person(ws, a) {
    const res = await createPerson(ws, {
      createdVia: "MCP",
      name: str(a.name),
      email: str(a.email),
      phone: str(a.phone),
      company: str(a.company),
      title: str(a.title),
      bio: str(a.bio),
      linkedin: str(a.linkedin),
      twitter: str(a.twitter),
      instagram: str(a.instagram),
      facebook: str(a.facebook),
    }, { onNameConflict: "reuseExact" })
    if (res.status === "name_conflict") throw new Error("unreachable: reuseExact never asks")
    const person = { id: res.person.id, name: res.person.name, threeLetterCode: res.person.threeLetterCode }
    if (res.status === "existing") return ok({ success: true, existed: true, matched_by: res.matchedBy, person, confirmation: `${person.name} was already in People; nothing new saved.` })
    return ok({
      success: true,
      existed: false,
      person,
      ...(res.similar.length > 0 && { similar_people: res.similar.map((c) => ({ id: c.id, name: c.name })) }),
      confirmation: `Saved in People: ${person.name}.`,
    })
  },

  async update_person(ws, a) {
    const id = str(a.person_id) ?? ""
    const person = await updatePerson(ws, id, {
      name: str(a.name),
      email: str(a.email),
      phone: str(a.phone),
      company: str(a.company),
      title: str(a.title),
      bio: str(a.bio),
      linkedin: str(a.linkedin),
      twitter: str(a.twitter),
      instagram: str(a.instagram),
      facebook: str(a.facebook),
    })
    return ok({ success: true, person_id: id, confirmation: `Updated in People: ${person?.name ?? str(a.name) ?? "the contact"}.` })
  },

  async archive_person(ws, a) {
    const id = str(a.person_id) ?? ""
    const person = await archivePerson(ws, id)
    return ok({ success: true, person_id: id, confirmation: `Archived from People: ${person?.name ?? "the contact"}.` })
  },

  async create_project(ws, a) {
    const status = str(a.status)
    if (status && status !== "ACTIVE") {
      return { payload: { success: false, error: `Project status ${status} is not supported; projects are ACTIVE or archived (archive_project).` }, isError: true }
    }
    const parent = str(a.parent_project_name) ? await resolveProjects(ws, [str(a.parent_project_name)!]) : null
    const input = {
      name: str(a.name) ?? "",
      description: str(a.description),
      parentId: parent?.ids[0] ?? null,
      emailDomains: Array.isArray(a.email_domains) ? strList(a.email_domains) : undefined,
      createdVia: "MCP" as const,
    }
    // UNI-09: "where do the files live?" — the MCP passes it (never as
    // "picked": only the app's Picker grants drive.file on an existing folder).
    const rawFolder = a.folder && typeof a.folder === "object" ? (a.folder as Record<string, unknown>) : null
    const choice = rawFolder ? parseFolderChoice({ mode: rawFolder.mode, url: rawFolder.url, parentUrl: rawFolder.parent_url }) : null
    const created = choice ? await createProjectWithFolder(ws, input, choice) : { project: await createProject(ws, input), folder: null }
    const project = created.project
    const suggestion = choice ? null : await suggestFolder(ws, project.name, project.parentId)
    const resources = await addResources(ws, project.id, a.resources)
    return ok({
      success: true,
      project: { id: project.id, name: project.name, slug: project.slug, status: project.status },
      ...(created.folder && { folder: created.folder }),
      ...(suggestion && {
        folder_suggestion: {
          ...suggestion,
          ask_user: suggestion.needsParent
            ? `Where should ${project.name}'s files live? Its group has no Drive folder yet: link an existing folder (update_project add_resources) or say there is none.`
            : `Create a Drive folder “${suggestion.folderName}” inside ${suggestion.inside} for it? (create_project folder: { mode: "new" } next time; for this one, add the folder with update_project.)`,
        },
      }),
      ...(resources.added.length > 0 && { resources_added: resources.added }),
      ...withUnmatched("unmatched_parent_projects", parent?.unmatched ?? []),
      ...(resources.failed.length > 0 && { failed_resources: resources.failed }),
      confirmation: `Created the project ${project.name} in Projects${parent?.linked[0] ? `, inside ${parent.linked[0].name}` : ""}${created.folder ? ", with its Drive folder" : ""}.`,
    })
  },

  async update_project(ws, a) {
    const id = str(a.project_id) ?? ""
    const status = str(a.status)
    if (status && status !== "ACTIVE") {
      return { payload: { success: false, error: `Project status ${status} is not supported; use archive_project to archive.` }, isError: true }
    }
    const project = await updateProject(ws, id, {
      name: str(a.name),
      description: str(a.description),
      status,
      emailDomains: Array.isArray(a.email_domains) ? strList(a.email_domains) : undefined,
    })

    // PRJ-01 / UNI-03: members by name, with an optional role.
    const addPeople = Array.isArray(a.add_people) ? (a.add_people as unknown[]).filter((x): x is { name: string; role?: string } => !!x && typeof (x as { name?: unknown }).name === "string") : []
    const peopleAdded: { id: string; name: string; role: string | null }[] = []
    const unmatchedPeople: Unmatched[] = []
    for (const entry of addPeople) {
      const r = await resolvePeople(ws, [entry.name])
      unmatchedPeople.push(...r.unmatched)
      const person = r.linked[0]
      if (!person) continue
      const row = await addProjectMember(ws, id, person.id, entry.role)
      peopleAdded.push({ id: person.id, name: person.name, role: row.role ? row.role.toLowerCase() : null })
    }
    const toRemove = await resolvePeople(ws, strList(a.remove_people))
    const peopleRemoved: Linked[] = []
    const notMembers: string[] = []
    for (const person of toRemove.linked) {
      try {
        await removeProjectMember(ws, id, person.id)
        peopleRemoved.push(person)
      } catch (err) {
        if (err instanceof ServiceError && err.status === 404) notMembers.push(person.name)
        else throw err
      }
    }

    // UNI-02: resources.
    const resources = await addResources(ws, id, a.add_resources)
    const removedResources: string[] = []
    const unknownResources: string[] = []
    for (const rid of strList(a.remove_resource_ids)) {
      try {
        await removeProjectResource(ws, id, rid)
        removedResources.push(rid)
      } catch (err) {
        if (err instanceof ServiceError && err.status === 404) unknownResources.push(rid)
        else throw err
      }
    }

    return ok({
      success: true,
      project_id: id,
      slug: project.slug,
      ...(peopleAdded.length > 0 && { people_added: peopleAdded }),
      ...(peopleRemoved.length > 0 && { people_removed: peopleRemoved }),
      ...(notMembers.length > 0 && { not_members: notMembers }),
      ...(resources.added.length > 0 && { resources_added: resources.added }),
      ...(removedResources.length > 0 && { resources_removed: removedResources }),
      ...(unknownResources.length > 0 && { unknown_resource_ids: unknownResources }),
      ...(resources.failed.length > 0 && { failed_resources: resources.failed }),
      ...withUnmatched("unmatched_people", [...unmatchedPeople, ...toRemove.unmatched]),
      confirmation: `Updated ${project?.name ? `the project ${project.name}` : "the project"} in Projects${peopleAdded.length ? `, adding ${listSpoken(peopleAdded.map((x) => x.name))}` : ""}.`,
    })
  },

  // NOT-18: reads a Drive attachment of a note on demand (needs the user's
  // Google token, which only the app holds). Not a write, but it lives here
  // for that reason; the content is never stored or indexed.
  async read_note_attachment(ws, a) {
    const r = await readAttachment(ws, str(a.note_id) ?? "", str(a.attachment_id) ?? "")
    return ok({ success: true, ...r })
  },

  // UNI-05: which project a folder, an address or a link belongs to. A read,
  // but it runs in the app so the routing rules have one implementation.
  async resolve_project(ws, a) {
    const r = await resolveProject(ws, { path: str(a.path), email: str(a.email), url: str(a.url) })
    return ok({ success: true, ...r })
  },

  async archive_project(ws, a) {
    const id = str(a.project_id) ?? ""
    const project = await archiveProject(ws, id)
    return ok({ success: true, project_id: id, confirmation: `Archived ${project?.name ? `the project ${project.name}` : "the project"} from Projects.` })
  },

  // ─── Milestones (TML-02) ───────────────────────────────
  async add_milestone(ws, a) {
    const res = await createMilestone(ws, {
      text: str(a.text),
      title: str(a.title),
      category: str(a.category),
      kind: str(a.kind),
      date: str(a.date),
      line: str(a.line),
      medication: str(a.medication),
      dose: str(a.dose),
      details: str(a.details),
      evidence: evidenceArg(a),
      createdVia: "MCP",
    }, { origin: "mcp" })
    return ok({
      success: true,
      milestone: milestonePayload(res.milestone),
      ...(res.lineCreated && { line_created: true }),
      ...(res.dateAssumed && { date_assumed: "No date was given: saved as today. Tell the user and offer to change it." }),
      shown_in: shownIn(res.milestone.category),
      confirmation: res.confirmation,
    })
  },

  // A read, but it runs in the app: one implementation of the lines and of
  // the sensitivity rule (UNI-06: health only when asked).
  async get_milestones(ws, a) {
    const res = await listMilestones(ws, {
      category: str(a.category), line: str(a.line), query: str(a.query), from: str(a.from), to: str(a.to),
      includeRestricted: a.include_restricted === true,
      limit: typeof a.limit === "number" ? a.limit : 200,
    })
    const milestones = res.milestones.map((m) => ({
      id: m.id, title: m.title, category: m.category.toLowerCase(), kind: m.kind.toLowerCase(),
      date: m.date, date_precision: m.datePrecision.toLowerCase(), date_text: formatMilestoneDate(m.date, m.datePrecision, "long"),
      dose: m.dose, line: m.lineTitle, details: m.details,
      evidence: m.evidence ? { type: m.evidence.type.toLowerCase(), ref: m.evidence.ref, label: m.evidence.label } : null,
    }))
    const lines = res.lines.map((l) => ({ id: l.id, title: l.title, category: l.category.toLowerCase(), kind: l.kind.toLowerCase(), open: l.open, start: l.start, end: l.end, summary: l.summary }))
    const hidden = res.hiddenRestricted > 0
      ? { hidden_restricted: res.hiddenRestricted, hidden_note: `${plural(res.hiddenRestricted, "health or restricted milestone")} left out. Pass category "health", a line name or include_restricted: true only when the user asks for them.` }
      : {}
    const spoken = a.style === "voice"
      ? (str(a.line) && lines.length
          ? lines.map((l) => l.summary).join(" ")
          : milestones.length === 0
            ? "There are no milestones for that."
            : `There ${milestones.length === 1 ? "is one milestone" : `are ${milestones.length} milestones`}. The latest: ${listSpoken(milestones.slice(-3).reverse().map((m) => `${m.title}, ${m.date_text}`))}.`)
      : undefined
    return ok({ count: milestones.length, milestones, lines, ...hidden, ...(spoken && { spoken }) })
  },

  async update_milestone(ws, a) {
    const id = str(a.milestone_id) ?? ""
    const res = await updateMilestone(ws, id, {
      title: str(a.title),
      details: a.details === undefined ? undefined : (str(a.details) ?? null),
      category: str(a.category),
      kind: str(a.kind),
      date: str(a.date),
      dose: a.dose === undefined ? undefined : (str(a.dose) ?? null),
      line: a.line === undefined ? undefined : (typeof a.line === "string" ? a.line : undefined),
      evidence: evidenceArg(a),
    })
    return ok({ success: true, milestone_id: id, milestone: milestonePayload(res.milestone), shown_in: shownIn(res.milestone.category), confirmation: res.confirmation })
  },

  async archive_milestone(ws, a) {
    const id = str(a.milestone_id) ?? ""
    const res = await archiveMilestone(ws, id)
    return ok({ success: true, milestone_id: id, confirmation: res.confirmation })
  },

  // TML-03 plumbing: approved proposals in, dry run unless dry_run: false.
  async import_milestones(ws, a) {
    const res = await bulkCreateMilestones(ws, a.proposals, { apply: a.dry_run === false })
    return ok({ success: true, dry_run: res.dryRun, summary: res.summary, results: res.results, confirmation: res.confirmation })
  },

  // ─── Voice (VOZ-01) ────────────────────────────────────
  // "Ana said she'd send the contract by Friday" → a follow-up. Unlike
  // create_task, an unknown person is not turned into the user's own task:
  // the agent asks.
  async create_follow_up(ws, a) {
    const name = str(a.person_name)?.trim()
    const title = str(a.title)?.trim()
    if (!name || !title) return { payload: { success: false, error: "person_name and title are required" }, isError: true }
    const person = await resolvePeople(ws, [name])
    const personId = person.ids[0]
    if (!personId) {
      return ok({
        success: false,
        error: `No single contact matches “${name}”. Ask the user which one, or create the person first.`,
        unmatched_person: person.unmatched[0] ?? { name, candidates: [] },
      })
    }
    const project = str(a.project_name) ? await resolveProjects(ws, [str(a.project_name)!]) : null
    const routed = project ? null : await routeWhenUnnamed(ws, a, [personId])
    const projectIds = project?.ids ?? (routed?.ids.length ? routed.ids : undefined)
    const task = await createFollowUp(ws, {
      title,
      description: str(a.description),
      dueDate: str(a.due_date),
      remindOn: str(a.remind_on),
      projectIds,
      assigneePersonId: personId,
      source: "human",
      createdVia: "MCP",
    }, { origin: "mcp", kind: "follow_up" })
    const linkedProject = project?.linked[0] ?? (routed?.routed ? { id: routed.routed.id, name: routed.routed.name } : null)
    const due = dateOnlyString(task.dueDate)
    const remind = dateOnlyString(task.scheduledDate)
    return ok({
      success: true,
      follow_up: { id: task.id, title: task.title, person: person.linked[0], dueDate: due, remindOn: remind, project: linkedProject },
      shown_in: "Tasks › Follow-ups",
      ...routedPayload(routed),
      ...withUnmatched("unmatched_projects", project?.unmatched ?? []),
      confirmation: followUpSentence(person.linked[0].name, task.title, due, remind, linkedProject?.name),
    })
  },

  // A quick note on the meeting that just ended (≤ 2 h, else the one running
  // now): the same note the calendar bar and the push screen write.
  async add_meeting_note(ws, a) {
    const text = str(a.text)?.trim()
    if (!text) return { payload: { success: false, error: "text is required" }, isError: true }
    const workspace = await prisma.workspace.findUnique({ where: { id: ws }, select: { userId: true } })
    if (!workspace) return { payload: { success: false, error: "Workspace not found" }, isError: true }
    const settings = await getNotificationSettings(ws)
    const found = await getMeetingsNeedingMinutes(workspace.userId, ws, 2, settings.timeZone)
    if ("error" in found) return ok({ success: false, error: CALENDAR_ERROR[found.error] ?? "Couldn't read the calendar." })
    const meeting = pickRecentMeeting(found.meetings, str(a.event_id))
    if (!meeting) {
      return ok({ success: false, error: "No meeting ended in the last 2 hours. Use create_note instead, or pass event_id." })
    }
    const res = await saveCalendarNote(ws, meetingNotePayload(meeting, text), { createdVia: "MCP", origin: "mcp-quick" })
    const span = `${meeting.time}–${meeting.endTime}`
    return ok({
      success: true,
      note: { id: res.id, title: res.title, url: noteUrl(res.id), appended: res.alreadyExisted },
      meeting: { event_id: meeting.eventId, title: meeting.title, date: meeting.date, time: meeting.time, end_time: meeting.endTime, status: meeting.status },
      shown_in: "Notes",
      confirmation: res.alreadyExisted
        ? `Added to the note of ${quoted(meeting.title)} (${span}) in Notes.`
        : `Saved a note for ${quoted(meeting.title)} (${span}) in Notes, linked to the meeting.`,
    })
  },

  // An event on the user's primary Google Calendar, never with guests (no
  // invitation is sent). Same title and start already there → reused.
  async create_calendar_event(ws, a) {
    const summary = str(a.summary)?.trim()
    if (!summary) return { payload: { success: false, error: "summary is required" }, isError: true }
    const workspace = await prisma.workspace.findUnique({ where: { id: ws }, select: { userId: true } })
    if (!workspace) return { payload: { success: false, error: "Workspace not found" }, isError: true }
    const timeZone = str(a.time_zone)?.trim() || (await getNotificationSettings(ws)).timeZone
    const reminders = Array.isArray(a.reminder_minutes)
      ? a.reminder_minutes.filter((n): n is number => typeof n === "number")
      : undefined
    const res = await createCalendarEvent(workspace.userId, {
      summary,
      start: str(a.start),
      end: str(a.end),
      date: str(a.date),
      endDate: str(a.end_date),
      timeZone,
      location: str(a.location),
      description: str(a.description),
      reminders,
    })
    if ("invalid" in res) return { payload: { success: false, error: res.invalid }, isError: true }
    if ("error" in res) return ok({ success: false, error: CALENDAR_WRITE_ERROR[res.error] ?? "Couldn't create the event." })
    const ev = res.event
    const when = str(a.date)
      ? `${str(a.date)}${str(a.end_date) && str(a.end_date) !== str(a.date) ? `–${str(a.end_date)}` : ""} (all day)`
      : `${str(a.start)!.replace("T", " ")}–${str(a.end)!.slice(11, 16)} ${timeZone}`
    return ok({
      success: true,
      event: { id: ev.id, summary: ev.summary, start: ev.start, end: ev.end, time_zone: timeZone, url: ev.link, already_existed: ev.alreadyExisted },
      shown_in: "Google Calendar",
      confirmation: ev.alreadyExisted
        ? `${quoted(ev.summary)} was already in your Google Calendar on ${when}; nothing new was created.`
        : `Added to your Google Calendar: ${quoted(ev.summary)}, ${when}.`,
    })
  },
}

/** The MCP shape of a track (snake_case, like the other tools). */
function trackPayload(t: Awaited<ReturnType<typeof getTrack>>) {
  return {
    track: {
      id: t.track.id, name: t.track.name, short_name: t.track.shortName, goal: t.track.goal, status: t.track.status,
      project: t.track.project?.name ?? null,
      progress: t.progress,
      next_step: t.nextStep ? { order: t.nextStep.order, task_id: t.nextStep.taskId, title: t.nextStep.title } : null,
      minutes_left: t.minutesLeft,
      pace: t.pace ? { goal_project: t.pace.goalProject.name, minutes_per_week: t.pace.perWeek, shared_by_tracks: t.pace.sharedBy } : null,
      forecast_end: t.forecastEnd,
      url: `${mcpPublicUrl().replace(/\/$/, "")}/tracks/${t.track.id}`,
    },
    steps: t.steps.map((x) => ({
      order: x.order, task_id: x.taskId, title: x.title, status: x.status,
      ...(x.estimateMinutes && { estimate_minutes: x.estimateMinutes }),
    })),
  }
}

export const MCP_WRITE_TOOLS = Object.keys(tools)

const ENTITY: Record<string, string> = {
  milestone: "Milestone", follow: "Person", calendar: "Event",
  task: "Task", note: "Note", agenda: "Note", meeting: "Note", routine: "Routine", person: "Person", project: "Project", read: "Attachment",
}

/**
 * Runs one write tool. Unknown tool → null. A missing or foreign id becomes
 * the `{ success: false, error: "<Entity> not found" }` error result the MCP
 * tools have always returned; other service errors are reported the same way.
 */
export async function runMcpWriteTool(workspaceId: string, tool: string, args: Args): Promise<ToolResult | null> {
  const handler = Object.prototype.hasOwnProperty.call(tools, tool) ? tools[tool] : undefined
  if (!handler) return null
  try {
    return await handler(workspaceId, args)
  } catch (err) {
    if ((err instanceof ServiceError && err.status === 404) || err instanceof ForeignIdError) {
      const entity = tool === "read_note_attachment" ? "Attachment" : tool.endsWith("_track") ? "Track" : ENTITY[tool.replace(/^(create|update|archive|add)_/, "").replace(/_.*$/, "")] ?? "Item"
      return { payload: { success: false, error: `${entity} not found` }, isError: true }
    }
    if (err instanceof ServiceError) {
      return { payload: { success: false, error: err.message }, isError: true }
    }
    throw err
  }
}
