import { describe, expect, it } from "vitest"
import { belongsToSeries, describeRecurrence, inheritFromSeries, isRecurringOccurrence, pickInheritanceSource, seriesIdOf } from "@/lib/calendar-series"

describe("seriesIdOf", () => {
  it("takes the part before the occurrence stamp", () => {
    expect(seriesIdOf("abc123def_20261005T090000Z")).toBe("abc123def")
    expect(seriesIdOf("abc123def_20261005")).toBe("abc123def")
  })
  it("prefers Calendar's recurringEventId", () => {
    expect(seriesIdOf("whatever_x", "series9")).toBe("series9")
  })
  it("is null for single events", () => {
    expect(seriesIdOf("abc123def")).toBeNull()
    expect(seriesIdOf(null)).toBeNull()
    expect(isRecurringOccurrence("abc_notadate")).toBe(false)
  })
  it("matches occurrences of a series only", () => {
    expect(belongsToSeries("abc_20261005T090000Z", "abc")).toBe(true)
    expect(belongsToSeries("abcd_20261005T090000Z", "abc")).toBe(false)
    expect(belongsToSeries(null, "abc")).toBe(false)
  })
})

describe("series inheritance (NOT-05)", () => {
  const note = (id: string, eventId: string | null, date: string, extra: Partial<{ needsReview: boolean; archivedAt: string | null }> = {}) => ({
    id, calendarEventId: eventId, needsReview: false, archivedAt: null, date, title: `T ${id}`,
    projectIds: [`p-${id}`], personIds: [`a-${id}`], ...extra,
  })

  it("picks the latest reviewed note of the series", () => {
    const notes = [
      note("old", "s_20260901T090000Z", "2026-09-01"),
      note("new", "s_20260922T090000Z", "2026-09-22"),
      note("review", "s_20260929T090000Z", "2026-09-29", { needsReview: true }),
      note("archived", "s_20260930T090000Z", "2026-09-30", { archivedAt: "2026-10-01" }),
      note("other", "t_20261001T090000Z", "2026-10-01"),
    ]
    expect(pickInheritanceSource(notes, "s")?.id).toBe("new")
  })

  it("skips the occurrence itself and returns null without history", () => {
    const notes = [note("self", "s_20261006T090000Z", "2026-10-06")]
    expect(pickInheritanceSource(notes, "s", "s_20261006T090000Z")).toBeNull()
    expect(pickInheritanceSource([], "s")).toBeNull()
  })

  it("copies projects, merges people, keeps the event title", () => {
    const src = note("src", "s_1", "2026-09-22")
    expect(inheritFromSeries(src, { personIds: ["x", "a-src"], title: "Weekly" })).toEqual({
      projectIds: ["p-src"], personIds: ["a-src", "x"], title: "Weekly", fromNoteId: "src",
    })
    expect(inheritFromSeries(src, { personIds: [], title: null }).title).toBe("T src")
  })
})

describe("describeRecurrence", () => {
  it("labels common rules", () => {
    expect(describeRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"])).toBe("weekdays")
    expect(describeRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR"])).toBe("Mon, Wed, Fri")
    expect(describeRecurrence(["RRULE:FREQ=DAILY"])).toBe("daily")
    expect(describeRecurrence(["RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU"])).toBe("every 2 weeks")
    expect(describeRecurrence(["RRULE:FREQ=MONTHLY"])).toBe("monthly")
    expect(describeRecurrence(null)).toBeNull()
  })
})
