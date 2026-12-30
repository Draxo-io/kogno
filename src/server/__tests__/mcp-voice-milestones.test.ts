import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  createMilestone: vi.fn(),
  listMilestones: vi.fn(),
  updateMilestone: vi.fn(),
  archiveMilestone: vi.fn(),
  bulkCreateMilestones: vi.fn(),
  createFollowUp: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  archiveTask: vi.fn(),
  resolvePersonByName: vi.fn(),
  resolveProjectByName: vi.fn(),
  routeForWorkspace: vi.fn(),
  saveCalendarNote: vi.fn(),
  getMeetings: vi.fn(),
  createCalendarEvent: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  archiveNote: vi.fn(),
  addNoteLinks: vi.fn(),
  createRoutine: vi.fn(),
  updateRoutine: vi.fn(),
  archiveRoutine: vi.fn(),
  updatePerson: vi.fn(),
  archivePerson: vi.fn(),
  updateProject: vi.fn(),
  archiveProject: vi.fn(),
  noteFindFirst: vi.fn(),
  noteFindMany: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => ({ userId: "u1" })) },
    note: { findFirst: m.noteFindFirst, findMany: m.noteFindMany },
    project: { findFirst: vi.fn(), findMany: vi.fn(async () => []) },
  },
}))
vi.mock("@/server/services/milestones", () => ({
  createMilestone: m.createMilestone, listMilestones: m.listMilestones, updateMilestone: m.updateMilestone,
  archiveMilestone: m.archiveMilestone, bulkCreateMilestones: m.bulkCreateMilestones,
}))
vi.mock("@/server/services/tasks", () => ({ createTask: m.createTask, createFollowUp: m.createFollowUp, archiveTask: m.archiveTask, updateTask: m.updateTask }))
vi.mock("@/server/services/people", () => ({ createPerson: vi.fn(), updatePerson: m.updatePerson, archivePerson: m.archivePerson, resolvePersonByName: m.resolvePersonByName }))
vi.mock("@/server/services/projects", () => ({
  resolveProjectByName: m.resolveProjectByName, createProject: vi.fn(), updateProject: m.updateProject, archiveProject: m.archiveProject,
  addProjectMember: vi.fn(), removeProjectMember: vi.fn(),
}))
vi.mock("@/server/services/project-router", () => ({ routeForWorkspace: m.routeForWorkspace, personIdsForEmails: vi.fn(async () => []), resolveProject: vi.fn() }))
vi.mock("@/server/services/notes", () => ({ createNote: m.createNote, updateNote: m.updateNote, archiveNote: m.archiveNote, addNoteLinks: m.addNoteLinks }))
vi.mock("@/server/services/routines", () => ({ createRoutine: m.createRoutine, updateRoutine: m.updateRoutine, archiveRoutine: m.archiveRoutine }))
vi.mock("@/server/services/calendar-notes", () => ({ saveCalendarNote: m.saveCalendarNote }))
vi.mock("@/server/services/calendar-suggestions", () => ({ getNotificationSettings: vi.fn(async () => ({ timeZone: "Europe/Lisbon" })) }))
vi.mock("@/lib/calendar", () => ({ getMeetingsNeedingMinutes: m.getMeetings, createCalendarEvent: m.createCalendarEvent }))

import { pickRecentMeeting, runMcpWriteTool } from "@/server/mcp-tools"

const msRow = (over: Record<string, unknown> = {}) => ({
  id: "ms1", title: "Started Metformin 10 mg", category: "HEALTH", kind: "START", date: new Date("2024-03-01T00:00:00Z"), datePrecision: "MONTH",
  dose: "10 mg", line: { id: "l1", title: "Metformin", kind: "MEDICATION" }, evidenceType: null, evidenceRef: null, evidenceLabel: null, ...over,
})

const meeting = (over: Record<string, unknown> = {}) => ({
  eventId: "ev1", seriesId: null, title: "Weekly Acme", start: "2026-10-07T09:00:00Z", end: "2026-10-07T09:55:00Z",
  date: "2026-10-07", time: "10:00", endTime: "10:55", locationType: null, locationValue: null, locationLink: null,
  status: "ended", hasGuests: true, matchedPeople: [{ id: "p1", name: "Bruno", threeLetterCode: "AUG" }], unmatchedAttendees: [],
  suggestedProjects: [{ id: "j1", name: "Acme" }], inheritedFromNoteId: null, driveFiles: [], existingNoteId: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.routeForWorkspace.mockResolvedValue({ projectIds: [], rule: "review", needsReview: true, candidates: [], reason: "none" })
})

describe("add_milestone / get_milestones / update / archive (TML-02)", () => {
  it("add_milestone forwards the phrase and fields, as MCP, and confirms in one sentence", async () => {
    m.createMilestone.mockResolvedValue({ milestone: msRow(), lineCreated: true, dateAssumed: false, confirmation: "Saved in Milestones › Health: Metformin started at 10 mg, March 2024." })
    const res = await runMcpWriteTool("ws1", "add_milestone", { text: "Started Metformin 10 mg in March 2024", note_id: "n1" })
    expect(m.createMilestone).toHaveBeenCalledWith("ws1", expect.objectContaining({
      text: "Started Metformin 10 mg in March 2024", createdVia: "MCP", evidence: { type: "NOTE", ref: "n1" },
    }), { origin: "mcp" })
    expect(res?.payload).toEqual({
      success: true,
      milestone: {
        id: "ms1", title: "Started Metformin 10 mg", category: "health", kind: "start", date: "2024-03-01", date_precision: "month",
        date_text: "March 2024", dose: "10 mg", line: { id: "l1", title: "Metformin", kind: "medication" }, evidence: null,
      },
      line_created: true,
      shown_in: "Milestones › Health",
      confirmation: "Saved in Milestones › Health: Metformin started at 10 mg, March 2024.",
    })
  })

  it("add_milestone says when the date was assumed; a service 400 is an error result", async () => {
    m.createMilestone.mockResolvedValueOnce({ milestone: msRow({ kind: "SINGLE", line: null, category: "FAMILY" }), lineCreated: false, dateAssumed: true, confirmation: "x" })
    const res = await runMcpWriteTool("ws1", "add_milestone", { title: "Sofia's first day at school" })
    expect(res?.payload).toMatchObject({ date_assumed: expect.stringContaining("today") })
    const { invalid } = await import("@/server/services/errors")
    m.createMilestone.mockRejectedValueOnce(invalid("Title is required"))
    expect(await runMcpWriteTool("ws1", "add_milestone", {})).toEqual({ payload: { success: false, error: "Title is required" }, isError: true })
  })

  it("get_milestones keeps health out unless asked, says how many were hidden, and speaks the line", async () => {
    m.listMilestones.mockResolvedValue({ milestones: [], lines: [], hiddenRestricted: 3 })
    const res = await runMcpWriteTool("ws1", "get_milestones", {})
    expect(m.listMilestones.mock.calls[0][1]).toMatchObject({ includeRestricted: false })
    expect(res?.payload).toMatchObject({ count: 0, hidden_restricted: 3 })

    m.listMilestones.mockResolvedValue({
      milestones: [{ id: "a", title: "Started", category: "HEALTH", kind: "START", date: "2024-03-01", datePrecision: "MONTH", dose: "10 mg", lineTitle: "Metformin", details: null, evidence: null }],
      lines: [{ id: "l1", title: "Metformin", category: "HEALTH", kind: "MEDICATION", open: true, start: "2024-03-01", end: null, summary: "Metformin: since March 2024; 10 mg from March 2024." }],
      hiddenRestricted: 0,
    })
    const voice = await runMcpWriteTool("ws1", "get_milestones", { line: "metformin", style: "voice" })
    expect(m.listMilestones.mock.calls[1][1]).toMatchObject({ line: "metformin" })
    expect(voice?.payload).toMatchObject({ spoken: "Metformin: since March 2024; 10 mg from March 2024.", lines: [{ open: true }] })
  })

  it("update and archive confirm; a foreign id is 'Milestone not found'", async () => {
    m.updateMilestone.mockResolvedValue({ milestone: msRow({ dose: "20 mg" }), confirmation: "Updated in Milestones › Health: Metformin started at 20 mg, March 2024." })
    const up = await runMcpWriteTool("ws1", "update_milestone", { milestone_id: "ms1", dose: "20 mg" })
    expect(m.updateMilestone).toHaveBeenCalledWith("ws1", "ms1", expect.objectContaining({ dose: "20 mg", title: undefined, line: undefined }))
    expect(up?.payload).toMatchObject({ success: true, milestone_id: "ms1", confirmation: expect.stringMatching(/^Updated in Milestones/) })
    const { notFound } = await import("@/server/services/errors")
    m.archiveMilestone.mockRejectedValue(notFound("Milestone not found"))
    expect(await runMcpWriteTool("ws1", "archive_milestone", { milestone_id: "x" })).toEqual({ payload: { success: false, error: "Milestone not found" }, isError: true })
  })

  it("import_milestones is a dry run unless dry_run: false", async () => {
    m.bulkCreateMilestones.mockResolvedValue({ dryRun: true, summary: {}, results: [], confirmation: "Dry run: …" })
    await runMcpWriteTool("ws1", "import_milestones", { proposals: [] })
    expect(m.bulkCreateMilestones.mock.calls[0][2]).toEqual({ apply: false })
    await runMcpWriteTool("ws1", "import_milestones", { proposals: [], dry_run: false })
    expect(m.bulkCreateMilestones.mock.calls[1][2]).toEqual({ apply: true })
  })
})

describe("create_follow_up (VOZ-01)", () => {
  it("creates a follow-up for a known person and says it in one sentence", async () => {
    m.resolvePersonByName.mockResolvedValue({ pick: { id: "p1", name: "Ana Lima" }, candidates: [] })
    m.createFollowUp.mockResolvedValue({ id: "f1", title: "Send the contract", dueDate: new Date("2026-10-09T00:00:00Z"), scheduledDate: new Date("2026-10-10T00:00:00Z") })
    const res = await runMcpWriteTool("ws1", "create_follow_up", { person_name: "Ana", title: "Send the contract", due_date: "2026-10-09" })
    expect(m.createFollowUp.mock.calls[0][1]).toMatchObject({ title: "Send the contract", assigneePersonId: "p1", dueDate: "2026-10-09", source: "human", createdVia: "MCP" })
    expect(res?.payload).toMatchObject({
      success: true, shown_in: "Tasks › Follow-ups",
      follow_up: { id: "f1", person: { id: "p1", name: "Ana Lima" }, dueDate: "2026-10-09", remindOn: "2026-10-10" },
      confirmation: "Saved in Follow-ups: Ana Lima will deliver “Send the contract” by Friday 9 October; I'll remind you on Saturday 10 October.",
    })
  })

  it("an unknown or ambiguous person creates nothing and returns the candidates", async () => {
    m.resolvePersonByName.mockResolvedValue({ pick: null, candidates: ["Ana Lima", "Ana Souza"] })
    const res = await runMcpWriteTool("ws1", "create_follow_up", { person_name: "Ana", title: "X" })
    expect(m.createFollowUp).not.toHaveBeenCalled()
    expect(m.createTask).not.toHaveBeenCalled()
    expect(res?.payload).toMatchObject({ success: false, unmatched_person: { name: "Ana", candidates: ["Ana Lima", "Ana Souza"] } })
  })
})

describe("add_meeting_note (VOZ-01)", () => {
  it("picks the meeting that ended most recently, else the one running", () => {
    const a = meeting({ eventId: "a", end: "2026-10-07T08:00:00Z" })
    const b = meeting({ eventId: "b", end: "2026-10-07T09:55:00Z" })
    const now = meeting({ eventId: "c", status: "in_progress", start: "2026-10-07T10:00:00Z" })
    expect(pickRecentMeeting([a, b, now] as never)?.eventId).toBe("b")
    expect(pickRecentMeeting([now] as never)?.eventId).toBe("c")
    expect(pickRecentMeeting([a, b] as never, "a")?.eventId).toBe("a")
    expect(pickRecentMeeting([])).toBeNull()
  })

  it("writes through the calendar note rules (same note as the bar) and confirms", async () => {
    m.getMeetings.mockResolvedValue({ meetings: [meeting()] })
    m.saveCalendarNote.mockResolvedValue({ id: "n1", alreadyExisted: false, title: "Weekly Acme" })
    const res = await runMcpWriteTool("ws1", "add_meeting_note", { text: "Bruno will review the budget" })
    expect(m.getMeetings).toHaveBeenCalledWith("u1", "ws1", 2, "Europe/Lisbon")
    expect(m.saveCalendarNote.mock.calls[0][1]).toMatchObject({ eventId: "ev1", text: "Bruno will review the budget", personIds: ["p1"], projectIds: ["j1"] })
    expect(m.saveCalendarNote.mock.calls[0][2]).toEqual({ createdVia: "MCP", origin: "mcp-quick" })
    expect(res?.payload).toMatchObject({
      success: true, note: { id: "n1", appended: false },
      confirmation: "Saved a note for “Weekly Acme” (10:00–10:55) in Notes, linked to the meeting.",
    })
  })

  it("appends to an existing note; says so when there is no meeting or no calendar", async () => {
    m.getMeetings.mockResolvedValueOnce({ meetings: [meeting({ existingNoteId: "n0" })] })
    m.saveCalendarNote.mockResolvedValue({ id: "n0", alreadyExisted: true, title: "Weekly Acme" })
    expect((await runMcpWriteTool("ws1", "add_meeting_note", { text: "x" }))?.payload).toMatchObject({ confirmation: "Added to the note of “Weekly Acme” (10:00–10:55) in Notes." })
    m.getMeetings.mockResolvedValueOnce({ meetings: [] })
    expect((await runMcpWriteTool("ws1", "add_meeting_note", { text: "x" }))?.payload).toMatchObject({ success: false, error: expect.stringContaining("No meeting ended") })
    m.getMeetings.mockResolvedValueOnce({ error: "scope_missing" })
    expect((await runMcpWriteTool("ws1", "add_meeting_note", { text: "x" }))?.payload).toMatchObject({ success: false, error: expect.stringContaining("Settings → Integrations") })
    expect(await runMcpWriteTool("ws1", "add_meeting_note", { text: " " })).toMatchObject({ isError: true })
  })
})

describe("create_calendar_event", () => {
  const created = (over: Record<string, unknown> = {}) => ({
    event: { id: "e1", summary: "✈️ Flight", start: "2026-12-19T13:05:00Z", end: "2026-12-19T15:20:00Z", link: "https://cal/e1", alreadyExisted: false, ...over },
  })

  it("creates a timed event in the user's time zone and confirms", async () => {
    m.createCalendarEvent.mockResolvedValue(created())
    const res = await runMcpWriteTool("ws1", "create_calendar_event", { summary: "✈️ Flight", start: "2026-12-19T13:05", end: "2026-12-19T15:20", reminder_minutes: [60] })
    expect(m.createCalendarEvent).toHaveBeenCalledWith("u1", expect.objectContaining({ summary: "✈️ Flight", start: "2026-12-19T13:05", end: "2026-12-19T15:20", timeZone: "Europe/Lisbon", reminders: [60] }))
    expect(res?.payload).toMatchObject({
      success: true, event: { id: "e1", url: "https://cal/e1", already_existed: false },
      confirmation: "Added to your Google Calendar: “✈️ Flight”, 2026-12-19 13:05–15:20 Europe/Lisbon.",
    })
  })

  it("reports an existing event, a missing permission and bad input", async () => {
    m.createCalendarEvent.mockResolvedValueOnce(created({ alreadyExisted: true }))
    expect((await runMcpWriteTool("ws1", "create_calendar_event", { summary: "✈️ Flight", date: "2026-12-19" }))?.payload)
      .toMatchObject({ confirmation: "“✈️ Flight” was already in your Google Calendar on 2026-12-19 (all day); nothing new was created." })
    m.createCalendarEvent.mockResolvedValueOnce({ error: "scope_missing" })
    expect((await runMcpWriteTool("ws1", "create_calendar_event", { summary: "x", date: "2026-12-19" }))?.payload)
      .toMatchObject({ success: false, error: expect.stringContaining("Let Claude create events") })
    m.createCalendarEvent.mockResolvedValueOnce({ invalid: "end must be after start" })
    expect(await runMcpWriteTool("ws1", "create_calendar_event", { summary: "x", start: "2026-12-19T10:00", end: "2026-12-19T09:00" })).toMatchObject({ isError: true })
    expect(await runMcpWriteTool("ws1", "create_calendar_event", { summary: " " })).toMatchObject({ isError: true })
  })
})

describe("every write tool confirms what was saved and where (VOZ-01)", () => {
  it.each([
    ["update_task", { task_id: "t1", status: "DONE" }, () => m.updateTask.mockResolvedValue({ task: { title: "Pay rent" } }), "Marked done in Tasks: “Pay rent”."],
    ["archive_task", { task_id: "t1" }, () => m.archiveTask.mockResolvedValue({ title: "Pay rent" }), "Archived from Tasks: “Pay rent”."],
    ["update_note", { note_id: "n1", title: "Minutes" }, () => m.updateNote.mockResolvedValue({ title: "Minutes" }), "Updated in Notes: “Minutes”."],
    ["archive_note", { note_id: "n1" }, () => m.archiveNote.mockResolvedValue({ title: "Old" }), "Archived from Notes: “Old”."],
    ["archive_routine", { routine_id: "r1" }, () => m.archiveRoutine.mockResolvedValue({ title: "Gym" }), "Archived from Routines: “Gym”."],
    ["update_person", { person_id: "p1", phone: "1" }, () => m.updatePerson.mockResolvedValue({ name: "Ana Lima" }), "Updated in People: Ana Lima."],
    ["archive_project", { project_id: "j1" }, () => m.archiveProject.mockResolvedValue({ name: "Umbra" }), "Archived the project Umbra from Projects."],
  ])("%s", async (tool, args, arrange, sentence) => {
    arrange()
    const res = await runMcpWriteTool("ws1", tool, args)
    expect((res?.payload as { confirmation?: string }).confirmation).toBe(sentence)
  })

  it("create_note says where it went", async () => {
    m.createNote.mockResolvedValue({ note: { id: "n1", title: "Call with Ana", isDraft: false } })
    const res = await runMcpWriteTool("ws1", "create_note", { title: "Call with Ana" })
    expect((res?.payload as { confirmation: string }).confirmation).toBe("Saved in Notes: “Call with Ana”.")
  })
})
