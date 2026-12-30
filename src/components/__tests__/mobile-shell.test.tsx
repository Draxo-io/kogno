// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"

// ── Next.js mocks ───────────────────────────────────────────────────────────
const push = vi.fn()
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}))

import { BottomNav } from "../bottom-nav"
import { QuickCapture, TASKS_CHANGED_EVENT } from "../quick-capture"
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog"
import { buildDayChips, DayChips, OverdueStrip } from "../tasks/kanban-mobile"
import type { KanbanColumn, TaskWithRelations } from "@/types/task"

// ── matchMedia: narrow (phone) or wide (desktop) ────────────────────────────
function setViewport(width: number) {
  window.matchMedia = ((query: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity)
    return {
      matches: width <= max,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList
  }) as typeof window.matchMedia
}

beforeEach(() => {
  setViewport(375)
  push.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("BottomNav (MOB-01)", () => {
  it("shows Today · Tasks · Notes · People · More, in that order (HOME-01)", () => {
    render(<BottomNav onSignOut={async () => {}} />)
    const nav = screen.getByRole("navigation", { name: "Main" })
    const labels = within(nav).getAllByRole("link").map((a) => a.textContent)
    expect(labels).toEqual(["Today", "Tasks", "Notes", "People"])
    expect(within(nav).getByRole("button", { name: "More" })).toBeTruthy()
    expect(within(nav).getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page")
  })

  it("More opens a sheet with Projects, Routines, Tracks, Milestones, Settings, Export and Sign out", async () => {
    const onSignOut = vi.fn(async () => {})
    render(<BottomNav onSignOut={onSignOut} />)
    fireEvent.click(screen.getByRole("button", { name: "More" }))
    const more = await screen.findByRole("navigation", { name: "More" })

    const links = within(more).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])
    expect(links).toEqual([
      ["Projects", "/projects"],
      ["Routines", "/routines"],
      ["Tracks", "/tracks"],
      ["Goals", "/goals"],
      ["Focus", "/focus"],
      ["Milestones", "/milestones"],
      // SET-01: one Settings page with sections
      ["Settings", "/settings"],
      ["Export", "/api/export"],
    ])

    const popup = more.closest("[data-slot=dialog-content]")!
    expect(popup.getAttribute("data-variant")).toBe("sheet")

    await act(async () => { fireEvent.click(within(more).getByRole("button", { name: "Sign out" })) })
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })
})

describe("Dialog primitive → bottom sheet", () => {
  const renderDialog = () =>
    render(
      <Dialog open>
        <DialogContent className="max-w-md">
          <DialogTitle>Example</DialogTitle>
          <p>Body</p>
        </DialogContent>
      </Dialog>,
    )

  it("renders as a bottom sheet under 768px", () => {
    setViewport(375)
    renderDialog()
    const popup = document.querySelector("[data-slot=dialog-content]")!
    expect(popup.getAttribute("data-variant")).toBe("sheet")
    const cls = popup.className
    for (const c of ["bottom-0", "top-auto", "rounded-t-2xl", "max-h-[92vh]", "overflow-y-auto", "max-w-none"]) {
      expect(cls).toContain(c)
    }
    // The caller's desktop width and the centring are overridden.
    expect(cls).not.toMatch(/(^|\s)max-w-md(\s|$)/)
    expect(cls).not.toMatch(/(^|\s)top-1\/2(\s|$)/)
    expect(document.querySelector("[data-slot=dialog-grab-handle]")).toBeTruthy()
  })

  it("stays a centred dialog on desktop", () => {
    setViewport(1280)
    renderDialog()
    const popup = document.querySelector("[data-slot=dialog-content]")!
    expect(popup.getAttribute("data-variant")).toBe("dialog")
    expect(popup.className).toContain("top-1/2")
    expect(popup.className).toContain("max-w-md")
    expect(popup.className).not.toContain("rounded-t-2xl")
    expect(document.querySelector("[data-slot=dialog-grab-handle]")).toBeNull()
  })
})

describe("QuickCapture (+ sheet)", () => {
  // The sheet loads projects and people for #project / @person on open.
  const lookups = (url: string) =>
    url === "/api/people" ? [{ id: "p2", name: "Miguel Torres" }]
    : url === "/api/projects" ? [{ id: "pr1", name: "Taxes" }]
    : null
  const writes = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter((c) => !lookups(c[0] as string)) as unknown as [string, RequestInit][]

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(lookups(url) ?? {}))))
  })

  const open = async () => {
    render(<QuickCapture />)
    fireEvent.click(screen.getByRole("button", { name: "Quick capture" }))
    return screen.findByRole("radiogroup", { name: "What to capture" })
  }

  it("offers Task | Follow-up | Note, Task selected first", async () => {
    const group = await open()
    const radios = within(group).getAllByRole("radio")
    expect(radios.map((r) => r.textContent)).toEqual(["Task", "⏳ Follow-up", "Note"])
    expect(radios[0].getAttribute("aria-checked")).toBe("true")
  })

  it("Task creates through POST /api/tasks once, even on a double submit", async () => {
    let resolve!: (r: Response) => void
    const fetchMock = vi.fn((url: string) => {
      const data = lookups(url)
      return data ? Promise.resolve(new Response(JSON.stringify(data))) : new Promise<Response>((r) => { resolve = r })
    })
    vi.stubGlobal("fetch", fetchMock)
    const changed = vi.fn()
    window.addEventListener(TASKS_CHANGED_EVENT, changed)

    await open()
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Call the accountant" } })
    const save = screen.getByRole("button", { name: "Save" })
    fireEvent.click(save)
    fireEvent.click(save)
    expect(writes(fetchMock)).toHaveLength(1)
    const [url, init] = writes(fetchMock)[0]
    expect(url).toBe("/api/tasks")
    expect(JSON.parse(init.body as string)).toEqual({ title: "Call the accountant" })

    await act(async () => { resolve(new Response(JSON.stringify({ id: "t1" }), { status: 201 })) })
    expect(changed).toHaveBeenCalledTimes(1)
    window.removeEventListener(TASKS_CHANGED_EVENT, changed)
  })

  it("Follow-up creates a follow-up for the @person, with the parsed date as their deadline (spec 2.1b)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 9, 5, 9)) // Mon 5 Oct 2026
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(lookups(url) ?? {}), { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    const group = await open()
    fireEvent.click(within(group).getByRole("radio", { name: /Follow-up/ }))
    await act(async () => {})
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "@Miguel send the certificate wednesday" } })
    expect(screen.getByTestId("parse-preview").textContent).toContain("follow-up · Miguel Torres")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })) })
    const [url, init] = writes(fetchMock)[0]
    expect(url).toBe("/api/tasks")
    expect(JSON.parse(init.body as string)).toMatchObject({ title: "send the certificate", assigneePersonId: "p2", dueDate: "2026-10-07" })
    vi.useRealTimers()
  })

  it("Follow-up without a person asks who delivers it", async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(lookups(url) ?? {}), { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    const group = await open()
    fireEvent.click(within(group).getByRole("radio", { name: /Follow-up/ }))
    await act(async () => {})
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "someone sends the certificate" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })) })
    expect(writes(fetchMock)).toHaveLength(0)
    expect(screen.getByRole("alert").textContent).toMatch(/@name/)
  })

  it("Note creates through POST /api/notes and opens it", async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(lookups(url) ?? { id: "n1" }), { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    const group = await open()
    fireEvent.click(within(group).getByRole("radio", { name: "Note" }))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Weekly sync" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })) })
    const [url, init] = writes(fetchMock)[0]
    expect(url).toBe("/api/notes")
    expect(JSON.parse(init.body as string)).toMatchObject({ title: "Weekly sync", isDraft: false })
    expect(push).toHaveBeenCalledWith("/notes/n1?new=1")
  })
})

describe("Phone Kanban: day chips and overdue strip", () => {
  const task = (id: string, status: "DONE" | "NOT_DONE" = "NOT_DONE") => ({ id, status }) as TaskWithRelations
  const col = (id: string, tasks: TaskWithRelations[], date: Date | null = null): KanbanColumn => ({ id, label: id, date, tasks })

  it("lists Overdue · Today · Tomorrow · next days, counting open tasks only", () => {
    const today = new Date(2026, 9, 5) // Mon 5 Oct 2026
    const days = [0, 1, 2].map((i) => col(`day-${i}`, i === 0 ? [task("a"), task("b", "DONE")] : [], new Date(2026, 9, 5 + i)))
    const chips = buildDayChips(col("overdue", [task("x"), task("y")]), days, col("inbox", []))
    expect(chips.map((c) => [c.label, c.count])).toEqual([
      ["Overdue", 2], ["Today", 1], ["Tomorrow", 0], [`Wed ${today.getDate() + 2}`, 0],
    ])
  })

  it("omits Overdue when nothing is overdue and selects a chip on click", () => {
    const chips = buildDayChips(col("overdue", [task("x", "DONE")]), [col("day-0", [], new Date())], col("inbox", []))
    expect(chips.map((c) => c.id)).toEqual(["day-0"])
    const onSelect = vi.fn()
    render(<DayChips chips={[...chips, { id: "day-1", label: "Tomorrow", count: 0, tone: "normal" }]} selected="day-0" onSelect={onSelect} />)
    expect(screen.getByRole("tab", { name: "Today" }).getAttribute("aria-selected")).toBe("true")
    fireEvent.click(screen.getByRole("tab", { name: "Tomorrow" }))
    expect(onSelect).toHaveBeenCalledWith("day-1")
  })

  it("shows 'N overdue · Review →' only when there are overdue tasks", () => {
    const onReview = vi.fn()
    const { rerender, container } = render(<OverdueStrip count={3} onReview={onReview} />)
    expect(screen.getByText("3 overdue")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Review/ }))
    expect(onReview).toHaveBeenCalled()
    rerender(<OverdueStrip count={0} onReview={onReview} />)
    expect(container.textContent).toBe("")
  })
})
