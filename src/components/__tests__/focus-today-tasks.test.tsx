// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }))
vi.mock("@/hooks/use-projects", () => ({ useProjects: () => [] }))
import { FocusToday } from "@/components/focus/focus-today"

const task = (id: string, o = {}) => ({ id, title: id, project: null, routine: false, starred: false, due: null, deadline: null, urgent: false, ...o })
const block = (id: string, name: string, todayTasks: unknown[], o = {}) => ({
  id, project: { id: `p-${id}`, name }, href: "/focus", kind: "FOCUS", mode: "HOURS", status: "PLANNED", running: false, runningSince: null, workedSeconds: 0,
  plannedMinutes: 60, targetMinutes: 60, extraMinutes: 0, todayTasks, overdue: { count: 0, urgent: false }, ...o,
})
let blocks: unknown[]
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/focus/not-today") return new Response(JSON.stringify(JSON.parse(String(init?.body)).undo ? { day: "x" } : { to: "2027-01-04", moved: 1, urgent: 1, undo: { at: "t1" } }))
  if (url.startsWith("/api/focus")) return new Response(JSON.stringify({ blocks, focus: [], reviewsDue: [], weekPlanned: true }))
  return new Response("{}")
})
beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  blocks = [
    block("a", "Empreendedorismo", [task("Radar"), task("Lote", { routine: true })]),
    block("b", "Jurídico", [task("Relatório", { urgent: true, deadline: "last", due: "2026-12-30" }), task("Nuno")]),
  ]
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("Focus today: what can't wait (TDY-02)", () => {
  it("the focus with a deadline comes first with that task in sight; the rest is folded under Can wait", async () => {
    const onTasks = vi.fn()
    render(<FocusToday onTasks={onTasks} />)
    const must = await screen.findByTestId("focus-group-must")
    expect(must.textContent).toContain("Jurídico")
    expect(within(must).getAllByTestId("focus-task")).toHaveLength(1)
    expect(must.textContent).toContain("due Wed 30 Dec, no focus before then")
    expect(within(must).getByTestId("focus-more").textContent).toBe("1 more task for today, can wait")
    const wait = screen.getByTestId("focus-group-wait")
    expect(wait.textContent).toContain("Can wait: no deadline or star today")
    expect(within(wait).queryAllByTestId("focus-task")).toHaveLength(0)
    fireEvent.click(within(wait).getByTestId("focus-more"))
    expect(within(wait).getAllByTestId("focus-task")).toHaveLength(2)
    expect(onTasks).toHaveBeenLastCalledWith(["Radar", "Lote", "Relatório", "Nuno"])
  })

  it("a task can be ticked, opened and starred from the row", async () => {
    const onToggle = vi.fn(), onOpen = vi.fn()
    render(<FocusToday onToggleTask={onToggle} onOpenTask={onOpen} />)
    fireEvent.click(await screen.findByText("Relatório"))
    expect(onOpen).toHaveBeenCalledWith("Relatório")
    fireEvent.click(screen.getByRole("button", { name: "Mark as important: Relatório" }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === "/api/tasks/Relatório/actions")).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: "Mark as done: Relatório" }))
    expect(onToggle).toHaveBeenCalledWith("Relatório", "Relatório")
  })

  it("Not today says where it went and can be undone; a focus with time on it doesn't offer it", async () => {
    blocks[0] = block("a", "Empreendedorismo", [], { workedSeconds: 600 })
    render(<FocusToday />)
    const button = await screen.findByTestId("quota-not-today")
    fireEvent.click(button)
    const moved = await screen.findByTestId("focus-moved")
    expect(moved.textContent).toContain("Jurídico moved to Mon 4 Jan, with 1 task.")
    expect(moved.textContent).toContain("1 urgent task keeps its day.")
    fireEvent.click(within(moved).getByRole("button", { name: "Undo" }))
    await waitFor(() => expect(screen.queryByTestId("focus-moved")).toBeNull())
  })

  it("rows keep their place after Start, Done and Not today, so a second click never reaches another project", async () => {
    blocks = [block("a", "Finanças", []), block("b", "Formação", []), block("c", "Imóveis", [])]
    render(<FocusToday />)
    const names = () => screen.getAllByTestId(/^focus-block-row$|^focus-moved$/).map((r) => r.textContent!.match(/Finanças|Formação|Imóveis/)![0])
    await screen.findAllByTestId("focus-block-row")
    blocks[2] = block("c", "Imóveis", [], { running: true, status: "ACTIVE", runningSince: new Date().toISOString() })
    fireEvent.click(screen.getAllByTestId("quota-start")[2])
    await screen.findByTestId("quota-pause")
    expect(names()).toEqual(["Finanças", "Formação", "Imóveis"])
    blocks[0] = block("a", "Finanças", [], { status: "DONE", workedSeconds: 600 })
    window.dispatchEvent(new Event("kogno:focus-changed"))
    await waitFor(() => expect(screen.getAllByTestId("focus-block-actions")).toHaveLength(2))
    expect(names()).toEqual(["Finanças", "Formação", "Imóveis"])
    blocks.splice(1, 1)
    fireEvent.click(screen.getByTestId("quota-not-today"))
    await screen.findByTestId("focus-moved")
    await waitFor(() => expect(names()).toEqual(["Finanças", "Formação", "Imóveis"]))
  })

  it("starting one while another runs says which was paused and offers the way back", async () => {
    blocks = [block("a", "Imóveis", [], { running: true, status: "ACTIVE", runningSince: new Date().toISOString() }), block("b", "Formação", [])]
    const heard: { message: string; actions?: { label: string; onClick: () => void }[] }[] = []
    const onToast = (e: Event) => heard.push((e as CustomEvent).detail)
    window.addEventListener("kogno:toast", onToast)
    render(<FocusToday />)
    fireEvent.click(await screen.findByTestId("quota-start"))
    await waitFor(() => expect(heard).toHaveLength(1))
    expect(heard[0].message).toBe("Formação started, Imóveis paused")
    heard[0].actions![0].onClick()
    const sent = () => fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").map(([u, i]) => [u, JSON.parse(String(i!.body)).action])
    await waitFor(() => expect(sent()).toEqual([["/api/focus/b", "start"], ["/api/focus/b", "set_worked"], ["/api/focus/a", "start"]]))
    window.removeEventListener("kogno:toast", onToast)
  })

  it("when the focus can't be read, Today is told so (it then lists every task)", async () => {
    fetchMock.mockImplementationOnce(async () => new Response("{}", { status: 500 }))
    const onTasks = vi.fn()
    render(<FocusToday onTasks={onTasks} />)
    await waitFor(() => expect(onTasks).toHaveBeenCalledWith(null))
  })
})
