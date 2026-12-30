import { describe, expect, it } from "vitest"
import { planDayLabel, planShortcuts } from "../today/plan-band"

describe("plan band helpers (TDY-01)", () => {
  it("labels the days", () => {
    expect(planDayLabel("2026-12-18", "2026-12-18")).toBe("Today")
    expect(planDayLabel("2026-12-19", "2026-12-18")).toBe("Tomorrow")
    expect(planDayLabel("2026-12-21", "2026-12-18")).toBe("Mon 21")
  })
  it("adds Monday only when tomorrow is the weekend", () => {
    expect(planShortcuts("2026-12-18").map((s) => s.label + s.day)).toEqual(["Today2026-12-18", "Tomorrow2026-12-19", "Mon2026-12-21"])
    expect(planShortcuts("2026-12-19").map((s) => s.label)).toEqual(["Today", "Tomorrow", "Mon"])
    expect(planShortcuts("2026-12-19").at(-1)!.day).toBe("2026-12-21")
    expect(planShortcuts("2026-12-16").map((s) => s.label)).toEqual(["Today", "Tomorrow"])
  })
})
