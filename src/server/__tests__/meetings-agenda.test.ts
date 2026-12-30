import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  fetchEvent: vi.fn(),
  toCandidates: vi.fn(),
  dismissalFindMany: vi.fn(),
  ruleFindMany: vi.fn(),
  noteFindMany: vi.fn(),
  noteFindFirst: vi.fn(),
  taskFindMany: vi.fn(),
  saveCalendarNote: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    calendarDismissal: { findMany: m.dismissalFindMany },
    calendarSeriesRule: { findMany: m.ruleFindMany },
    note: { findMany: m.noteFindMany, findFirst: m.noteFindFirst },
    task: { findMany: m.taskFindMany },
  },
}))
vi.mock("@/lib/calendar", async (orig) => ({
  ...(await orig<typeof import("@/lib/calendar")>()),
  fetchCalendarEvents: m.fetchEvents,
  fetchCalendarEvent: m.fetchEvent,
  toMeetingCandidates: m.toCandidates,
}))
vi.mock("@/server/services/calendar-notes", () => ({ saveCalendarNote: m.saveCalendarNote }))
vi.mock("@/server/services/calendar-suggestions", () => ({
  getNotificationSettings: vi.fn(async () => ({ timeZone: "Europe/Lisbon", barEnabled: true, barIncludeNoGuests: true })),
}))

import { addDays, getAgendaSuggestions, hiddenReason, listHomeMeetings, listUpcomingMeetings, meetingRange, prepareMeetingNote, sliceHomeMeetings } from "../services/meetings"
import { allDayInstant, isListedMeetingEvent } from "@/lib/calendar"

const NOW = new Date("2026-10-07T09:30:00Z") // Wed 7 Oct, 10:30 in Lisbon

const cand = (over: Record<string, unknown> = {}) => ({
  eventId: "ev1", seriesId: null, title: "Weekly Acme",
  start: "2026-10-07T09:00:00Z", end: "2026-10-07T09:45:00Z", date: "2026-10-07", time: "10:00", endTime: "10:45",
  locationType: "VIDEO_CALL", locationValue: "Google Meet", locationLink: "https://meet.google.com/abc", status: "upcoming", hasGuests: true,
  matchedPeople: [{ id: "p1", name: "Bruno Silva", threeLetterCode: "AUG" }], unmatchedAttendees: [],
  suggestedProjects: [{ id: "j1", name: "Acme" }], inheritedFromNoteId: null, routedProjectIds: ["j1"],
  driveFiles: [], existingNoteId: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.dismissalFindMany.mockResolvedValue([])
  m.ruleFindMany.mockResolvedValue([])
  m.noteFindMany.mockResolvedValue([])
})

describe("meetingRange", () => {
  it("covers today, tomorrow and the rest of the week up to Sunday", () => {
    expect(meetingRange(NOW, "Europe/Lisbon")).toEqual({ today: "2026-10-07", tomorrow: "2026-10-08", lastDay: "2026-10-11" })
  })
  it("on a Sunday it still shows tomorrow", () => {
    expect(meetingRange(new Date("2026-10-11T12:00:00Z"), "Europe/Lisbon")).toEqual({ today: "2026-10-11", tomorrow: "2026-10-12", lastDay: "2026-10-12" })
  })
  it("uses the user's day, not UTC's", () => {
    expect(meetingRange(new Date("2026-10-06T23:30:00Z"), "Europe/Lisbon").today).toBe("2026-10-07")
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
  })
})

describe("calendar: all-day events", () => {
  it("are listed only with guests; cancelled and declined never", () => {
    const allDay = { id: "a", start: { date: "2026-10-08" }, end: { date: "2026-10-09" } }
    expect(isListedMeetingEvent(allDay)).toBe(false)
    expect(isListedMeetingEvent({ ...allDay, attendees: [{ email: "me@x.pt", self: true }, { email: "ana@x.pt" }] })).toBe(true)
    expect(isListedMeetingEvent({ ...allDay, status: "cancelled", attendees: [{ email: "ana@x.pt" }] })).toBe(false)
    expect(isListedMeetingEvent({ ...allDay, attendees: [{ email: "me@x.pt", self: true, responseStatus: "declined" }, { email: "ana@x.pt" }] })).toBe(false)
    expect(isListedMeetingEvent({ id: "t", start: { dateTime: "2026-10-08T09:00:00Z" }, end: { dateTime: "2026-10-08T10:00:00Z" } })).toBe(true)
  })
  it("start at midnight of the user's time zone", () => {
    expect(allDayInstant("2026-10-08", "Europe/Lisbon")).toBe("2026-10-07T23:00:00.000Z")
    expect(allDayInstant("2026-12-08", "Europe/Lisbon")).toBe("2026-12-08T00:00:00.000Z")
  })
})

describe("listUpcomingMeetings (NOT-22)", () => {
  it("reads the week, groups by day and says the agenda state", async () => {
    m.fetchEvents.mockResolvedValue({ events: [{ id: "x" }] })
    m.toCandidates.mockResolvedValue([
      cand({ eventId: "past", start: "2026-10-07T07:30:00Z", end: "2026-10-07T08:00:00Z", time: "08:30", status: "ended", existingNoteId: "n-min", existingNoteIsDraft: false }),
      cand({ eventId: "s_20261007T090000Z", seriesId: "s", existingNoteId: "n-ag", existingNoteIsDraft: true }),
      cand({ eventId: "tom", date: "2026-10-08", start: "2026-10-08T08:00:00Z", end: "2026-10-08T09:00:00Z" }),
      cand({ eventId: "fri", date: "2026-10-09", start: "2026-10-09T09:00:00Z", end: "2026-10-09T09:45:00Z" }),
      cand({ eventId: "never_20261008T090000Z", seriesId: "never", date: "2026-10-08" }),
      cand({ eventId: "hidden", date: "2026-10-08" }),
    ])
    m.dismissalFindMany.mockResolvedValue([{ eventId: "hidden" }])
    m.ruleFindMany.mockResolvedValue([{ seriesId: "never", level: "NEVER" }, { seriesId: "s", level: null }])
    m.noteFindMany.mockImplementation(async (args: { where: { id?: unknown } }) =>
      args.where.id
        ? [{ id: "n-min", isDraft: false, bodyMd: "Notes", body: null }, { id: "n-ag", isDraft: true, bodyMd: "1. Terms v2\n2. CI limits\n3. Budget", body: null }]
        : [{ calendarEventId: "s_20260930T090000Z", date: new Date("2026-09-30T00:00:00Z") }, { calendarEventId: "s_20261007T090000Z", date: new Date("2026-10-07T00:00:00Z") }],
    )

    const res = await listUpcomingMeetings("ws1", "u1", NOW)

    const [min, max] = m.fetchEvents.mock.calls[0].slice(1, 3) as [Date, Date]
    expect(min.toISOString()).toBe("2026-10-06T23:00:00.000Z")
    expect(max.toISOString()).toBe("2026-10-11T23:00:00.000Z") // Sunday included
    expect(m.fetchEvents.mock.calls[0][3]).toMatchObject({ includeAllDayWithGuests: true })
    // Every query is scoped to the workspace.
    for (const fn of [m.dismissalFindMany, m.ruleFindMany, m.noteFindMany]) {
      for (const call of fn.mock.calls) expect(call[0].where.workspaceId).toBe("ws1")
    }

    expect(res.days.map((d) => d.key)).toEqual(["today", "tomorrow", "week"])
    const [today, tomorrow, week] = res.days
    expect(today.meetings.map((x) => x.eventId)).toEqual(["past", "s_20261007T090000Z"])
    expect(today.meetings[0].agenda).toEqual({ state: "notes", noteId: "n-min", points: 0 })
    expect(today.meetings[1]).toMatchObject({ agenda: { state: "agenda", noteId: "n-ag", points: 3 }, lastOccurrence: "2026-09-30", durationMin: 45, project: { id: "j1", name: "Acme" } })
    expect(tomorrow.meetings.map((x) => x.eventId)).toEqual(["tom"]) // "Never" series and "Not now" left out
    expect(tomorrow.meetings[0].agenda).toEqual({ state: "none", noteId: null, points: 0 })
    expect(week.meetings.map((x) => x.eventId)).toEqual(["fri"])
  })

  it("shows events with or without guests; hides only what the user hid", async () => {
    m.fetchEvents.mockResolvedValue({ events: [{ id: "x" }] })
    m.toCandidates.mockResolvedValue([
      cand({ eventId: "solo", hasGuests: false, matchedPeople: [] }),
      cand({ eventId: "dismissed" }),
      cand({ eventId: "never_20261007T110000Z", seriesId: "never", start: "2026-10-07T11:00:00Z" }),
      cand({ eventId: "both_20261007T120000Z", seriesId: "both", start: "2026-10-07T12:00:00Z" }),
      cand({ eventId: "bar_20261007T130000Z", seriesId: "bar", start: "2026-10-07T13:00:00Z" }),
    ])
    m.dismissalFindMany.mockResolvedValue([{ eventId: "dismissed" }, { eventId: "both_20261007T120000Z" }])
    m.ruleFindMany.mockResolvedValue([{ seriesId: "never", level: "NEVER" }, { seriesId: "both", level: "NEVER" }, { seriesId: "bar", level: "BAR_ONLY" }])

    const res = await listUpcomingMeetings("ws1", "u1", NOW)
    expect(res.days[0].meetings.map((x) => x.eventId)).toEqual(["solo", "bar_20261007T130000Z"])
    expect(res.days[0].meetings.every((x) => x.hidden === undefined)).toBe(true)
    expect(res.days[0].meetings[1].seriesLevel).toBe("BAR_ONLY")
    expect(res.hiddenCount).toBe(3)
    // Only live dismissals count (Undo sets undoneAt).
    expect(m.dismissalFindMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", undoneAt: null })

    const all = await listUpcomingMeetings("ws1", "u1", NOW, { includeHidden: true })
    const flags = Object.fromEntries(all.days[0].meetings.map((x) => [x.eventId, x.hidden ?? null]))
    expect(flags).toEqual({
      solo: null,
      dismissed: "occurrence",
      never_20261007T110000Z: "series",
      both_20261007T120000Z: "series", // the series wins: unhiding it brings the row back
      bar_20261007T130000Z: null,
    })
    expect(all.hiddenCount).toBe(3)
  })

  it("previews the agenda's first two points", async () => {
    m.fetchEvents.mockResolvedValue({ events: [{ id: "x" }] })
    m.toCandidates.mockResolvedValue([cand({ existingNoteId: "n-ag", existingNoteIsDraft: true })])
    m.noteFindMany.mockImplementation(async (args: { where: { id?: unknown } }) =>
      args.where.id ? [{ id: "n-ag", isDraft: true, bodyMd: "1. **Terms** v2 with @[Bruno Silva](person:p1)\n2. CI limits\n3. Budget", body: null }] : [],
    )
    const res = await listUpcomingMeetings("ws1", "u1", NOW)
    expect(res.days[0].meetings[0].agenda).toEqual({ state: "agenda", noteId: "n-ag", points: 3, preview: ["Terms v2 with @Bruno Silva", "CI limits"] })
  })

  it("hiddenReason: the series rule NEVER, then the occurrence; guests never matter", () => {
    expect(hiddenReason(false, null)).toBeNull()
    expect(hiddenReason(false, "ALL")).toBeNull()
    expect(hiddenReason(false, "BAR_ONLY")).toBeNull()
    expect(hiddenReason(true, null)).toBe("occurrence")
    expect(hiddenReason(false, "NEVER")).toBe("series")
    expect(hiddenReason(true, "NEVER")).toBe("series")
  })

  it("passes the calendar error through", async () => {
    m.fetchEvents.mockResolvedValue({ error: "scope_missing" })
    expect(await listUpcomingMeetings("ws1", "u1", NOW)).toMatchObject({ days: [], error: "scope_missing" })
  })
})

describe("Today's meetings (HOME-01)", () => {
  const um = (id: string, over: Record<string, unknown> = {}) => ({
    ...cand({ eventId: id }), durationMin: 30, agenda: { state: "none", noteId: null, points: 0 }, lastOccurrence: null, project: null, seriesLevel: null, ...over,
  }) as unknown as Parameters<typeof sliceHomeMeetings>[0][number]

  it("the last 3 that ended and at most 5 next ones, never the hidden", () => {
    const ended = ["e1", "e2", "e3", "e4"].map((id, i) => um(id, { status: "ended", date: "2026-10-06", start: `2026-10-06T0${i + 1}:00:00Z` }))
    const next = ["n1", "n2", "n3", "n4", "n5", "n6"].map((id, i) => um(id, { status: i === 0 ? "in_progress" : "upcoming", date: "2026-10-07", start: `2026-10-07T1${i}:00:00Z` }))
    const hidden = [um("h1", { status: "ended", date: "2026-10-06", start: "2026-10-06T09:00:00Z", hidden: "occurrence" }), um("h2", { date: "2026-10-07", start: "2026-10-07T09:30:00Z", hidden: "series" })]
    const res = sliceHomeMeetings([...next, ...hidden, ...ended])
    expect(res.recent.map((m) => m.eventId)).toEqual(["e2", "e3", "e4"])
    expect(res.upcoming.map((m) => m.eventId)).toEqual(["n1", "n2", "n3", "n4", "n5"])
  })

  it("reads two weeks back to Sunday and drops past all-day events", async () => {
    m.fetchEvents.mockResolvedValue({ events: [{ id: "x" }] })
    m.toCandidates.mockResolvedValue([
      cand({ eventId: "old", date: "2026-10-05", start: "2026-10-05T09:00:00Z", end: "2026-10-05T10:00:00Z", status: "ended" }),
      cand({ eventId: "oldAllDay", date: "2026-10-06", allDay: true, status: "ended" }),
      cand({ eventId: "now", status: "in_progress" }),
      cand({ eventId: "fri", date: "2026-10-09", start: "2026-10-09T09:00:00Z" }),
      cand({ eventId: "hid", date: "2026-10-08", start: "2026-10-08T09:00:00Z" }),
    ])
    m.dismissalFindMany.mockResolvedValue([{ eventId: "hid" }])
    const res = await listHomeMeetings("ws1", "u1", NOW)
    const [min, max] = m.fetchEvents.mock.calls[0].slice(1, 3) as [Date, Date]
    expect(min.toISOString()).toBe("2026-09-22T23:00:00.000Z") // 23 Sep, Lisbon midnight
    expect(max.toISOString()).toBe("2026-10-11T23:00:00.000Z")
    expect(res.today).toBe("2026-10-07")
    expect(res.recent.map((x) => x.eventId)).toEqual(["old"])
    expect(res.upcoming.map((x) => x.eventId)).toEqual(["now", "fri"])
  })
})

describe("prepareMeetingNote", () => {
  const ev = { id: "ev1", start: { dateTime: "2026-10-07T09:00:00Z" }, end: { dateTime: "2026-10-07T09:45:00Z" } }

  it("opens the note the event already has", async () => {
    m.fetchEvent.mockResolvedValue(ev)
    m.toCandidates.mockResolvedValue([cand({ existingNoteId: "n1", existingNoteIsDraft: true })])
    expect(await prepareMeetingNote("ws1", "u1", "ev1", NOW)).toEqual({ id: "n1", created: false, isDraft: true })
    expect(m.saveCalendarNote).not.toHaveBeenCalled()
  })

  it("creates the agenda pre-filled from the event before it starts", async () => {
    m.fetchEvent.mockResolvedValue(ev)
    m.toCandidates.mockResolvedValue([cand()])
    m.saveCalendarNote.mockResolvedValue({ id: "n2", alreadyExisted: false, title: "Weekly Acme", isDraft: true })
    expect(await prepareMeetingNote("ws1", "u1", "ev1", NOW)).toEqual({ id: "n2", created: true, isDraft: true })
    const [ws, payload, opts] = m.saveCalendarNote.mock.calls[0]
    expect(ws).toBe("ws1")
    expect(payload).toMatchObject({ eventId: "ev1", title: "Weekly Acme", date: "2026-10-07", time: "10:00", locationValue: "Google Meet", locationLink: "https://meet.google.com/abc", personIds: ["p1"], projectIds: ["j1"] })
    expect(opts).toMatchObject({ asAgenda: true })
  })

  it("writes the minutes once the meeting started", async () => {
    m.fetchEvent.mockResolvedValue(ev)
    m.toCandidates.mockResolvedValue([cand({ status: "in_progress" })])
    m.saveCalendarNote.mockResolvedValue({ id: "n3", alreadyExisted: false, title: "x", isDraft: false })
    await prepareMeetingNote("ws1", "u1", "ev1", NOW)
    expect(m.saveCalendarNote.mock.calls[0][2]).toMatchObject({ asAgenda: false })
  })

  it("404s an unknown or cancelled event", async () => {
    m.fetchEvent.mockResolvedValue(null)
    await expect(prepareMeetingNote("ws1", "u1", "nope")).rejects.toMatchObject({ status: 404 })
    m.fetchEvent.mockResolvedValue({ ...ev, status: "cancelled" })
    await expect(prepareMeetingNote("ws1", "u1", "ev1")).rejects.toMatchObject({ status: 404 })
  })
})

describe("getAgendaSuggestions", () => {
  const agenda = {
    id: "n-now", date: new Date("2026-10-07T00:00:00Z"), createdAt: new Date(), calendarEventId: "s_20261007T090000Z",
    bodyMd: "1. CI limits", body: null,
    people: [{ person: { id: "p1", name: "Bruno Silva", archivedAt: null } }],
  }

  it("offers the previous meeting's open points and the open tasks with its people", async () => {
    m.noteFindFirst
      .mockResolvedValueOnce(agenda)
      .mockResolvedValueOnce({ id: "n-prev", title: "Weekly", date: new Date("2026-09-30T00:00:00Z"), bodyMd: "Attendees\n\n- Bruno Silva\n\nNotes\n\n1. Terms v2: send to Bruno\n2. ~~Pricing~~\n3. CI limits\n- [x] Done thing\n- [ ] Review onboarding", body: null })
    m.taskFindMany.mockResolvedValue([
      { id: "t1", title: "Acme growth plan", assigneePersonId: null, people: [{ personId: "p1" }] },
      { id: "t2", title: "CI limits", assigneePersonId: "p1", people: [] },
    ])
    const res = await getAgendaSuggestions("ws1", "n-now")
    expect(res.lastMeeting).toEqual({ noteId: "n-prev", title: "Weekly", date: "2026-09-30" })
    expect(res.points).toEqual(["Terms v2: send to Bruno", "Review onboarding"])
    expect(res.tasksByPerson).toEqual([{ person: { id: "p1", name: "Bruno Silva" }, tasks: [{ id: "t1", title: "Acme growth plan" }] }])

    const prevWhere = m.noteFindFirst.mock.calls[1][0].where
    expect(prevWhere).toMatchObject({ workspaceId: "ws1", archivedAt: null, id: { not: "n-now" }, calendarEventId: { startsWith: "s_" }, date: { lt: agenda.date } })
    expect(m.taskFindMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null, status: "NOT_DONE", source: { not: "agent" } })
  })

  it("suggests nothing outside a recurring series", async () => {
    m.noteFindFirst.mockResolvedValueOnce({ ...agenda, calendarEventId: "single" })
    expect(await getAgendaSuggestions("ws1", "n-now")).toEqual({ lastMeeting: null, points: [], tasksByPerson: [] })
    expect(m.taskFindMany).not.toHaveBeenCalled()
  })

  it("404s a note of another workspace", async () => {
    m.noteFindFirst.mockResolvedValueOnce(null)
    await expect(getAgendaSuggestions("ws1", "x")).rejects.toMatchObject({ status: 404 })
    expect(m.noteFindFirst.mock.calls[0][0].where).toMatchObject({ id: "x", workspaceId: "ws1" })
  })
})
