import { describe, expect, it } from "vitest"
import { dateOnlyString, dayRange, optionalDateOnly, toDateOnly, todayDateOnly } from "@/server/services/dates"
import { ServiceError } from "@/server/services/errors"

describe("all-day date convention (midnight UTC)", () => {
  it("stores a YYYY-MM-DD string as midnight UTC of that day", () => {
    expect(toDateOnly("2026-10-05")!.toISOString()).toBe("2026-10-05T00:00:00.000Z")
  })

  it("keeps the calendar day the caller wrote, whatever the time or offset", () => {
    // The MCP server used to send noon UTC; the routines form sends local noon.
    expect(toDateOnly("2026-10-05T12:00:00.000Z")!.toISOString()).toBe("2026-10-05T00:00:00.000Z")
    expect(toDateOnly("2026-10-05T23:30:00-03:00")!.toISOString()).toBe("2026-10-05T00:00:00.000Z")
    expect(toDateOnly("2026-10-05T00:30:00+01:00")!.toISOString()).toBe("2026-10-05T00:00:00.000Z")
  })

  it("maps a Date object to its UTC calendar day", () => {
    expect(toDateOnly(new Date("2026-10-05T18:45:00Z"))!.toISOString()).toBe("2026-10-05T00:00:00.000Z")
  })

  it("treats null, undefined and empty as no date", () => {
    expect(toDateOnly(null)).toBeNull()
    expect(toDateOnly(undefined)).toBeNull()
    expect(toDateOnly("")).toBeNull()
  })

  it("keeps undefined as 'not sent' for partial updates", () => {
    expect(optionalDateOnly(undefined)).toBeUndefined()
    expect(optionalDateOnly(null)).toBeNull()
    expect(optionalDateOnly("2026-01-02")!.toISOString()).toBe("2026-01-02T00:00:00.000Z")
  })

  it("rejects garbage and impossible days with a 400", () => {
    for (const bad of ["tomorrow", "2026-02-31", "05/10/2026", 42]) {
      expect(() => toDateOnly(bad)).toThrow(ServiceError)
    }
    try {
      toDateOnly("nope")
    } catch (err) {
      expect((err as ServiceError).status).toBe(400)
    }
  })

  it("round-trips to the string the UI reads back with split('T')[0]", () => {
    const stored = toDateOnly("2026-12-31")!
    expect(dateOnlyString(stored)).toBe("2026-12-31")
    expect(stored.toISOString().split("T")[0]).toBe("2026-12-31")
    expect(dateOnlyString(null)).toBeNull()
  })

  it("gives today's UTC day and a [start, next day) range", () => {
    expect(todayDateOnly(new Date("2026-10-05T23:59:00Z")).toISOString()).toBe("2026-10-05T00:00:00.000Z")
    const r = dayRange(new Date("2026-10-05T00:00:00Z"))
    expect(r.gte.toISOString()).toBe("2026-10-05T00:00:00.000Z")
    expect(r.lt.toISOString()).toBe("2026-10-06T00:00:00.000Z")
  })
})
