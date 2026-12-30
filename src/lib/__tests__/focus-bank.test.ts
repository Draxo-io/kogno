import { describe, expect, it } from "vitest"
import { askAfterMinutes, hoursBank, parseMinutes } from "@/lib/focus-bank"

describe("hours bank (FOC-05)", () => {
  // Mon 14 … Fri 18 Dec 2026, 30 min a day; today Wednesday 16.
  const week = (w: number[]) => Object.fromEntries(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((d, i) => [d, { minutes: 30, worked: w[i] ?? 0 }]))

  it("spreads what the past days missed over the quota days left, today included", () => {
    const { balance, extra } = hoursBank(week([40, 0]), "2026-12-16")
    expect(balance).toBe(20) // −10 + 30
    expect(extra).toEqual({ "2026-12-16": 7, "2026-12-17": 7, "2026-12-18": 6 })
  })

  it("extra time counts in the user's favour, never below a quota of 0", () => {
    const { balance, extra } = hoursBank(week([90, 60]), "2026-12-16")
    expect(balance).toBe(-90)
    expect(extra).toEqual({ "2026-12-16": -30, "2026-12-17": -30, "2026-12-18": -30 })
  })

  it("time on a day with no quota counts too; weekends never get a share", () => {
    const days = { ...week([30, 30]), "2026-12-13": { minutes: 0, worked: 30 }, "2026-12-19": { minutes: 30, worked: 0 } }
    const { balance, extra } = hoursBank(days, "2026-12-16")
    expect(balance).toBe(-30)
    expect(extra["2026-12-19"]).toBeUndefined()
  })

  it("nothing to spread on time, or once the period is over", () => {
    expect(hoursBank(week([30, 30]), "2026-12-16").extra).toEqual({})
    expect(hoursBank(week([0, 0, 0, 0, 0]), "2026-12-21")).toEqual({ balance: 150, extra: {} })
  })

  it("reads the time typed by hand", () => {
    expect(parseMinutes("40")).toBe(40)
    expect(parseMinutes("40 min")).toBe(40)
    expect(parseMinutes("1h30")).toBe(90)
    expect(parseMinutes("1:15")).toBe(75)
    expect(parseMinutes("1,5h")).toBe(90)
    expect(parseMinutes("2h")).toBe(120)
    expect(parseMinutes("abc")).toBeNull()
  })

  it("asks 'still working?' after 3× the target, between 1 h and 3 h", () => {
    expect(askAfterMinutes(15)).toBe(60)
    expect(askAfterMinutes(30)).toBe(90)
    expect(askAfterMinutes(120)).toBe(180)
  })
})
