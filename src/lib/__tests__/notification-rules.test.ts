import { describe, expect, it } from "vitest"
import { IGNORE_THRESHOLD, barAllowed, nextIgnoreCount, pushAllowed, shouldSuggestSilence } from "@/lib/notification-rules"

describe("series levels (NOT-14)", () => {
  it("ALL shows the bar and notifies", () => {
    expect(barAllowed("ALL")).toBe(true)
    expect(pushAllowed("ALL")).toBe(true)
  })
  it("BAR_ONLY keeps the bar, no notifications", () => {
    expect(barAllowed("BAR_ONLY")).toBe(true)
    expect(pushAllowed("BAR_ONLY")).toBe(false)
  })
  it("NEVER hides everything", () => {
    expect(barAllowed("NEVER")).toBe(false)
    expect(pushAllowed("NEVER")).toBe(false)
  })
  it("no rule behaves like ALL", () => {
    expect(barAllowed(null)).toBe(true)
    expect(pushAllowed(undefined)).toBe(true)
  })
})

describe("ignore counter", () => {
  it("counts ignores, a note resets, a click keeps", () => {
    let c = 0
    c = nextIgnoreCount(c, "ignored")
    c = nextIgnoreCount(c, "ignored")
    expect(c).toBe(2)
    expect(nextIgnoreCount(c, "clicked")).toBe(2)
    expect(nextIgnoreCount(c, "noted")).toBe(0)
  })

  it(`suggests silencing after ${IGNORE_THRESHOLD} ignores in a row, never for series with a rule`, () => {
    expect(shouldSuggestSilence({ level: null, ignoreCount: 2 })).toBe(false)
    expect(shouldSuggestSilence({ level: null, ignoreCount: 3 })).toBe(true)
    expect(shouldSuggestSilence({ level: "ALL", ignoreCount: 9 })).toBe(false)
    expect(shouldSuggestSilence(null)).toBe(false)
  })

  it("asks again only after new ignores following 'Keep notifying'", () => {
    expect(shouldSuggestSilence({ level: null, ignoreCount: 3, silenceAskedAt: "2026-10-05T10:00:00Z", lastIgnoredAt: "2026-10-04T10:00:00Z" })).toBe(false)
    expect(shouldSuggestSilence({ level: null, ignoreCount: 3, silenceAskedAt: "2026-10-05T10:00:00Z", lastIgnoredAt: "2026-10-08T10:00:00Z" })).toBe(true)
  })
})
