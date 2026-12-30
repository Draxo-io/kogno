// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const replace = vi.fn()
const push = vi.fn()
let search = "event=ev1"
const router = { push, replace, back: vi.fn() }
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}))
const toastMock = vi.fn()
vi.mock("@/components/toaster", () => ({ toast: (t: unknown) => toastMock(t) }))

import { QuickMeetingNote } from "../calendar/quick-meeting-note"

const meeting = (over: Record<string, unknown> = {}) => ({
  eventId: "ev1", seriesId: null, title: "Weekly Acme",
  start: "2026-10-07T10:00:00Z", end: "2026-10-07T10:55:00Z", date: "2026-10-07", time: "10:00", endTime: "10:55",
  locationType: "LOCATION", locationValue: "Office", locationLink: null, status: "in_progress", hasGuests: true,
  matchedPeople: [
    { id: "p1", name: "Bruno Silva", threeLetterCode: "AUG" },
    { id: "p2", name: "Cecília Reis", threeLetterCode: "CEC" },
  ],
  unmatchedAttendees: [], suggestedProjects: [{ id: "j1", name: "Acme" }],
  inheritedFromNoteId: null, driveFiles: [], existingNoteId: null,
  ...over,
})

let eventResponse: unknown = { meeting: meeting(), existingNote: null }
const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
  if (url.startsWith("/api/calendar/events/")) return new Response(JSON.stringify(eventResponse))
  if (url === "/api/calendar/notes") return new Response(JSON.stringify({ id: "n-new" }))
  if (url.includes("/annotations")) return new Response(JSON.stringify({ id: "a1" }), { status: 201 })
  return new Response("{}")
})
const bodyOf = (match: string) => {
  const call = fetchMock.mock.calls.find(([u, init]) => String(u).includes(match) && init?.method === "POST")
  return call ? JSON.parse(String(call[1]!.body)) : null
}

beforeEach(() => {
  search = "event=ev1"
  eventResponse = { meeting: meeting(), existingNote: null }
  fetchMock.mockClear(); replace.mockClear(); push.mockClear(); toastMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Quick meeting note — chips", () => {
  it("shows the project and people as removable chips; Save sends exactly the remaining ones", async () => {
    render(<QuickMeetingNote />)
    expect(await screen.findByRole("button", { name: "Remove Acme" })).toBeTruthy()
    expect(screen.getByTestId("quick-status").textContent).toBe("Now · until 10:55")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove Cecília Reis" })) })
    expect(screen.queryByRole("button", { name: "Remove Cecília Reis" })).toBeNull()
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Close the growth plan by Friday" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })) })
    const body = bodyOf("/api/calendar/notes")
    expect(body.personIds).toEqual(["p1"])
    expect(body.projectIds).toEqual(["j1"])
    expect(body.text).toBe("Close the growth plan by Friday")
    expect(body.eventId).toBe("ev1")
  })

  it("removing the project saves the note without projects", async () => {
    render(<QuickMeetingNote />)
    const btn = await screen.findByRole("button", { name: "Remove Acme" })
    await act(async () => { fireEvent.click(btn) })
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })) })
    expect(bodyOf("/api/calendar/notes").projectIds).toEqual([])
  })

  it("several possible projects are offered, not attached, until tapped", async () => {
    eventResponse = { meeting: meeting({ suggestedProjects: [{ id: "j1", name: "Acme" }, { id: "j2", name: "Sales" }] }), existingNote: null }
    render(<QuickMeetingNote />)
    const btn = await screen.findByRole("button", { name: "Add Sales" })
    await act(async () => { fireEvent.click(btn) })
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })) })
    expect(bodyOf("/api/calendar/notes").projectIds).toEqual(["j2"])
  })

  it("from a start notification on a phone (open=1) it stays on this screen", async () => {
    search = "event=ev1&open=1"
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148", maxTouchPoints: 5 })
    render(<QuickMeetingNote />)
    expect(await screen.findByRole("button", { name: "Save" })).toBeTruthy()
    expect(screen.getByTestId("quick-status").textContent).toBe("Now · until 10:55")
    expect(replace).not.toHaveBeenCalled()
  })
})

describe("Quick meeting note — the meeting already has a note", () => {
  beforeEach(() => {
    eventResponse = {
      meeting: meeting({ existingNoteId: "n1", status: "ended" }),
      existingNote: { id: "n1", title: "Weekly Acme", tail: "…Cecília sends the balance sheet by Friday." },
    }
  })

  it("shows the end of the note and adds the text as a comment", async () => {
    render(<QuickMeetingNote />)
    expect(await screen.findByText("Last in the note")).toBeTruthy()
    expect(screen.getByText("…Cecília sends the balance sheet by Friday.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Forgot: review CI limits with Bruno" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add to note" })) })
    await waitFor(() => expect(bodyOf("/api/notes/n1/annotations")).toEqual({ text: "Forgot: review CI limits with Bruno" }))
    expect(fetchMock.mock.calls.some(([u, init]) => u === "/api/calendar/notes" && init?.method === "POST")).toBe(false)
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ message: "Added to “Weekly Acme”" }))
    const view = toastMock.mock.calls[0][0].actions[0]
    expect(view.label).toBe("View")
    view.onClick()
    expect(push).toHaveBeenCalledWith("/notes/n1")
  })

  it("Open note goes to the note", async () => {
    render(<QuickMeetingNote />)
    const btn = await screen.findByRole("button", { name: "Open note" })
    await act(async () => { fireEvent.click(btn) })
    expect(push).toHaveBeenCalledWith("/notes/n1")
  })
})
