// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"

import { TaskDialog } from "../tasks/task-dialog"
import { localDayString, addDaysTo } from "@/lib/follow-ups"
import type { TaskWithRelations } from "@/types/task"

/**
 * TSK-16 — the state actions moved out of the footer into a "What now?" block
 * in the body, and the footer became Cancel (revert) / OK (just closes).
 */

const today = localDayString()
const iso = (day: string) => `${day}T00:00:00.000Z`

function makeTask(extra: Partial<TaskWithRelations> = {}): TaskWithRelations {
  return {
    id: "t1", title: "Review the contract", description: "Read clause 4", status: "NOT_DONE", progress: 0, priority: "NONE",
    dueDate: null, scheduledDate: iso(today), completedAt: null, routineId: null, noteId: null, archivedAt: null,
    createdAt: iso(today), updatedAt: iso(today),
    projects: [{ projectId: "pr1", project: { id: "pr1", name: "Registo" } }],
    people: [], routine: null, workedCount: 0, postponedCount: 0, ...extra,
  }
}

const miguel = { id: "p2", name: "Miguel Torres", threeLetterCode: "MIG", avatarUrl: null, email: "miguel@example.com", phone: "+55 11 98765-4321" }
const followUp = (extra: Partial<TaskWithRelations> = {}) => makeTask({
  id: "f1", title: "Send the certificate", assigneePersonId: "p2", assignee: miguel, people: [],
  dueDate: iso(addDaysTo(today, -2)), scheduledDate: iso(addDaysTo(today, -1)), nudgeCount: 0, ...extra,
})

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.startsWith("/api/tasks/f1/history")) return new Response(JSON.stringify({ events: [] }))
  if (url.includes("/actions")) return new Response(JSON.stringify(makeTask()))
  if (init?.method === "PATCH") return new Response(JSON.stringify(makeTask({ ...JSON.parse(init.body as string) })))
  return new Response("{}")
})

const patches = () => fetchMock.mock.calls.filter((c) => c[1]?.method === "PATCH")
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

beforeEach(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const base = { open: true, onClose: () => {}, projects: [{ id: "pr1", name: "Registo" }], people: [miguel] }

describe("Task dialog · What now? block (TSK-16)", () => {
  it("cancelling the task is offered in the What now? block, not only in the ⋯ menu", async () => {
    const onCancel = vi.fn()
    const onClose = vi.fn()
    render(<TaskDialog {...base} onClose={onClose} onSave={() => {}} task={makeTask()} onChanged={() => {}} onCancel={onCancel} />)
    const link = within(screen.getByTestId("what-now")).getByTestId("what-now-cancel-task")
    await act(async () => { fireEvent.click(link) })
    expect(onCancel).toHaveBeenCalledWith("t1")
    expect(onClose).toHaveBeenCalled()
  })

  it("without a cancel handler there is no cancel-task link", () => {
    render(<TaskDialog {...base} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    expect(screen.queryByTestId("what-now-cancel-task")).toBeNull()
  })

  it("the actions render in the body, and the footer has no Complete", () => {
    render(<TaskDialog {...base} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    const block = screen.getByTestId("what-now")
    expect(within(block).getByRole("button", { name: /Worked/ })).toBeTruthy()
    expect(within(block).getByRole("button", { name: /Postpone/ })).toBeTruthy()
    expect(within(block).getByRole("button", { name: /Complete/ })).toBeTruthy()

    // The footer is Cancel / OK only, and the block sits before it.
    const ok = screen.getByTestId("dialog-ok")
    const footer = ok.closest("div")!.parentElement!
    expect(within(footer).queryByRole("button", { name: /Complete/ })).toBeNull()
    expect(within(footer).queryByRole("button", { name: /Worked/ })).toBeNull()
    expect(block.compareDocumentPosition(ok) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId("dialog-cancel").textContent).toBe("Discard changes")
    expect(ok.textContent).toBe("OK")
    // Complete is tinted, never the solid footer-primary fill.
    expect(within(block).getByRole("button", { name: /Complete/ }).className).not.toMatch(/bg-\[var\(--brand\)\]/)
    expect(ok.className).toMatch(/bg-\[var\(--brand\)\]/)
  })

  it("Complete still completes the task and closes", () => {
    const onToggle = vi.fn()
    const onClose = vi.fn()
    render(<TaskDialog {...base} onClose={onClose} onSave={() => {}} task={makeTask()} onChanged={() => {}} onToggleStatus={onToggle} />)
    fireEvent.click(screen.getByRole("button", { name: /Complete/ }))
    expect(onToggle).toHaveBeenCalledWith("t1", "NOT_DONE")
    expect(onClose).toHaveBeenCalled()
  })

  it("Worked keeps its quick-dates popover", () => {
    render(<TaskDialog {...base} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /Worked/ }))
    expect(screen.getByText("Worked on it · continue on")).toBeTruthy()
  })
})

describe("Task dialog · Cancel reverts, OK closes (TSK-16)", () => {
  it("Cancel with no changes closes without a request", async () => {
    const onClose = vi.fn()
    render(<TaskDialog {...base} onClose={onClose} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    await act(async () => { fireEvent.click(screen.getByTestId("dialog-cancel")) })
    expect(patches()).toHaveLength(0)
    expect(onClose).toHaveBeenCalled()
  })

  it("Cancel after editing the title PATCHes the old value back and closes", async () => {
    const onClose = vi.fn()
    render(<TaskDialog {...base} onClose={onClose} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Something else" } })
    await act(async () => { fireEvent.click(screen.getByTestId("dialog-cancel")) })
    const revert = patches().at(-1)!
    expect(revert[0]).toBe("/api/tasks/t1")
    expect(bodyOf(revert)).toEqual({ title: "Review the contract" })
    expect(onClose).toHaveBeenCalled()
  })

  it("OK closes without reverting anything", async () => {
    const onClose = vi.fn()
    render(<TaskDialog {...base} onClose={onClose} onSave={() => {}} task={makeTask()} onChanged={() => {}} />)
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Kept title" } })
    await act(async () => { fireEvent.click(screen.getByTestId("dialog-ok")) })
    // OK flushes the pending edit (it saves), it never sends the old value back.
    expect(patches().map(bodyOf)).toEqual([{ title: "Kept title" }])
    expect(onClose).toHaveBeenCalled()
  })
})

describe("Follow-up dialog · same shape (TSK-16)", () => {
  it("What now? holds Delivered · Snooze · Nudge, and the footer is Cancel / OK", async () => {
    render(<TaskDialog {...base} onSave={() => {}} task={followUp()} onChanged={() => {}} />)
    await act(async () => {})
    const block = screen.getByTestId("what-now")
    expect(within(block).getByRole("button", { name: /Delivered/ })).toBeTruthy()
    expect(within(block).getByRole("button", { name: /Snooze/ })).toBeTruthy()
    expect(within(block).getByRole("button", { name: /Nudge on WhatsApp/ })).toBeTruthy()

    const ok = screen.getByTestId("dialog-ok")
    const footer = ok.closest("div")!.parentElement!
    expect(within(footer).queryByRole("button", { name: /Delivered/ })).toBeNull()
    expect(screen.getByTestId("dialog-cancel").textContent).toBe("Discard changes")
    // "Cancel follow-up" is the destructive one and lives in the ⋯ menu.
    fireEvent.click(screen.getByRole("button", { name: "More" }))
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Cancel follow-up" })).toBeTruthy()
  })

  it("Cancel with no changes closes without a request; after an edit it reverts", async () => {
    const onClose = vi.fn()
    render(<TaskDialog {...base} onClose={onClose} onSave={() => {}} task={followUp()} onChanged={() => {}} />)
    await act(async () => {})
    await act(async () => { fireEvent.click(screen.getByTestId("dialog-cancel")) })
    expect(patches()).toHaveLength(0)
    expect(onClose).toHaveBeenCalled()

    cleanup()
    render(<TaskDialog {...base} onSave={() => {}} task={followUp()} onChanged={() => {}} />)
    await act(async () => {})
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Chased twice" } })
    await act(async () => { fireEvent.click(screen.getByTestId("dialog-cancel")) })
    expect(bodyOf(patches().at(-1)!)).toEqual({ title: "Send the certificate" })
  })
})
