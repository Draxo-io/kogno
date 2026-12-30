import { describe, expect, it } from "vitest"
import { byPriority, spokenBriefing, spokenDailySummary, spokenDay } from "../../../mcp-server/src/voice"
import { listSpoken, quoted, spokenDay as appSpokenDay } from "@/lib/spoken"

const TODAY = "2026-10-07"

describe("MCP voice summaries (VOZ-01)", () => {
  it("today: count, the first task (by priority), overdue, meetings, done", () => {
    const text = spokenDailySummary({
      date: TODAY, today: TODAY,
      openTasks: [{ title: "Reply to Ana", priority: "LOW" }, { title: "Pay rent", priority: "HIGH" }, { title: "Call bank", priority: "NONE" }, { title: "Gym", priority: "MEDIUM" }],
      overdueCount: 2,
      meetings: [{ title: "Weekly Acme", time: "10:00" }, { title: "Draft agenda", time: null }],
      completed: [{ title: "Email" }],
      notesCount: 2,
    })
    expect(text).toBe("You have 4 tasks today, the first is “Pay rent”, then “Gym”. 2 tasks are overdue. One meeting: “Weekly Acme” at 10:00. You've already finished one task.")
  })

  it("an empty day and a past day", () => {
    expect(spokenDailySummary({ date: TODAY, today: TODAY, openTasks: [], overdueCount: 0, meetings: [], completed: [], notesCount: 0 })).toBe("You have no tasks today.")
    expect(spokenDailySummary({ date: "2026-10-05", today: TODAY, openTasks: [], overdueCount: 0, meetings: [], completed: [{ title: "A" }, { title: "B" }], notesCount: 1 }))
      .toBe("On Monday 5 October you finished 2 tasks, starting with “A”, and there is one note.")
  })

  it("briefing", () => {
    expect(spokenBriefing({ today: [{ title: "Pay rent", priority: "HIGH" }], overdue: [{ title: "Old thing" }], next7Count: 5, missedRoutines: [{ title: "Gym" }], highPriorityPending: 1 }))
      .toBe("You have one task today, the first is “Pay rent”. One task is overdue, the oldest is “Old thing”. 5 more tasks in the next 7 days. One is high priority. One routine is behind: “Gym”.")
  })

  it("helpers", () => {
    expect(spokenDay("2026-10-09")).toBe("Friday 9 October")
    expect(byPriority([{ title: "b", priority: "NONE" }, { title: "a", priority: "HIGH" }])[0].title).toBe("a")
    expect(appSpokenDay("2027-01-02", TODAY)).toBe("Saturday 2 January 2027")
    expect(appSpokenDay(null)).toBeNull()
    expect(quoted("")).toBe("it")
    expect(listSpoken(["a", "b", "c"])).toBe("a, b and c")
  })
})
