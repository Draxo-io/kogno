import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  toCandidates: vi.fn(),
  settings: vi.fn(),
  dismissals: vi.fn(),
  rules: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    notificationSettings: { findUnique: m.settings },
    calendarDismissal: { findMany: m.dismissals },
    calendarSeriesRule: { findMany: m.rules },
  },
}))
vi.mock("@/lib/calendar", () => ({ fetchCalendarEvents: m.fetchEvents, toMeetingCandidates: m.toCandidates, fetchCalendarEvent: vi.fn() }))

import { getBarItems } from "../services/calendar-suggestions"

const NOW = new Date("2026-10-07T09:30:00Z")
const c = (over: Record<string, unknown>) => ({
  eventId: "e", seriesId: null, title: "T", start: "2026-10-07T10:00:00Z", end: "2026-10-07T10:45:00Z", status: "upcoming",
  hasGuests: true, matchedPeople: [], existingNoteId: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.settings.mockResolvedValue(null)
  m.dismissals.mockResolvedValue([])
  m.rules.mockResolvedValue([])
  m.fetchEvents.mockResolvedValue({ events: [{}] })
})

describe("getBarItems: the next meeting (NOT-22 C)", () => {
  it("reads 2 h back and 60 min ahead in one call; next = the first upcoming one", async () => {
    m.toCandidates.mockResolvedValue([
      c({ eventId: "later", start: "2026-10-07T10:20:00Z" }),
      c({ eventId: "soon", start: "2026-10-07T10:00:00Z" }),
      c({ eventId: "running", status: "in_progress", start: "2026-10-07T09:00:00Z" }),
    ])
    const res = await getBarItems("ws1", "u1", NOW)
    const [, min, max] = m.fetchEvents.mock.calls[0]
    expect((min as Date).toISOString()).toBe("2026-10-07T07:30:00.000Z")
    expect((max as Date).toISOString()).toBe("2026-10-07T10:30:00.000Z")
    expect(m.fetchEvents).toHaveBeenCalledTimes(1)
    expect(res.items.map((i) => i.eventId)).toEqual(["running"])
    expect(res.next).toMatchObject({ eventId: "soon", startsInMin: 30 })
  })

  it("follows the series rules, Not now and the guests setting", async () => {
    m.settings.mockResolvedValue({ barEnabled: true, barIncludeNoGuests: false, timeZone: "Europe/Lisbon" })
    m.rules.mockResolvedValue([{ seriesId: "s", level: "NEVER", ignoreCount: 0 }])
    m.dismissals.mockResolvedValue([{ eventId: "hidden" }])
    m.toCandidates.mockResolvedValue([
      c({ eventId: "s_1", seriesId: "s", start: "2026-10-07T09:40:00Z" }),
      c({ eventId: "hidden", start: "2026-10-07T09:45:00Z" }),
      c({ eventId: "solo", hasGuests: false, start: "2026-10-07T09:50:00Z" }),
      c({ eventId: "ok", start: "2026-10-07T10:10:00Z" }),
    ])
    expect((await getBarItems("ws1", "u1", NOW)).next?.eventId).toBe("ok")
  })

  it("a running meeting with only an agenda still shows; with minutes it doesn't", async () => {
    m.toCandidates.mockResolvedValue([
      c({ eventId: "agenda", status: "in_progress", existingNoteId: "n1", existingNoteIsDraft: true }),
      c({ eventId: "minutes", status: "ended", existingNoteId: "n2", existingNoteIsDraft: false }),
    ])
    const res = await getBarItems("ws1", "u1", NOW)
    expect(res.items.map((i) => i.eventId)).toEqual(["agenda"])
    expect(res.next).toBeNull()
  })

  it("nothing when the bar is off", async () => {
    m.settings.mockResolvedValue({ barEnabled: false })
    expect(await getBarItems("ws1", "u1", NOW)).toEqual({ items: [], next: null, settings: { barEnabled: false } })
    expect(m.fetchEvents).not.toHaveBeenCalled()
  })
})
