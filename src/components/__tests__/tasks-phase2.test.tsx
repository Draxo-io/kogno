// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { DndContext } from "@dnd-kit/core"

import { TaskCard } from "../tasks/task-card"
import { countLabel } from "../tasks/kanban-column"
import { TaskDialog } from "../tasks/task-dialog"
import { ReviewOverdue } from "../tasks/review-overdue"
import { localDayString, addDaysTo } from "@/lib/follow-ups"
import type { TaskWithRelations } from "@/types/task"

function setViewport(width: number) {
  window.matchMedia = ((query: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity)
    return { matches: width <= max, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false } as MediaQueryList
  }) as typeof window.matchMedia
}

const today = localDayString()
const iso = (day: string) => `${day}T00:00:00.000Z`

function makeTask(extra: Partial<TaskWithRelations> = {}): TaskWithRelations {
  return {
    id: "t1", title: "Review the contract", description: null, status: "NOT_DONE", progress: 0, priority: "NONE",
    dueDate: null, scheduledDate: iso(today), completedAt: null, routineId: null, noteId: null, archivedAt: null,
    createdAt: iso(today), updatedAt: iso(today),
    projects: [{ projectId: "pr1", project: { id: "pr1", name: "Registo", parent: { id: "pr0", name: "Jurídico" } } }],
    people: [{ personId: "p9", person: { id: "p9", name: "Bruno Reis", threeLetterCode: "AUG", avatarUrl: null } }],
    routine: null, workedCount: 0, postponedCount: 0, ...extra,
  }
}

const miguel = { id: "p2", name: "Miguel Torres", threeLetterCode: "MIG", avatarUrl: null, email: "miguel@example.com", phone: "+55 11 98765-4321" }
const followUp = (extra: Partial<TaskWithRelations> = {}) => makeTask({
  id: "f1", title: "Send the certificate", assigneePersonId: "p2", assignee: miguel, people: [],
  dueDate: iso(addDaysTo(today, -2)), scheduledDate: iso(addDaysTo(today, -1)), nudgeCount: 0, ...extra,
})

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.startsWith("/api/tasks/f1/history")) return new Response(JSON.stringify({ events: [{ at: "2026-09-09T00:00:00.000Z", label: 'Agreed in "Meeting"' }] }))
  if (url.includes("/actions")) return new Response(JSON.stringify(followUp({ nudgeCount: 1 })))
  if (url === "/api/tasks/review") return new Response(JSON.stringify({ applied: 2, results: [{ id: "t1", ok: true }, { id: "f1", ok: true }] }))
  if (url.startsWith("/api/notes")) return new Response("[]")
  if (url === "/api/tasks/t1" && init?.method === "PATCH") return new Response(JSON.stringify(makeTask({ ...JSON.parse(init.body as string) })))
  return new Response("{}")
})

beforeEach(() => {
  setViewport(1280)
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const inDnd = (ui: React.ReactNode) => render(<DndContext>{ui}</DndContext>)

describe("Kanban cards (spec 2.1b variant A, TSK-10, TSK-12)", () => {
  it("my task shows its project and →N× on the same line, never the people or the worked count", () => {
    inDnd(<TaskCard task={makeTask({ workedCount: 2, postponedCount: 13 })} onToggleStatus={() => {}} onEdit={() => {}} onToggleStar={() => {}} />)
    const card = screen.getByTestId("task-card")
    expect(card.textContent).toContain("Registo")
    expect(card.textContent).not.toContain("AUG")
    expect(screen.queryByTestId("worked-count")).toBeNull()
    expect(screen.getByTestId("postponed-count").textContent).toBe("→13×")
    // Same row as the project chip: no extra line, no wrapping.
    const meta = screen.getByTestId("card-meta")
    expect(meta.textContent).toContain("Registo")
    expect(within(meta).getByTestId("postponed-count")).toBeTruthy()
    expect(meta.style.flexWrap).toBe("nowrap")
    expect(card.textContent).not.toMatch(/worked|postponed \d|MCP/)
  })

  it("layout E: star and recurrence sit under the checkbox (no flag, TSK-22); the date is a tag (5d late, today)", () => {
    const routine = { id: "r1", title: "Review the contract" } as unknown as TaskWithRelations["routine"]
    inDnd(<TaskCard task={makeTask({ priority: "HIGH", routine, starredOn: iso(today), dueDate: iso(addDaysTo(today, -5)), scheduledDate: iso(today) })} onToggleStatus={() => {}} onEdit={() => {}} onToggleStar={() => {}} inTodayColumn />)
    const marks = screen.getByTestId("card-marks")
    expect(within(marks).getByRole("button", { name: "Mark as done" })).toBeTruthy()
    expect(within(marks).getByTestId("card-star")).toBeTruthy()
    expect(within(marks).queryByTestId("card-flag")).toBeNull() // TSK-22: no priority flag
    expect(within(marks).getByTestId("card-recurring")).toBeTruthy()
    const date = screen.getByTestId("card-date")
    expect(date.textContent).toBe("5d")
    expect(date.getAttribute("title")).toBe("5 days overdue")
    cleanup()
    inDnd(<TaskCard task={makeTask({ dueDate: iso(today), scheduledDate: iso(today) })} onToggleStatus={() => {}} onEdit={() => {}} />)
    expect(screen.getByTestId("card-date").textContent).toBe("today")
  })

  it("no hover actions on the card: worked / postpone live in the dialog", () => {
    inDnd(<TaskCard task={makeTask({ workedCount: 1 })} onToggleStatus={() => {}} onEdit={() => {}} onToggleStar={() => {}} inTodayColumn />)
    expect(screen.queryByRole("button", { name: "Worked on it" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Postpone" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Star for today|Unstar/ })).toBeNull()
  })

  it("the checkbox is a plain checkbox: no menu, a click just completes", () => {
    const onToggle = vi.fn()
    inDnd(<TaskCard task={makeTask()} onToggleStatus={onToggle} onEdit={() => {}} />)
    expect(screen.queryByTitle("Complete with follow-up")).toBeNull()
    // The only <button> inside the card is the checkbox (the card itself is the drag handle).
    expect(screen.getByTestId("task-card").querySelectorAll("button")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }))
    expect(onToggle).toHaveBeenCalledWith("t1", "DONE")
    expect(screen.queryByRole("menu")).toBeNull()
    expect(screen.queryByText("Follow-up date")).toBeNull()
  })

  it("the star is offered in today's column, before the title; elsewhere it only marks a starred card", () => {
    const onStar = vi.fn()
    const { unmount } = inDnd(<TaskCard task={makeTask()} onToggleStatus={() => {}} onEdit={() => {}} onToggleStar={onStar} inTodayColumn />)
    const star = screen.getByTestId("card-star")
    const title = screen.getByText("Review the contract")
    expect(star.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(star.compareDocumentPosition(screen.getByRole("button", { name: "Mark as done" })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Mark as important" }))
    expect(onStar).toHaveBeenCalledTimes(1)
    unmount()
    inDnd(<TaskCard task={makeTask({ scheduledDate: iso(addDaysTo(today, 1)), starredOn: iso(today) })} onToggleStatus={() => {}} onEdit={() => {}} onToggleStar={onStar} />)
    expect(screen.getByTestId("card-star").tagName).toBe("SPAN")
    cleanup()
    inDnd(<TaskCard task={makeTask({ scheduledDate: iso(addDaysTo(today, 1)) })} onToggleStatus={() => {}} onEdit={() => {}} onToggleStar={onStar} />)
    expect(screen.queryByTestId("card-star")).toBeNull()
  })

  it("a star marks the card, whatever day it was given (TDY-02)", () => {
    const { unmount } = inDnd(<TaskCard task={makeTask({ starredOn: iso(today) })} onToggleStatus={() => {}} onEdit={() => {}} inTodayColumn />)
    expect(screen.getByTestId("task-card").getAttribute("data-starred")).toBe("true")
    expect(screen.getByLabelText("Important")).toBeTruthy()
    unmount()
    inDnd(<TaskCard task={makeTask({ starredOn: iso(addDaysTo(today, -1)) })} onToggleStatus={() => {}} onEdit={() => {}} inTodayColumn />)
    expect(screen.getByTestId("task-card").getAttribute("data-starred")).toBe("true")
  })

  it("a follow-up is the muted card: ⏳ person, lateness, round checkbox = delivered", () => {
    const onToggle = vi.fn()
    const onEdit = vi.fn()
    inDnd(<TaskCard task={followUp()} onToggleStatus={onToggle} onEdit={onEdit} />)
    const card = screen.getByTestId("follow-up-card")
    expect(card.style.boxShadow).toBe("none")
    expect(screen.getByTestId("follow-up-who").textContent).toBe("⏳ Miguel")
    expect(within(card).getByTestId("card-date").textContent).toBe("2d")
    expect(card.textContent).not.toMatch(/postponed|worked/)
    fireEvent.click(screen.getByRole("button", { name: "Mark as delivered" }))
    expect(onToggle).toHaveBeenCalledWith("f1", "DONE")
    fireEvent.click(screen.getByText("Send the certificate"))
    expect(onEdit).toHaveBeenCalled()
  })

  it("column and band counters: '4 · ⏳1'", () => {
    expect(countLabel([makeTask(), makeTask(), makeTask(), makeTask(), followUp()])).toBe("4 · ⏳1")
    expect(countLabel([makeTask()])).toBe("1")
  })
})

describe("Task dialog modes (TSK-13, nova-tarefa B, acompanhamentos-v6)", () => {
  const people = [miguel, { id: "p9", name: "Bruno Reis", threeLetterCode: "AUG", avatarUrl: null }]
  const base = { open: true, onClose: () => {}, projects: [{ id: "pr1", name: "Jurídico › Registo", personIds: ["p2"] }], people }

  it("new: a task by default; choosing a person turns it into a follow-up with its own fields", () => {
    const onSave = vi.fn()
    render(<TaskDialog {...base} onSave={onSave} defaultProjectIds={["pr1"]} />)
    expect(screen.getByText("New task")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Create task" })).toBeTruthy()

    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Send the certificate" } })
    fireEvent.click(screen.getByRole("radio", { name: /Miguel/ }))
    expect(screen.getByText("New follow-up")).toBeTruthy()
    expect(screen.getByLabelText("Their deadline")).toBeTruthy()
    expect(screen.getByLabelText("Remind me")).toBeTruthy()
    expect(screen.queryByRole("radiogroup", { name: "Priority" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Create follow-up" }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0][0]).toMatchObject({
      title: "Send the certificate", assigneePersonId: "p2", priority: "NONE",
      remindOn: addDaysTo(today, 14), projectIds: ["pr1"],
    })
  })

  it("+ Follow-up opens on 'who will deliver it?'", () => {
    render(<TaskDialog {...base} onSave={() => {}} defaultMode="followup" />)
    expect(screen.getByPlaceholderText("Who will deliver it?")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Create task" }).hasAttribute("disabled")).toBe(true)
  })

  it("existing task: saves itself (no Save), the day's actions in 'What now?', counters, no status select", async () => {
    render(<TaskDialog {...base} onSave={() => {}} task={makeTask({ workedCount: 1 })} onChanged={() => {}} onCancel={() => {}} />)
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull()
    expect(screen.queryByText("○ To do")).toBeNull()
    // TSK-16: Worked / Postpone / Complete live in the body block, not the footer.
    const whatNow = within(screen.getByTestId("what-now"))
    expect(whatNow.getByRole("button", { name: /Worked/ })).toBeTruthy()
    expect(whatNow.getByRole("button", { name: /Postpone/ })).toBeTruthy()
    expect(whatNow.getByRole("button", { name: /Complete/ })).toBeTruthy()
    expect(screen.getByTestId("dialog-cancel").textContent).toBe("Discard changes")
    expect(screen.getByTestId("dialog-ok").textContent).toBe("OK")
    expect(screen.getByTestId("worked-count")).toBeTruthy()

    // TSK-22: no priority picker; the order lives on the project's list.
    expect(screen.queryByRole("radio", { name: "High" })).toBeNull()
  })

  it("⋯ menu: Cancel task and Archive, no Duplicate; comments newest first, scrolling inside (TSK-20)", () => {
    const task = makeTask({ comments: [
      { id: "c2", text: "Sent the draft to Bruno", author: "claude", createdAt: iso(today), editedAt: null },
      { id: "c1", text: "Read clause 4", author: "me", createdAt: "2026-11-02T10:00:00.000Z", editedAt: "2026-11-03T10:00:00.000Z" },
    ] })
    render(<TaskDialog {...base} onSave={() => {}} task={task} onChanged={() => {}} onCancel={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "More" }))
    const menu = screen.getByRole("menu")
    expect(within(menu).getByRole("menuitem", { name: "Cancel task" })).toBeTruthy()
    expect(within(menu).getByRole("menuitem", { name: "Archive" })).toBeTruthy()
    expect(within(menu).queryByRole("menuitem", { name: /Duplicate/ })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull()
    expect(screen.getByRole("textbox", { name: "Add a comment" })).toBeTruthy()
    const items = screen.getAllByTestId("task-comment")
    expect(items.map((li) => li.querySelector("p")?.textContent)).toEqual(["Sent the draft to Bruno", "Read clause 4"])
    expect(within(items[0]).getByText("Claude")).toBeTruthy()
    expect(within(items[1]).getByText("· edited")).toBeTruthy()
    // A long list scrolls inside; the dialog never grows past the screen.
    expect(items[0].parentElement!.className).toMatch(/max-h-\[40vh\]/)
    expect(items[0].parentElement!.className).toMatch(/overflow-y-auto/)
  })

  it("dialog star: before the title, whatever day the task is on", () => {
    const { unmount } = render(<TaskDialog {...base} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    const star = screen.getByTestId("dialog-star")
    const title = screen.getByRole("textbox", { name: "Title" })
    expect(star.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()
    render(<TaskDialog {...base} onSave={() => {}} task={makeTask({ scheduledDate: iso(addDaysTo(today, 2)) })} onChanged={() => {}} />)
    expect(screen.getByTestId("dialog-star")).toBeTruthy()
  })

  it("existing follow-up: the detail with lateness, nudge, follow-up task and Delivered", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null)
    const onToggle = vi.fn()
    render(<TaskDialog {...base} onSave={() => {}} task={followUp()} onChanged={() => {}} onToggleStatus={onToggle} />)
    await act(async () => {})
    expect(screen.getByTestId("follow-up-sub").textContent).toMatch(/Miguel Torres is to deliver it.*2 days late/)
    expect(screen.getByTestId("follow-up-history").textContent).toContain("Agreed in")

    fireEvent.click(screen.getByRole("button", { name: /Nudge on WhatsApp/ }))
    expect(open.mock.calls[0][0]).toMatch(/^https:\/\/wa\.me\/5511987654321\?text=Hi%20Miguel/)
    await act(async () => {})
    const nudge = fetchMock.mock.calls.find((c) => c[0] === "/api/tasks/f1/actions")
    expect(JSON.parse(nudge![1]!.body as string)).toMatchObject({ action: "nudge", channel: "whatsapp" })

    fireEvent.click(screen.getByRole("button", { name: /Delivered/ }))
    expect(onToggle).toHaveBeenCalledWith("f1", "NOT_DONE")
    open.mockRestore()
  })
})

describe("Review overdue (TSK-11)", () => {
  it("splits mine and others, fills the rest with 'all to today' and applies once", async () => {
    const onApplied = vi.fn()
    const mine = makeTask({ scheduledDate: iso(addDaysTo(today, -1)), postponedCount: 3 })
    render(<ReviewOverdue open onClose={() => {}} tasks={[mine, followUp()]} onApplied={onApplied} today={today} />)
    expect(screen.getByRole("region", { name: "Mine" }).textContent).toContain("Review the contract")
    expect(screen.getByRole("region", { name: "Others" }).textContent).toContain("⏳ Miguel · 2d late")
    expect(screen.queryByText("✕")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "✓ Done" }))
    expect(screen.getByTestId("review-score").textContent).toBe("1 of 2 decided")
    fireEvent.click(screen.getByRole("button", { name: "→ All to today" }))
    expect(screen.getByTestId("review-score").textContent).toBe("2 of 2 decided")

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Apply" })) })
    const call = fetchMock.mock.calls.find((c) => c[0] === "/api/tasks/review")
    expect(JSON.parse(call![1]!.body as string).decisions).toEqual([
      { id: "t1", action: "done" },
      { id: "f1", action: "snooze", date: today },
    ])
    expect(onApplied).toHaveBeenCalledWith(2, 0)
  })
})
