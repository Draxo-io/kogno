// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const push = vi.fn()
const redirect = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/today",
  redirect: (url: string) => redirect(url),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock("@/components/toaster", () => ({ toast: vi.fn() }))
vi.mock("@/app/actions/waitlist", () => ({ joinWaitlistAction: vi.fn() }))
vi.mock("@/lib/session", () => ({ getOptionalSession: async () => null }))

import Home from "@/app/page"
import { TodayView, homeScheduleGroups } from "../today/today-view"
import { OPEN_QUICK_CAPTURE_EVENT } from "../quick-capture"
import { todayTasks, isTodayTask } from "@/lib/today-tasks"
import { addDaysTo, localDayString } from "@/lib/follow-ups"
import type { TaskWithRelations } from "@/types/task"

const today = localDayString()
const iso = (day: string) => `${day}T00:00:00.000Z`

function task(extra: Partial<TaskWithRelations> = {}): TaskWithRelations {
  return {
    id: "t1", title: "Task", description: null, status: "NOT_DONE", progress: 0, priority: "NONE",
    dueDate: null, scheduledDate: iso(today), completedAt: null, routineId: null, noteId: null, archivedAt: null,
    createdAt: iso(today), updatedAt: iso(today), projects: [], people: [], routine: null, workedCount: 0, postponedCount: 0,
    ...extra,
  } as TaskWithRelations
}

const meeting = (over: Record<string, unknown> = {}) => ({
  eventId: "ev1", seriesId: null, title: "Weekly", start: "2030-01-01T10:00:00Z", end: "2030-01-01T10:45:00Z",
  date: today, time: "10:00", endTime: "10:45", locationType: null, locationValue: null, locationLink: null, status: "upcoming", hasGuests: true,
  matchedPeople: [], unmatchedAttendees: [], suggestedProjects: [], inheritedFromNoteId: null, routedProjectIds: [], driveFiles: [], existingNoteId: null,
  durationMin: 45, agenda: { state: "none", noteId: null, points: 0 }, lastOccurrence: null, project: null, seriesLevel: null,
  ...over,
})

let tasks: TaskWithRelations[] = []
let home: unknown = {}
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
  if (url.startsWith("/api/tasks?until=")) return new Response(JSON.stringify(tasks))
  if (url === "/api/calendar/home") return new Response(JSON.stringify(home))
  return new Response("{}")
})

beforeEach(() => {
  fetchMock.mockClear(); push.mockClear(); redirect.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  try { sessionStorage.setItem("kogno_generate_all_last", String(Date.now())) } catch { /* ignore */ }
  tasks = []
  home = { recent: [], upcoming: [], today }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("landing (HOME-01)", () => {
  it("/ redirects to /today", async () => {
    try { await Home() } catch { /* redirect throws in Next */ }
    expect(redirect).toHaveBeenCalledWith("/today")
  })
})

describe("today's tasks: the Kanban's rules", () => {
  const yesterday = addDaysTo(today, -1)
  const tomorrow = addDaysTo(today, 1)
  it("today and overdue (scheduled, else due); follow-ups only once overdue; never done or future", () => {
    expect(isTodayTask(task(), today)).toBe(true)
    expect(isTodayTask(task({ scheduledDate: iso(yesterday) }), today)).toBe(true)
    expect(isTodayTask(task({ scheduledDate: null, dueDate: iso(yesterday) }), today)).toBe(true)
    expect(isTodayTask(task({ scheduledDate: iso(tomorrow), dueDate: iso(yesterday) }), today)).toBe(false) // board day = scheduled
    expect(isTodayTask(task({ scheduledDate: null }), today)).toBe(false) // inbox
    expect(isTodayTask(task({ status: "DONE" }), today)).toBe(false)
    expect(isTodayTask(task({ assigneePersonId: "p1" }), today)).toBe(false) // a follow-up of today: not yet
    expect(isTodayTask(task({ assigneePersonId: "p1", scheduledDate: iso(yesterday) }), today)).toBe(true)
  })

  it("starred first, then overdue (oldest first), then the rest; counts today and overdue", () => {
    const list = todayTasks([
      task({ id: "plain" }),
      task({ id: "late1", scheduledDate: iso(yesterday) }),
      task({ id: "late4", scheduledDate: iso(addDaysTo(today, -4)) }),
      task({ id: "star", starredOn: iso(today) }),
      task({ id: "fu", assigneePersonId: "p1", scheduledDate: iso(addDaysTo(today, -2)) }),
      task({ id: "future", scheduledDate: iso(tomorrow) }),
    ], today)
    expect(list.tasks.map((t) => t.id)).toEqual(["star", "late4", "fu", "late1", "plain"])
    expect(list).toMatchObject({ today: 2, overdue: 3 })
  })
})

describe("Today page", () => {
  it("asks only today's tasks and the home meetings, and lists the tasks", async () => {
    tasks = [task({ id: "a", title: "Plan" }), task({ id: "b", title: "Late one", scheduledDate: iso(addDaysTo(today, -3)) }), task({ id: "c", title: "Next week", scheduledDate: iso(addDaysTo(today, 6)) })]
    render(<TodayView />)
    const card = await screen.findByTestId("today-tasks")
    await waitFor(() => expect(within(card).getAllByTestId("task-card")).toHaveLength(2))
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual(expect.arrayContaining([`/api/tasks?until=${addDaysTo(today, 5)}`, "/api/calendar/home"]))
    expect(within(card).getByTestId("today-tasks-title").textContent).toBe("Tasks · 1 today · 1 overdue")
    expect(within(card).getAllByTestId("task-card")[0].textContent).toContain("Late one")
    expect(within(card).getByRole("button", { name: "Review overdue →" })).toBeTruthy()
    expect(within(card).getByRole("link", { name: "All tasks →" }).getAttribute("href")).toBe("/tasks")
  })

  it("meetings: Recent, the now line, Next with the agenda highlight; All meetings goes to Notes", async () => {
    home = {
      today,
      recent: [meeting({ eventId: "r1", title: "Done one", status: "ended", agenda: { state: "notes", noteId: "n1", points: 0 } })],
      upcoming: [meeting({ eventId: "u1", title: "Reunião Norte", agenda: { state: "agenda", noteId: "n2", points: 4, preview: ["Orçamento", "Certidão"] } })],
    }
    render(<TodayView />)
    const list = await screen.findByTestId("today-meetings-list")
    const rows = within(list).getAllByTestId("meeting-row")
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("Done one"), expect.stringContaining("Reunião Norte")])
    const line = within(list).getByTestId("meetings-now-line")
    expect(rows[0].compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(line.compareDocumentPosition(rows[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(rows[1].hasAttribute("data-agenda")).toBe(true)
    expect(within(rows[1]).getByRole("button", { name: /Continue agenda · 4 points/ })).toBeTruthy()
    expect(within(rows[1]).getByTestId("agenda-preview").textContent).toBe("Orçamento · Certidão")
    expect(within(rows[0]).queryByRole("button", { name: /Hide options/ })).toBeNull()
    expect(screen.getByRole("link", { name: "All meetings →" }).getAttribute("href")).toBe("/notes")
    // Phones: the next meeting of today on top, and the schedule blocks.
    expect(screen.getByTestId("today-next-meeting").textContent).toContain("Reunião Norte")
    expect(within(screen.getByTestId("today-meetings-schedule")).getAllByTestId("schedule-block")).toHaveLength(2)
  })

  it("+ Task opens the quick capture; the phone's + offers Task, Minutes and Agenda", async () => {
    const onOpen = vi.fn()
    window.addEventListener(OPEN_QUICK_CAPTURE_EVENT, onOpen)
    render(<TodayView />)
    await screen.findByTestId("today-tasks")
    fireEvent.click(screen.getByRole("button", { name: "Task" }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Create" }))
    const menu = screen.getByTestId("today-fab-menu")
    expect(within(menu).getAllByRole("button").map((b) => b.textContent)).toEqual(["+ Task", "+ Minutes", "+ Agenda"])
    await act(async () => { fireEvent.click(within(menu).getByRole("button", { name: "+ Task" })) })
    expect(onOpen).toHaveBeenCalledTimes(2)
    window.removeEventListener(OPEN_QUICK_CAPTURE_EVENT, onOpen)
  })

  it("groups the phone's schedule by day (a running all-day event counts for today)", () => {
    const groups = homeScheduleGroups([
      meeting({ eventId: "a", date: addDaysTo(today, -2), status: "ended" }) as never,
      meeting({ eventId: "b", date: addDaysTo(today, -1), allDay: true, status: "in_progress" }) as never,
      meeting({ eventId: "c" }) as never,
    ], today)
    expect(groups.map((g) => [g.date, g.meetings.map((m) => m.eventId)])).toEqual([[addDaysTo(today, -2), ["a"]], [today, ["b", "c"]]])
  })
})

describe("Get started card (L12)", () => {
  const onboarding = { steps: [{ id: "claude", done: false }, { id: "note", done: true }, { id: "agenda", done: false }], complete: false, connectorUrl: "https://kogno.example/mcp" }
  afterEach(() => { try { localStorage.clear() } catch { /* jsdom */ } })

  it("shows the steps left with the connector URL, and Hide keeps it hidden", async () => {
    fetchMock.mockImplementation(async (url) => new Response(JSON.stringify(url === "/api/onboarding" ? onboarding : url === "/api/calendar/home" ? home : url.startsWith("/api/tasks") ? tasks : {})))
    const { unmount } = render(<TodayView />)
    const card = await screen.findByTestId("onboarding-card")
    expect(within(card).getByText("Get started · 1 of 3")).toBeTruthy()
    expect(within(card).getByText("https://kogno.example/mcp")).toBeTruthy()
    expect(within(card).getByTestId("onboarding-step-note").getAttribute("data-done")).toBe("true")
    expect(within(card).getByRole("button", { name: "New agenda" })).toBeTruthy()
    fireEvent.click(within(card).getByRole("button", { name: "Hide getting started" }))
    expect(screen.queryByTestId("onboarding-card")).toBeNull()
    unmount()
    render(<TodayView />)
    await screen.findByTestId("today-tasks")
    expect(screen.queryByTestId("onboarding-card")).toBeNull()
  })

  it("stays away when every step is done", async () => {
    fetchMock.mockImplementation(async (url) => new Response(JSON.stringify(url === "/api/onboarding" ? { ...onboarding, complete: true } : url === "/api/calendar/home" ? home : url.startsWith("/api/tasks") ? tasks : {})))
    render(<TodayView />)
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === "/api/onboarding")).toBe(true))
    expect(screen.queryByTestId("onboarding-card")).toBeNull()
  })
})

describe("plan band (TDY-01)", () => {
  it("shows the overdue and the next days; a shortcut postpones through the review", async () => {
    const late = task({ id: "late", title: "Responder ao pedido de dados", scheduledDate: iso(addDaysTo(today, -4)) })
    const later = task({ id: "later", title: "Planear a semana", scheduledDate: iso(addDaysTo(today, 3)) })
    tasks = [late, later, task({ id: "now", title: "Rotina Financeira" })]
    fetchMock.mockImplementation(async (url) => {
      if (url.startsWith("/api/tasks?until=")) return new Response(JSON.stringify(tasks))
      if (url === "/api/calendar/home") return new Response(JSON.stringify(home))
      if (url === "/api/tasks/review") return new Response(JSON.stringify({ applied: 1, results: [{ id: "late", ok: true }] }))
      return new Response("{}")
    })
    render(<TodayView />)
    const band = await screen.findByTestId("plan-band")
    const board = within(band).getByTestId("plan-board")
    expect(within(board).getAllByTestId("plan-day")).toHaveLength(6)
    expect(within(board).getByTestId("plan-overdue").textContent).toContain("Responder ao pedido de dados")
    expect(board.textContent).toContain("Planear a semana")
    // The today list keeps only today's and overdue tasks, not the next days.
    expect(within(screen.getByTestId("today-tasks")).queryByText("Planear a semana")).toBeNull()
    fireEvent.click(within(board).getAllByTestId("plan-shortcut").find((b) => b.textContent === "Tomorrow")!)
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === "/api/tasks/review")).toBe(true))
    const [, init] = fetchMock.mock.calls.find(([u]) => u === "/api/tasks/review")!
    expect(JSON.parse(String(init?.body)).decisions).toEqual([{ id: "late", action: "postpone", date: addDaysTo(today, 1) }])
  })

  it("with nothing overdue, one line that opens the board", async () => {
    tasks = [task({ id: "now", title: "Rotina Financeira" })]
    render(<TodayView />)
    const clear = await screen.findByTestId("plan-clear")
    expect(screen.queryByTestId("plan-band")).toBeNull()
    fireEvent.click(within(clear).getByText("Plan the week →"))
    const band = await screen.findByTestId("plan-band")
    // No overdue column: just the six days.
    expect(within(band).queryByTestId("plan-overdue")).toBeNull()
    expect(within(band).getAllByTestId("plan-day")).toHaveLength(6)
    expect(within(band).getAllByTestId("plan-day-card")[0].textContent).toBe("Rotina Financeira")
  })
})
