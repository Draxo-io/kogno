// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

import { TaskDialog } from "../tasks/task-dialog"
import { ReviewOverdue, overdueTasks, remainingChoices } from "../tasks/review-overdue"
import { addDaysTo, localDayString } from "@/lib/follow-ups"
import type { TaskWithRelations } from "@/types/task"

const today = localDayString()
const iso = (day: string) => `${day}T00:00:00.000Z`

function makeTask(extra: Partial<TaskWithRelations> = {}): TaskWithRelations {
  return {
    id: "t1", title: "Review the contract", description: null, status: "NOT_DONE", progress: 0, priority: "NONE",
    dueDate: null, scheduledDate: iso(addDaysTo(today, -1)), completedAt: null, routineId: null, noteId: null, archivedAt: null,
    createdAt: iso(today), updatedAt: iso(today), projects: [], people: [], routine: null, workedCount: 0, postponedCount: 0,
    ...extra,
  }
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  void url; void init
  return new Response("{}")
})

beforeEach(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response("[]"))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Review overdue (fix 2)", () => {
  it("after a partial failure, a second Apply resends only the failed decisions", async () => {
    const a = makeTask({ id: "a", title: "Task A" })
    const b = makeTask({ id: "b", title: "Task B" })
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/tasks/review") return new Response(JSON.stringify({ applied: 1, results: [{ id: "a", ok: true }, { id: "b", ok: false, error: "x" }] }))
      return new Response("[]")
    })
    const onApplied = vi.fn()
    render(<ReviewOverdue open onClose={() => {}} tasks={[a, b]} onApplied={onApplied} today={today} />)

    for (const btn of screen.getAllByRole("button", { name: "✓ Done" })) fireEvent.click(btn)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Apply" })) })
    expect(onApplied).toHaveBeenCalledWith(1, 1)
    expect(screen.getByRole("alert").textContent).toMatch(/1 could not be applied/)

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Apply" })) })
    const calls = fetchMock.mock.calls.filter((c) => c[0] === "/api/tasks/review")
    expect(calls).toHaveLength(2)
    expect(JSON.parse(calls[1][1]!.body as string).decisions).toEqual([{ id: "b", action: "done" }])
  })

  it("remainingChoices drops the ids that succeeded", () => {
    const left = remainingChoices(new Map([["a", 1], ["b", 2]]), [{ id: "a", ok: true }, { id: "b", ok: false }])
    expect([...left.keys()]).toEqual(["b"])
  })

  it("overdueTasks follows the board's date mode", () => {
    const t = makeTask({ scheduledDate: iso(addDaysTo(today, 2)), dueDate: iso(addDaysTo(today, -1)) })
    expect(overdueTasks([t], today, "scheduledDate")).toHaveLength(0)
    expect(overdueTasks([t], today, "dueDate")).toHaveLength(1)
  })
})

describe("New task: a failed create keeps the dialog usable (fix 4)", () => {
  it("re-enables Create and shows an error toast when onSave reports a failure", async () => {
    const toasts: string[] = []
    const onToast = (e: Event) => toasts.push((e as CustomEvent<{ message: string }>).detail.message)
    window.addEventListener("kogno:toast", onToast)
    const onSave = vi.fn(async () => ({ ok: false as const, error: "Title is required" }))
    render(<TaskDialog open onClose={() => {}} onSave={onSave} projects={[]} people={[]} />)

    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Call Ana" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create task" })) })

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(toasts).toEqual(["Title is required"])
    const create = screen.getByRole("button", { name: "Create task" })
    expect(create.hasAttribute("disabled")).toBe(false)
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLTextAreaElement).value).toBe("Call Ana")

    // A retry goes through again (the double-submit guard was released).
    await act(async () => { fireEvent.click(create) })
    expect(onSave).toHaveBeenCalledTimes(2)
    window.removeEventListener("kogno:toast", onToast)
  })
})
