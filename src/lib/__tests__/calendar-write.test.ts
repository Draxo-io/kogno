import { describe, expect, it } from "vitest"
import { calendarEventBody } from "@/lib/calendar"

describe("calendarEventBody", () => {
  it("builds a timed event in the given zone with default reminders and no guests", () => {
    const r = calendarEventBody({ summary: " Flight ", start: "2026-12-19T13:05", end: "2026-12-19T15:20", timeZone: "Europe/Lisbon", location: "OPO" })
    expect(r).toEqual({
      body: {
        summary: "Flight",
        start: { dateTime: "2026-12-19T13:05:00", timeZone: "Europe/Lisbon" },
        end: { dateTime: "2026-12-19T15:20:00", timeZone: "Europe/Lisbon" },
        location: "OPO",
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 1440 }, { method: "popup", minutes: 180 }] },
      },
    })
    expect(JSON.stringify(r)).not.toContain("attendees")
  })

  it("builds all-day events with an exclusive end date", () => {
    expect(calendarEventBody({ summary: "Trip", date: "2026-12-31", timeZone: "UTC", reminders: [] })).toMatchObject({
      body: { start: { date: "2026-12-31" }, end: { date: "2027-01-01" }, reminders: { overrides: [] } },
    })
    expect(calendarEventBody({ summary: "Trip", date: "2026-12-19", endDate: "2027-01-02", timeZone: "UTC" })).toMatchObject({
      body: { end: { date: "2027-01-03" } },
    })
  })

  it("rejects bad input", () => {
    expect(calendarEventBody({ summary: "", date: "2026-12-19", timeZone: "UTC" })).toEqual({ invalid: "summary is required" })
    expect(calendarEventBody({ summary: "x", timeZone: "UTC" })).toHaveProperty("invalid")
    expect(calendarEventBody({ summary: "x", start: "2026-12-19 13:05", end: "2026-12-19T14:00", timeZone: "UTC" })).toHaveProperty("invalid")
    expect(calendarEventBody({ summary: "x", start: "2026-12-19T13:05", end: "2026-12-19T13:00", timeZone: "UTC" })).toEqual({ invalid: "end must be after start" })
    expect(calendarEventBody({ summary: "x", date: "2026-12-19", endDate: "2026-12-18", timeZone: "UTC" })).toHaveProperty("invalid")
  })
})
