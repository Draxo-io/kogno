// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
const toast = vi.fn()
vi.mock("@/components/toaster", () => ({ toast: (...a: unknown[]) => toast(...a) }))

import { TrackDetail } from "../tracks/track-detail"

const view = (status: "NOT_DONE" | "DONE") => ({
  track: { id: "tr1", name: "IA para PM", shortName: null, goal: null, status: "ACTIVE", project: { id: "p1", name: "Carreira" }, pausedAt: null },
  progress: { done: status === "DONE" ? 1 : 0, cancelled: 0, total: 2, percent: status === "DONE" ? 50 : 0 },
  nextStep: { order: 2, taskId: "s2", title: "Lições 5 a 9", estimateMinutes: 45 },
  minutesLeft: 45, pace: null, forecastEnd: null,
  steps: [
    { order: 1, taskId: "s1", title: "Lições 1 a 4", status, estimateMinutes: 45 },
    { order: 2, taskId: "s2", title: "Lições 5 a 9", status: "NOT_DONE", estimateMinutes: 45 },
  ],
})

let state: "NOT_DONE" | "DONE" = "NOT_DONE"
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/tracks/tr1") return new Response(JSON.stringify(view(state)))
  if (url === "/api/tasks/s1" && init?.method === "PATCH") { state = JSON.parse(String(init.body)).status; return new Response("{}") }
  return new Response("{}")
})

beforeEach(() => { state = "NOT_DONE"; fetchMock.mockClear(); toast.mockClear(); vi.stubGlobal("fetch", fetchMock) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("track steps can be ticked (TRK-02)", () => {
  it("ticks a step done and offers Undo", async () => {
    render(<TrackDetail trackId="tr1" />)
    const [first] = await screen.findAllByTestId("track-step-check")
    expect(first.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(first)
    await waitFor(() => expect(screen.getAllByTestId("track-step-check")[0].getAttribute("aria-checked")).toBe("true"))
    const patch = fetchMock.mock.calls.find(([u, i]) => u === "/api/tasks/s1" && i?.method === "PATCH")!
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ status: "DONE" })
    expect(toast.mock.calls[0][0].message).toBe("Done · Lições 1 a 4")
  })

  it("unticks a done step", async () => {
    state = "DONE"
    render(<TrackDetail trackId="tr1" />)
    const [first] = await screen.findAllByTestId("track-step-check")
    expect(first.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(first)
    await waitFor(() => expect(screen.getAllByTestId("track-step-check")[0].getAttribute("aria-checked")).toBe("false"))
  })
})
