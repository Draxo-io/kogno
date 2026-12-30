// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }))

import { NoteFormDialog } from "../notes/note-form-dialog"
import { PersonConflictBlock } from "../people/person-conflict"

const ana = { id: "p1", name: "Ana Lima", threeLetterCode: "ANA", avatarUrl: null }
const rui = { id: "p2", name: "Rui Costa", threeLetterCode: "RUI", avatarUrl: null }
const acme = { id: "j1", name: "Acme" }

const suggestions = (projectId?: string) => ({
  recentProjects: [acme],
  titles: projectId
    ? [{ title: "Weekly Acme meeting", count: 32, lastDate: "2026-09-29", people: [ana], locationType: "VIDEO_CALL", locationValue: "Google Meet", locationLink: null }]
    : [],
  projectPeople: projectId ? [ana, rui] : [],
  platforms: [{ name: "Google Meet", count: 40 }, { name: "Zoom", count: 2 }],
  places: [],
})

let meetings: unknown[] = []
const fetchMock = vi.fn(async (url: string) => {
  if (url.startsWith("/api/notes/suggestions")) {
    const projectId = new URL(url, "http://x").searchParams.get("projectId") ?? undefined
    return new Response(JSON.stringify(suggestions(projectId)))
  }
  if (url.startsWith("/api/calendar/meetings")) return new Response(JSON.stringify({ meetings }))
  return new Response("{}")
})

beforeEach(() => {
  meetings = []
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(onSave = vi.fn()) {
  render(<NoteFormDialog open onClose={() => {}} onSave={onSave} projects={[acme]} people={[ana, rui]} />)
  return onSave
}

describe("New note dialog (NOT-13)", () => {
  it("starts with recent project chips; the project's titles show on focus, before typing", async () => {
    open()
    const chip = await screen.findByRole("button", { name: "Acme" })
    await act(async () => { fireEvent.click(chip) })
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes("projectId=j1"))).toBe(true))
    fireEvent.focus(screen.getByPlaceholderText("Note title..."))
    const list = await screen.findByTestId("title-suggestions")
    expect(list.textContent).toContain("Weekly Acme meeting")
    expect(list.textContent).toContain("32×")
  })

  it("a repeated title brings the people of its last note, selected, and its platform", async () => {
    const onSave = open()
    const chip = await screen.findByRole("button", { name: "Acme" })
    await act(async () => { fireEvent.click(chip) })
    fireEvent.focus(screen.getByPlaceholderText("Note title..."))
    const option = await screen.findByText("Weekly Acme meeting")
    await act(async () => { fireEvent.click(option) })
    expect(screen.getByRole("button", { name: "Remove Ana Lima" })).toBeTruthy()
    // Rui is a usual person of the project: a suggestion, not selected.
    expect(screen.getByText("+ Rui")).toBeTruthy()
    expect(screen.getByTestId("platform-chips").textContent).toContain("Google Meet")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })) })
    expect(onSave.mock.calls[0][0]).toMatchObject({
      title: "Weekly Acme meeting", projectIds: ["j1"], personIds: ["p1"], locationType: "VIDEO_CALL", locationValue: "Google Meet",
    })
  })
})

describe("Is this the meeting X? (NOT-04)", () => {
  it("fills the note from the calendar and links the event", async () => {
    meetings = [{
      eventId: "ev_20261007T100000Z", seriesId: "ev", title: "Call Globex", start: "2026-10-07T10:00:00Z", end: "2026-10-07T11:00:00Z",
      date: "2026-10-07", time: "11:00", endTime: "12:00", locationType: "VIDEO_CALL", locationValue: "Google Meet",
      locationLink: "https://meet.google.com/abc", status: "in_progress", hasGuests: true,
      matchedPeople: [ana], unmatchedAttendees: [], suggestedProjects: [acme], inheritedFromNoteId: null, driveFiles: [], existingNoteId: null,
    }]
    const onSave = open()
    const banner = await screen.findByTestId("meeting-match")
    expect(banner.textContent).toContain("Call Globex")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Yes, it is" })) })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })) })
    expect(onSave.mock.calls[0][0]).toMatchObject({
      title: "Call Globex", date: "2026-10-07", time: "11:00", calendarEventId: "ev_20261007T100000Z",
      locationValue: "Google Meet", locationLink: "https://meet.google.com/abc", personIds: ["p1"], projectIds: ["j1"],
    })
  })
})

describe("Is it this person? (NOT-07)", () => {
  it("is a clear block with the candidates and 'No, create'", () => {
    const pick = vi.fn()
    const create = vi.fn()
    render(<PersonConflictBlock typed="Fernando Matos" candidates={[{ id: "x", name: "Fernando Mátos", email: "f@x.com" }]} onPick={pick} onCreateAnyway={create} />)
    expect(screen.getByText("Is it this person?")).toBeTruthy()
    fireEvent.click(screen.getByText("Fernando Mátos"))
    expect(pick).toHaveBeenCalled()
    fireEvent.click(screen.getByText(/No, create/))
    expect(create).toHaveBeenCalled()
  })
})

import { waitingForGemini } from "../notes/gemini-waiting"

describe("Waiting for Gemini notes (NOT-03)", () => {
  const end = Date.parse("2026-10-07T11:00:00Z")
  const note = { calendarEventId: "e1", eventEndAt: "2026-10-07T11:00:00Z", locationValue: "Google Meet", locationLink: null, meetingRecords: [] }
  it("shows during the hour after a Meet meeting without notes", () => {
    expect(waitingForGemini(note, end + 5 * 60_000)).toBe(true)
    expect(waitingForGemini(note, end - 60_000)).toBe(false)
    expect(waitingForGemini(note, end + 61 * 60_000)).toBe(false)
    expect(waitingForGemini({ ...note, meetingRecords: [{}] }, end + 60_000)).toBe(false)
    expect(waitingForGemini({ ...note, locationValue: "Zoom" }, end + 60_000)).toBe(false)
    expect(waitingForGemini({ ...note, locationValue: null, locationLink: "https://meet.google.com/x" }, end + 60_000)).toBe(true)
  })
})

import { minutesAgoLabel } from "../notes/meet-import-status"
import { readNoteView, writeNoteView } from "../notes/note-view-switch"

describe("Meet import status line (NOT-02)", () => {
  it("says how long ago", () => {
    const now = Date.parse("2026-10-07T11:00:00Z")
    expect(minutesAgoLabel("2026-10-07T10:54:00Z", now)).toBe("imported 6 min ago")
    expect(minutesAgoLabel("2026-10-07T08:00:00Z", now)).toBe("imported 3 h ago")
    expect(minutesAgoLabel(null, now)).toBe("not imported yet")
  })
})

describe("note views (NOT-20)", () => {
  it("remembers the last view per note", () => {
    expect(readNoteView("n1")).toBe("text")
    writeNoteView("n1", "map")
    expect(readNoteView("n1")).toBe("map")
    expect(readNoteView("n2")).toBe("text")
    writeNoteView("n1", "text")
    expect(readNoteView("n1")).toBe("text")
  })
})
