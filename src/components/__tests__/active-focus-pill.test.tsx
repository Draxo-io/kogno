// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const nav = vi.hoisted(() => ({ block: null as string | null }))
vi.mock("next/navigation", () => ({ useSearchParams: () => ({ get: (k: string) => (k === "block" ? nav.block : null) }) }))
vi.mock("@/components/toaster", () => ({ toast: vi.fn() }))

import { ActiveFocusPill } from "@/components/focus/active-focus-pill"

const block = (over: Record<string, unknown> = {}) => ({
  id: "b1", project: { id: "p1", name: "Empreendedorismo" }, href: "/projects/p1?block=b1", day: "2026-12-11", startTime: null,
  plannedMinutes: 60, targetMinutes: 60, extraMinutes: 0, mode: "HOURS", askAt: null, kind: "FOCUS", status: "ACTIVE", running: true, runningSince: new Date(Date.now() - 4 * 60_000 - 30_000).toISOString(),
  workedSeconds: 30 * 60, currentTaskId: null, sessionNotes: null, noteId: null, currentTask: null, ...over,
})

function mockFetch(first: unknown) {
  const calls: { url: string; init?: RequestInit }[] = []
  let current = first
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (init?.method === "PATCH") { current = null; return new Response(JSON.stringify(block({ running: false, status: "DONE" }))) }
    return new Response(JSON.stringify({ block: current }))
  }) as unknown as typeof fetch
  return calls
}

afterEach(() => { cleanup(); nav.block = null })

describe("ActiveFocusPill", () => {
  it("floats the running block with whole minutes, no seconds", async () => {
    mockFetch(block())
    render(<ActiveFocusPill />)
    const pill = await screen.findByTestId("focus-pill")
    expect(pill.textContent).toContain("Empreendedorismo")
    expect(pill.textContent).toContain("34 min")
    expect(pill.textContent).not.toMatch(/\d+:\d\d/)
    expect(screen.getByTestId("focus-pill-pause")).toBeTruthy()
  })

  it("shows Resume when paused, and hides on the block's own page", async () => {
    mockFetch(block({ running: false, runningSince: null }))
    const { unmount } = render(<ActiveFocusPill />)
    expect(await screen.findByTestId("focus-pill-resume")).toBeTruthy()
    unmount()
    nav.block = "b1"
    render(<ActiveFocusPill />)
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId("focus-pill")).toBeNull()
  })

  it("End closes the block and the pill goes away", async () => {
    const calls = mockFetch(block())
    render(<ActiveFocusPill />)
    fireEvent.click(await screen.findByTestId("focus-pill-end"))
    await waitFor(() => expect(screen.queryByTestId("focus-pill")).toBeNull())
    expect(calls.some((c) => c.init?.method === "PATCH" && String(c.init.body).includes('"end"'))).toBe(true)
  })

  it("a forgotten timer asks 'Still working?'; No pauses it then and asks the real time", async () => {
    const calls = mockFetch(block({ askAt: new Date(Date.now() - 60_000).toISOString() }))
    render(<ActiveFocusPill />)
    expect((await screen.findByTestId("still-working")).textContent).toContain("Still working on Empreendedorismo?")
    fireEvent.click(screen.getByTestId("still-working-no"))
    await screen.findByText("How long did you work?")
    expect(calls.some((c) => c.init?.method === "PATCH" && String(c.init.body) === JSON.stringify({ action: "pause", at: "ask" }))).toBe(true)
    fireEvent.change(screen.getByLabelText("Time worked"), { target: { value: "40" } })
    fireEvent.click(screen.getByText("Save"))
    await waitFor(() => expect(calls.some((c) => c.init?.method === "PATCH" && String(c.init.body) === JSON.stringify({ action: "set_worked", minutes: 40 }))).toBe(true))
  })

  it("Reserved time ends the day with 'Done for today'", async () => {
    mockFetch(block({ mode: "RESERVED" }))
    render(<ActiveFocusPill />)
    expect((await screen.findByTestId("focus-pill-end")).getAttribute("aria-label")).toBe("Done for today")
  })
})
