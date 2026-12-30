import { describe, expect, it } from "vitest"
import { agendaPoints, appendAgendaPoints, countAgendaPoints, openAgendaPoints, plainPoint } from "../agenda-points"
import { agendaButtonLabel, durationLabel, firstNames, nextMeetingLine, soonLabel, dayLabel, shortDate } from "../meeting-labels"

describe("agenda points (NOT-22)", () => {
  it("are the top-level list items, without the attendee list", () => {
    const md = "Attendees\n\n- Ana\n- Rui (rui@x.pt) (not in Kogno contacts)\n\nNotes\n\n1. Terms v2\n   more about it\n2. Budget\n  - a sub item\n- [x] Closed\n- [ ] Open task\n* bullet"
    expect(agendaPoints(md)).toEqual([
      { text: "Terms v2", done: false },
      { text: "Budget", done: false },
      { text: "Closed", done: true },
      { text: "Open task", done: false },
      { text: "bullet", done: false },
    ])
    expect(countAgendaPoints(md)).toBe(5)
    expect(countAgendaPoints(null)).toBe(0)
  })

  it("open points skip the closed ones, the struck ones and those already in the agenda", () => {
    const previous = "1. Terms v2\n2. ~~Pricing~~\n3. **CI** limits\n- [x] Done"
    expect(openAgendaPoints(previous, "1. ci limits")).toEqual(["Terms v2"])
    expect(openAgendaPoints(previous)).toEqual(["Terms v2", "**CI** limits"])
  })

  it("appends points continuing the numbered list (same as add_agenda_items)", () => {
    expect(appendAgendaPoints("", ["A", "B"])).toBe("1. A\n2. B")
    expect(appendAgendaPoints("1. A", ["B"])).toBe("1. A\n2. B")
    expect(appendAgendaPoints("Intro", ["B"])).toBe("Intro\n\n1. B")
    expect(appendAgendaPoints("1. A", ["  "])).toBe("1. A")
  })

  it("shows mentions and emphasis as plain text", () => {
    expect(plainPoint("Send to @[Bruno Silva](person:p1) **today**")).toBe("Send to @Bruno Silva today")
  })
})

describe("meeting labels", () => {
  it("durations, soon and the agenda button", () => {
    expect(durationLabel(30)).toBe("30 min")
    expect(durationLabel(60)).toBe("1 h")
    expect(durationLabel(90)).toBe("1 h 30")
    expect(durationLabel(null)).toBe("All day")
    const now = new Date("2026-10-07T09:30:00Z")
    expect(soonLabel({ start: "2026-10-07T10:00:00Z", end: "2026-10-07T10:45:00Z" }, now)).toBe("in 30 min")
    expect(soonLabel({ start: "2026-10-07T09:00:00Z", end: "2026-10-07T10:00:00Z" }, now)).toBe("now")
    expect(soonLabel({ start: "2026-10-07T12:00:00Z", end: "2026-10-07T13:00:00Z" }, now)).toBeNull()
    expect(agendaButtonLabel({ state: "none", points: 0 }, "upcoming")).toBe("+ Prepare agenda")
    expect(agendaButtonLabel({ state: "none", points: 0 }, "ended")).toBe("+ Notes")
    expect(agendaButtonLabel({ state: "agenda", points: 3 }, "upcoming")).toBe("Continue agenda · 3 points")
    expect(agendaButtonLabel({ state: "agenda", points: 1 }, "upcoming")).toBe("Continue agenda · 1 point")
    expect(agendaButtonLabel({ state: "notes", points: 0 }, "ended")).toBe("✓ Notes")
  })

  it("days and the bar's line", () => {
    expect(dayLabel("2026-10-07")).toBe("Wed 7 Oct")
    expect(shortDate("2026-09-30")).toBe("30 Sep")
    expect(firstNames([{ name: "Bruno Silva" }, { name: "Cecília Reis" }])).toBe("Bruno, Cecília")
    expect(nextMeetingLine({ title: "Weekly Acme", time: "10:00", endTime: "10:45", startsInMin: 30, matchedPeople: [{ name: "Bruno Silva" }] }))
      .toBe("In 30 min: Weekly Acme · 10:00–10:45 · Bruno")
  })
})
