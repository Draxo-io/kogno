import { describe, expect, it } from "vitest"
import { buildPayload, firstNames } from "@/lib/push-payload"

const ev = { eventId: "ev 1", title: "Weekly Acme", seriesId: "s1", end: "2026-10-07T11:00:00Z", people: ["Bruno Silva", "Cecília Reis"] }

describe("buildPayload — phone start (in person / by phone)", () => {
  it("names the people and opens the quick screen", () => {
    const p = buildPayload("start", [ev], "MOBILE")
    expect(p.title).toBe("Started: Weekly Acme")
    expect(p.body).toBe("Bruno, Cecília · tap to take notes")
    expect(p.url).toBe("/notes/quick?event=ev%201&open=1")
    expect(p.actions).toEqual([
      { action: "open", title: "Open note" },
      { action: "remind_end", title: "Remind at end" },
    ])
    expect(p.kind).toBe("start")
    expect(p.eventIds).toEqual(["ev 1"])
    expect(p.seriesId).toBe("s1")
  })

  it("without known people", () => {
    expect(buildPayload("start", [{ ...ev, people: [] }], "MOBILE").body).toBe("Tap to take notes")
  })

  it("back-to-back meetings in one notification", () => {
    const p = buildPayload("start", [ev, { ...ev, eventId: "ev2", title: "1:1 Rui" }], "MOBILE")
    expect(p.title).toBe("Started: Weekly Acme · 1:1 Rui")
    expect(p.body).toBe("Tap to take notes")
    expect(p.seriesId).toBeNull()
  })
})

describe("buildPayload — desktop and end (unchanged)", () => {
  it("desktop start keeps Never for this series", () => {
    const p = buildPayload("start", [ev], "DESKTOP")
    expect(p.body).toBe("Take notes here during the meeting.")
    expect(p.actions.map((a) => a.action)).toEqual(["open", "remind_end", "never"])
  })
  it("end", () => {
    const p = buildPayload("end", [ev], "MOBILE")
    expect(p.title).toBe("Weekly Acme ended")
    expect(p.url).toBe("/notes/quick?event=ev%201")
    expect(p.actions).toEqual([])
  })
})

describe("firstNames", () => {
  it("dedupes and caps at three", () => {
    expect(firstNames(["Ana Lima", "Ana Costa", "Rui", "Eva Dias", "Zé Luís"])).toBe("Ana, Rui, Eva +1")
  })
})
