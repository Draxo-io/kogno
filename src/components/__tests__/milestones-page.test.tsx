// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toastMock = vi.fn()
vi.mock("@/components/toaster", () => ({ toast: (t: unknown) => toastMock(t) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

import { MilestonesPage } from "../milestones/milestones-page"
import { MilestoneSuggestion } from "../notes/milestone-suggestion"
import { laneLayout } from "../milestones/milestone-lanes"

const data = (over: Record<string, unknown> = {}) => ({
  milestones: [
    { id: "s1", lineId: "l1", lineTitle: "Metformin", category: "HEALTH", kind: "START", date: "2024-03-01", datePrecision: "MONTH", title: "Started Metformin 10 mg", details: null, dose: "10 mg", evidence: null, project: null, restricted: true, createdVia: "MCP" },
    { id: "c1", lineId: "l1", lineTitle: "Metformin", category: "HEALTH", kind: "CHANGE", date: "2024-06-01", datePrecision: "MONTH", title: "Increased to 20 mg", details: null, dose: "20 mg", evidence: { type: "NOTE", ref: "n9", label: null }, project: null, restricted: true, createdVia: "APP" },
    { id: "w1", lineId: null, lineTitle: null, category: "WORK", kind: "SINGLE", date: "2019-09-01", datePrecision: "MONTH", title: "Founded Acme", details: null, dose: null, evidence: null, project: null, restricted: false, createdVia: "APP" },
  ],
  lines: [{ id: "l1", title: "Metformin", category: "HEALTH", kind: "MEDICATION", open: true, start: "2024-03-01", end: null, summary: "Metformin: since March 2024; 10 mg from March 2024, 20 mg from June 2024.", restricted: true }],
  hiddenRestricted: 0,
  birthDate: null,
  ...over,
})

let listResponse: unknown = data()
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/milestones" && init?.method === "POST") return new Response(JSON.stringify({ confirmation: "Saved in Milestones › Health: Metformin started at 10 mg, March 2024." }), { status: 201 })
  if (url === "/api/milestones") return new Response(JSON.stringify(listResponse))
  if (url.includes("/milestone-suggestion")) return new Response(JSON.stringify({ suggestion: { reason: "move", text: "Moved to Lyon — Mar 2024", source: "heuristic" } }))
  return new Response("{}")
})
const postBody = () => {
  const call = fetchMock.mock.calls.find(([u, i]) => u === "/api/milestones" && i?.method === "POST")
  return call ? JSON.parse(String(call[1]!.body)) : null
}

beforeEach(() => {
  listResponse = data()
  fetchMock.mockClear()
  toastMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  try { localStorage.clear() } catch { /* */ }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("Milestones page (TML-01)", () => {
  it("shows ongoing lines with their doses and the lanes", async () => {
    render(<MilestonesPage />)
    expect(await screen.findByText("Metformin: since March 2024; 10 mg from March 2024, 20 mg from June 2024.")).toBeTruthy()
    const lanes = screen.getByTestId("milestone-lanes")
    expect(within(lanes).getByTestId("lane-HEALTH").textContent).toContain("Metformin")
    expect(within(lanes).getByTestId("lane-WORK").textContent).toContain("Founded Acme")
  })

  it("quick add: one line, a live preview, Enter saves and confirms", async () => {
    render(<MilestonesPage />)
    await screen.findByTestId("milestone-lanes")
    const input = screen.getByLabelText("New milestone")
    fireEvent.change(input, { target: { value: "Started Metformin 10 mg — Mar 2024" } })
    const preview = screen.getByTestId("quick-add-preview")
    expect(preview.textContent).toContain("Start")
    expect(preview.textContent).toContain("10 mg")
    expect(preview.textContent).toContain("Mar 2024")
    expect((within(preview).getByLabelText("Area") as HTMLSelectElement).value).toBe("HEALTH")
    fireEvent.submit(input.closest("form")!)
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith({ message: "Saved in Milestones › Health: Metformin started at 10 mg, March 2024." }))
    expect(postBody()).toMatchObject({ text: "Started Metformin 10 mg — Mar 2024" })
  })

  it("the area chosen by hand is sent", async () => {
    render(<MilestonesPage />)
    await screen.findByTestId("milestone-lanes")
    fireEvent.change(screen.getByLabelText("New milestone"), { target: { value: "Trip to Japan 2018" } })
    fireEvent.change(within(screen.getByTestId("quick-add-preview")).getByLabelText("Area"), { target: { value: "FAMILY" } })
    fireEvent.click(screen.getByLabelText("Save milestone"))
    await waitFor(() => expect(postBody()).toMatchObject({ text: "Trip to Japan 2018", category: "FAMILY" }))
  })

  it("septenniums: without a birth date, a prompt to Settings → Account", async () => {
    render(<MilestonesPage />)
    await screen.findByTestId("milestone-lanes")
    fireEvent.click(screen.getByRole("tab", { name: "Septenniums" }))
    const prompt = screen.getByTestId("septenniums-no-birth")
    expect(prompt.querySelector("a")?.getAttribute("href")).toBe("/settings#account")
  })

  it("septenniums with a birth date: seven-year blocks with their milestones", async () => {
    listResponse = data({ birthDate: "1990-05-10" })
    render(<MilestonesPage />)
    await screen.findByTestId("milestone-lanes")
    fireEvent.click(screen.getByRole("tab", { name: "Septenniums" }))
    const block = screen.getByRole("region", { name: "Ages 28 to 35" })
    expect(block.textContent).toContain("Founded Acme")
    expect(block.textContent).toContain("Started Metformin 10 mg")
  })

  it("selecting a line opens its card with the add-to-line field", async () => {
    render(<MilestonesPage />)
    fireEvent.click(await screen.findByText(/Metformin: since March 2024/))
    const card = screen.getByRole("region", { name: "Metformin" })
    expect(within(card).getAllByText(/10 mg|20 mg/).length).toBeGreaterThan(0)
    expect(within(card).getByLabelText("New milestone").getAttribute("placeholder")).toContain("Increased Metformin")
  })
})

describe("lane layout", () => {
  it("bars end today when open; overlapping singles stack", () => {
    const d = data()
    const l = laneLayout(d.milestones as never, d.lines as never, "2026-10-07", 96)
    const health = l.lanes.find((x) => x.category === "HEALTH")!
    expect(health.bars).toHaveLength(1)
    expect(health.bars[0].open).toBe(true)
    expect(health.bars[0].ticks).toHaveLength(1)
    expect(health.bars[0].to).toBeCloseTo(l.nowX)
    expect(l.startYear).toBe(2019)
  })
})

describe("Save as milestone? (TML-02)", () => {
  it("asks nothing when a note is only opened", async () => {
    render(<MilestoneSuggestion noteId="n0" version="v1" />)
    await new Promise((r) => setTimeout(r, 1700))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("offers the line after a save, never saves on its own, and Not now hides it", async () => {
    const { rerender } = render(<MilestoneSuggestion noteId="n1" version="v1" />)
    rerender(<MilestoneSuggestion noteId="n1" version="v2" />)
    const card = await screen.findByTestId("milestone-suggestion", {}, { timeout: 3000 })
    expect((within(card).getByLabelText("New milestone") as HTMLInputElement).value).toBe("Moved to Lyon — Mar 2024")
    expect(postBody()).toBeNull()
    fireEvent.click(within(card).getByLabelText("Not now"))
    expect(screen.queryByTestId("milestone-suggestion")).toBeNull()
    expect(localStorage.getItem("kogno:milestone-suggestion-dismissed:n1")).toBe("1")
  })

  it("saving sends the note as evidence", async () => {
    const { rerender } = render(<MilestoneSuggestion noteId="n2" version="v1" />)
    rerender(<MilestoneSuggestion noteId="n2" version="v2" />)
    const card = await screen.findByTestId("milestone-suggestion", {}, { timeout: 3000 })
    fireEvent.click(within(card).getByLabelText("Save milestone"))
    await waitFor(() => expect(postBody()).toMatchObject({ text: "Moved to Lyon — Mar 2024", evidence: { type: "NOTE", ref: "n2" } }))
  })

  it("drafts (agendas) get no suggestion", async () => {
    const { rerender } = render(<MilestoneSuggestion noteId="n3" version="v1" disabled />)
    rerender(<MilestoneSuggestion noteId="n3" version="v2" disabled />)
    await new Promise((r) => setTimeout(r, 1700))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
