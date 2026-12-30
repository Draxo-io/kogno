import { describe, expect, it } from "vitest"
import { defaultProjectIds, meetingNotePayload, quickStatusLabel, textTail, type MeetingSuggestion } from "@/lib/meeting-note-payload"

const m = {
  eventId: "ev1", seriesId: null, title: "Weekly", start: "2026-10-07T10:00:00Z", end: "2026-10-07T10:55:00Z",
  date: "2026-10-07", time: "10:00", endTime: "10:55", locationType: null, locationValue: null, locationLink: null,
  status: "ended", hasGuests: true, matchedPeople: [{ id: "p1", name: "Ana", threeLetterCode: "ANA" }],
  unmatchedAttendees: [], suggestedProjects: [{ id: "j1", name: "A" }, { id: "j2", name: "B" }],
  inheritedFromNoteId: null, driveFiles: [], existingNoteId: null,
} as MeetingSuggestion

describe("quickStatusLabel", () => {
  it("now, ended, before", () => {
    expect(quickStatusLabel({ ...m, status: "in_progress" })).toBe("Now · until 10:55")
    expect(quickStatusLabel(m, new Date("2026-10-07T10:57:00Z"))).toBe("Ended 2 min ago · 10:00–10:55")
    expect(quickStatusLabel(m, new Date("2026-10-07T13:00:00Z"))).toBe("Ended · 10:00–10:55")
    expect(quickStatusLabel({ ...m, status: "upcoming" })).toBe("At 10:00–10:55")
  })
})

describe("meetingNotePayload", () => {
  it("defaults: one clear project only, or the series' projects", () => {
    expect(defaultProjectIds(m)).toEqual([])
    expect(defaultProjectIds({ ...m, suggestedProjects: [{ id: "j1", name: "A" }] })).toEqual(["j1"])
    expect(defaultProjectIds({ ...m, inheritedFromNoteId: "n0" })).toEqual(["j1", "j2"])
  })
  it("the chosen chips replace the defaults", () => {
    const p = meetingNotePayload(m, "hi", { personIds: [], projectIds: ["j2"] })
    expect(p.personIds).toEqual([])
    expect(p.projectIds).toEqual(["j2"])
    expect(meetingNotePayload(m).personIds).toEqual(["p1"])
  })
})

describe("textTail", () => {
  it("keeps short text, cuts long text at a word", () => {
    expect(textTail("  short\n text ")).toBe("short text")
    const long = `${"word ".repeat(60)}the end.`
    const t = textTail(long, 40)
    expect(t.startsWith("…")).toBe(true)
    expect(t.endsWith("the end.")).toBe(true)
    expect(t.length).toBeLessThanOrEqual(41)
    expect(t.slice(1).startsWith("word")).toBe(true)
  })
})
