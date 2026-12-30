// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const push = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/notes",
}))
vi.mock("@/components/toaster", () => ({ toast: vi.fn() }))
vi.mock("@/app/actions/google-consent", () => ({ startGoogleConsent: vi.fn(async () => ({ url: "https://accounts.google.com" })) }))

import { toast } from "@/components/toaster"
import { MeetingsTab } from "../notes/meetings-tab"
import { notesTabHref, notesTabOf } from "../notes/notes-list"
import { agendaChipLabel, nowLineIndex, projectTone } from "@/lib/meeting-labels"
import { CalendarBar } from "../calendar/calendar-bar"
import { AgendaMeetingHeader, AgendaSuggestionsBox } from "../notes/agenda-meeting"

const soonStart = () => new Date(Date.now() + 30 * 60_000).toISOString()
const meeting = (over: Record<string, unknown> = {}) => ({
  eventId: "ev1", seriesId: "s", title: "Weekly Acme",
  start: "2030-01-01T10:00:00Z", end: "2030-01-01T10:45:00Z", date: "2030-01-01", time: "10:00", endTime: "10:45",
  locationType: "VIDEO_CALL", locationValue: "Google Meet", locationLink: "https://meet.google.com/x", status: "upcoming", hasGuests: true,
  matchedPeople: [{ id: "p1", name: "Bruno Silva", threeLetterCode: "AUG" }], unmatchedAttendees: [], suggestedProjects: [{ id: "j1", name: "Acme" }],
  inheritedFromNoteId: null, routedProjectIds: ["j1"], driveFiles: [], existingNoteId: null,
  durationMin: 45, agenda: { state: "none", noteId: null, points: 0 }, lastOccurrence: "2029-12-25", project: { id: "j1", name: "Acme" },
  ...over,
})

let upcoming: unknown
let now: unknown
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
  if (url.startsWith("/api/calendar/upcoming")) return new Response(JSON.stringify(upcoming))
  if (url === "/api/calendar/now") return new Response(JSON.stringify(now))
  if (url === "/api/calendar/agenda") return new Response(JSON.stringify({ id: "n-new", created: true, isDraft: true }), { status: 201 })
  if (url.includes("/agenda-suggestions")) {
    return new Response(JSON.stringify({
      lastMeeting: { noteId: "n0", title: "Weekly", date: "2026-09-30" },
      points: ["Terms v2: send to @[Bruno Silva](person:p1)"],
      tasksByPerson: [{ person: { id: "p1", name: "Bruno Silva" }, tasks: [{ id: "t1", title: "Acme growth plan" }] }],
    }))
  }
  return new Response("{}")
})

beforeEach(() => {
  fetchMock.mockClear(); push.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  upcoming = {
    days: [
      { key: "today", date: "2030-01-01", meetings: [
        meeting({ eventId: "done", status: "ended", seriesId: null, lastOccurrence: null, agenda: { state: "notes", noteId: "n-min", points: 0 } }),
        meeting(),
        meeting({ eventId: "ev2", seriesId: null, lastOccurrence: null, agenda: { state: "agenda", noteId: "n-ag", points: 3 } }),
      ] },
    ],
  }
  now = { items: [], next: null }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Notes → Meetings (NOT-22 A)", () => {
  it("shows each meeting with its agenda state", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    expect(rows).toHaveLength(3)
    expect(rows[0].className).toContain("opacity-55") // past, dimmed
    expect(rows[0].textContent).toContain("Notes")
    expect(rows[1].textContent).toContain("Prepare agenda")
    expect(rows[1].textContent).toContain("last one: 25 Dec")
    expect(rows[1].textContent).toContain("Acme")
    expect(rows[1].textContent).toContain("Google Meet")
    expect(rows[2].textContent).toContain("Continue agenda · 3 points")
  })

  it("opens an existing agenda; otherwise creates it from the event and opens the editor", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    await act(async () => { fireEvent.click(rows[2]) })
    expect(push).toHaveBeenCalledWith("/notes/n-ag")
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/calendar/agenda")).toBe(false)

    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /Prepare agenda/ })[0]) })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/notes/n-new?new=1"))
    const call = fetchMock.mock.calls.find(([u]) => u === "/api/calendar/agenda")!
    expect(JSON.parse(String(call[1]!.body))).toEqual({ eventId: "ev1" })
  })

  it("on phones, the meeting starting within the hour is a card on top", async () => {
    upcoming = { days: [{ key: "today", date: "2030-01-01", meetings: [meeting({ start: soonStart() })] }] }
    render(<MeetingsTab />)
    const card = await screen.findByTestId("meeting-soon-card")
    expect(card.textContent).toMatch(/In (29|30) min/)
  })

  it("asks to connect Calendar when it isn't", async () => {
    upcoming = { days: [], error: "scope_missing" }
    render(<MeetingsTab />)
    expect(await screen.findByRole("button", { name: "Connect Google Calendar" })).toBeTruthy()
  })
})

const calls = (method: string, prefix: string) =>
  fetchMock.mock.calls.filter(([u, init]) => u.startsWith(prefix) && (init?.method ?? "GET") === method)

describe("Notes → Meetings: hide and unhide", () => {
  beforeEach(() => {
    vi.mocked(toast).mockClear()
    upcoming = {
      hiddenCount: 2,
      days: [{ key: "today", date: "2030-01-01", meetings: [
        meeting({ eventId: "solo", seriesId: null, hasGuests: false, matchedPeople: [], title: "Focus time", seriesLevel: null }),
        meeting({ eventId: "s_1", seriesId: "s", title: "Weekly Acme", seriesLevel: "BAR_ONLY" }),
        meeting({ eventId: "gone", seriesId: null, title: "Dentist", hidden: "occurrence", seriesLevel: null }),
        meeting({ eventId: "n_1", seriesId: "n", title: "Standup", hidden: "series", seriesLevel: "NEVER" }),
      ] }],
    }
  })

  it("asks for hidden ones too, shows the others (with or without guests) and counts the hidden", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    expect(fetchMock.mock.calls[0][0]).toBe("/api/calendar/upcoming?includeHidden=1")
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("Focus time"), expect.stringContaining("Weekly Acme")])
    const toggle = screen.getByTestId("meetings-hidden-toggle")
    expect(toggle.textContent).toBe("Show hidden (2)")

    fireEvent.click(toggle)
    expect(toggle.textContent).toBe("Hide hidden")
    const all = screen.getAllByTestId("meeting-row")
    expect(all).toHaveLength(4)
    expect(all[2].className).toContain("opacity-55")
    expect(within(all[2]).getByTestId("meeting-hidden-tag").textContent).toBe("Hidden")
    expect(within(all[3]).getByTestId("meeting-hidden-tag").textContent).toBe("Series hidden")
    expect(within(all[3]).queryByRole("button", { name: /Hide options/ })).toBeNull()
  })

  it("Hide this one: dismisses the occurrence, with Undo", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Hide options for Focus time" }))
    const menu = screen.getByRole("menu")
    expect(within(menu).queryByRole("menuitem", { name: /whole series/ })).toBeNull() // not recurring
    // What the server answers on the reload that follows.
    const u = upcoming as { days: { meetings: { eventId: string; hidden?: string }[] }[] }
    u.days[0].meetings[0].hidden = "occurrence"
    await act(async () => { fireEvent.click(within(menu).getByRole("menuitem", { name: /Hide this one/ })) })
    expect(push).not.toHaveBeenCalled() // the row didn't open
    const post = calls("POST", "/api/calendar/dismiss")[0]
    expect(JSON.parse(String(post[1]!.body))).toEqual({ eventId: "solo", title: "Focus time" })
    await waitFor(() => expect(screen.getAllByTestId("meeting-row")).toHaveLength(1))

    const t = vi.mocked(toast).mock.calls[0][0]
    expect(t.message).toBe("Hidden “Focus time”")
    await act(async () => { await t.actions![0].onClick() })
    expect(calls("DELETE", "/api/calendar/dismiss")[0][0]).toBe("/api/calendar/dismiss?eventId=solo")
  })

  it("Hide the whole series: sets it to NEVER (also stops the bar and pushes); Undo restores its level", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Hide options for Weekly Acme" }))
    const item = within(screen.getByRole("menu")).getByRole("menuitem", { name: /Hide the whole series/ })
    expect(item.textContent).toContain("Also stops bar suggestions and notifications")
    expect(item.getAttribute("title")).toMatch(/Never for this series/)
    await act(async () => { fireEvent.click(item) })
    const post = calls("POST", "/api/calendar/series")[0]
    expect(JSON.parse(String(post[1]!.body))).toEqual({ seriesId: "s", title: "Weekly Acme", level: "NEVER" })

    const t = vi.mocked(toast).mock.calls[0][0]
    await act(async () => { await t.actions![0].onClick() })
    const undo = calls("POST", "/api/calendar/series")[1]
    expect(JSON.parse(String(undo[1]!.body))).toEqual({ seriesId: "s", title: "Weekly Acme", level: "BAR_ONLY" })
  })

  it("Unhide: undoes the dismissal, or removes the series' NEVER", async () => {
    render(<MeetingsTab />)
    await screen.findAllByTestId("meeting-row")
    fireEvent.click(screen.getByTestId("meetings-hidden-toggle"))
    const rows = screen.getAllByTestId("meeting-row")
    await act(async () => { fireEvent.click(within(rows[2]).getByRole("button", { name: /Unhide/ })) })
    expect(calls("DELETE", "/api/calendar/dismiss").map(([u]) => u)).toEqual(["/api/calendar/dismiss?eventId=gone"])
    expect(push).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(within(screen.getAllByTestId("meeting-row")[3]).getByRole("button", { name: /Unhide/ })) })
    const series = calls("POST", "/api/calendar/series")[0]
    expect(JSON.parse(String(series[1]!.body))).toEqual({ seriesId: "n", title: "Standup", level: null })
  })
})

describe("Notes → Meetings: agenda highlight, now line, phone schedule", () => {
  beforeEach(() => {
    upcoming = {
      days: [{ key: "today", date: "2030-01-01", meetings: [
        meeting({ eventId: "past", status: "ended", seriesId: null, start: "2000-01-01T09:00:00Z", end: "2000-01-01T09:30:00Z", agenda: { state: "notes", noteId: "n-min", points: 0 } }),
        meeting({ eventId: "ag", seriesId: null, agenda: { state: "agenda", noteId: "n-ag", points: 3, preview: ["Terms v2", "CI limits"] } }),
        meeting({ eventId: "new", seriesId: null, project: null, agenda: { state: "none", noteId: null, points: 0 } }),
      ] }],
    }
  })

  it("an agenda stands out: tinted row, Continue agenda, the first points; the whole row opens it", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    expect(rows[1].hasAttribute("data-agenda")).toBe(true)
    expect(rows[1].className).toMatch(/bg-primary/)
    expect(rows[0].hasAttribute("data-agenda")).toBe(false)
    expect(rows[2].hasAttribute("data-agenda")).toBe(false)
    expect(within(rows[1]).getByTestId("agenda-preview").textContent).toBe("Terms v2 · CI limits")
    const btn = within(rows[1]).getByRole("button", { name: /Continue agenda · 3 points/ })
    expect(btn.className).toMatch(/(^|\s)bg-primary(\s|$)/) // primary, not outline
    expect(within(rows[0]).getByRole("button", { name: /Notes/ }).textContent).toBe("Notes")
    await act(async () => { fireEvent.click(rows[1]) })
    expect(push).toHaveBeenCalledWith("/notes/n-ag")
  })

  it("draws the red now line between today's past and upcoming meetings", async () => {
    render(<MeetingsTab />)
    const rows = await screen.findAllByTestId("meeting-row")
    const line = within(screen.getByTestId("meetings-list")).getByTestId("meetings-now-line")
    expect(rows[0].compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(line.compareDocumentPosition(rows[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(nowLineIndex([], new Date())).toBe(-1)
    expect(nowLineIndex([{ start: "2000-01-01T00:00:00Z" }], new Date())).toBe(1)
  })

  it("phones: a day column, coloured blocks with a compact chip, ⋯ and long-press", async () => {
    render(<MeetingsTab />)
    const schedule = await screen.findByTestId("meetings-schedule")
    await waitFor(() => expect(within(schedule).getAllByTestId("schedule-block")).toHaveLength(3))
    const day = within(schedule).getByTestId("schedule-day")
    expect(day.textContent).toMatch(/^Tue1/)
    const blocks = within(schedule).getAllByTestId("schedule-block")
    expect(blocks.map((b) => within(b).getByTestId("schedule-chip").textContent)).toEqual(["✓ Notes", "Agenda · 3", "+ Agenda"])
    expect(blocks[0].className).toContain("opacity-55")
    expect(blocks[1].hasAttribute("data-agenda")).toBe(true)
    expect(blocks[1].textContent).toContain("10:00–10:45")
    expect(blocks[2].className).toContain("bg-muted") // no project: neutral
    expect(within(schedule).getByTestId("meetings-now-line")).toBeTruthy()
    // Tap targets of at least 40px.
    expect(within(blocks[2]).getByTestId("schedule-chip").className).toContain("min-h-10")
    expect(within(blocks[2]).getByRole("button", { name: /Hide options/ }).className).toContain("h-10 w-10")

    vi.useFakeTimers()
    try {
      fireEvent.pointerDown(blocks[2])
      act(() => { vi.advanceTimersByTime(600) })
      fireEvent.pointerUp(blocks[2])
      fireEvent.click(blocks[2]) // the click after a long-press doesn't open the meeting
    } finally {
      vi.useRealTimers()
    }
    expect(screen.getByRole("menu")).toBeTruthy()
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/calendar/agenda")).toBe(false)
  })

  it("labels and colours", () => {
    expect(agendaChipLabel({ state: "none", points: 0 }, "upcoming")).toBe("+ Agenda")
    expect(agendaChipLabel({ state: "none", points: 0 }, "ended")).toBe("+ Notes")
    expect(agendaChipLabel({ state: "agenda", points: 3 }, "upcoming")).toBe("Agenda · 3")
    expect(agendaChipLabel({ state: "notes", points: 0 }, "ended")).toBe("✓ Notes")
    expect(projectTone(null, 6)).toBeNull()
    expect(projectTone("j1", 6)).toBe(projectTone("j1", 6))
  })
})

describe("Notes opens on Meetings (default tab)", () => {
  it("/notes is Meetings; ?tab=all is All notes; the old ?tab=meetings still works", () => {
    expect(notesTabOf(null)).toBe("meetings")
    expect(notesTabOf("meetings")).toBe("meetings")
    expect(notesTabOf("all")).toBe("all")
    expect(notesTabOf("review")).toBe("review")
    expect(notesTabOf("junk")).toBe("meetings")
    expect(notesTabHref("meetings")).toBe("/notes")
    expect(notesTabHref("all")).toBe("/notes?tab=all")
    expect(notesTabHref("review")).toBe("/notes?tab=review")
  })
})

describe("Calendar bar: the next meeting (NOT-22 C)", () => {
  it("announces it with Prepare agenda, which opens the agenda", async () => {
    now = { items: [], next: { ...meeting({ start: soonStart() }), startsInMin: 30 } }
    render(<CalendarBar />)
    const row = await screen.findByTestId("calendar-bar-next")
    expect(row.textContent).toContain("In 30 min: Weekly Acme · 10:00–10:45 · Bruno")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Prepare agenda/ })) })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/notes/n-new?new=1"))
  })

  it("says Open agenda when there is one", async () => {
    now = { items: [], next: { ...meeting(), existingNoteId: "n-ag", existingNoteIsDraft: true, startsInMin: 20 } }
    render(<CalendarBar />)
    await screen.findByTestId("calendar-bar-next")
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Open agenda/ })) })
    expect(push).toHaveBeenCalledWith("/notes/n-ag")
  })
})

describe("Agenda editor (NOT-22)", () => {
  const note = {
    date: "2026-10-07T00:00:00.000Z", time: "10:00", eventEndAt: "2026-10-07T09:45:00.000Z",
    locationType: "VIDEO_CALL" as const, locationValue: "Google Meet", locationLink: "https://meet.google.com/x",
    projects: [{ projectId: "j1", project: { id: "j1", name: "Acme" } }],
    people: [
      { personId: "p1", person: { id: "p1", name: "Bruno Silva", threeLetterCode: "AUG" } },
      { personId: "p2", person: { id: "p2", name: "Cecília Reis", threeLetterCode: "CEC" } },
    ],
  }

  it("shows the invitees as removable chips", async () => {
    const onUpdate = vi.fn(async () => true)
    render(<AgendaMeetingHeader note={note} onUpdate={onUpdate} onEditDetails={vi.fn()} onStart={vi.fn()} />)
    expect(screen.getByTestId("agenda-meeting-header").textContent).toContain("Wed 7 Oct · 10:00")
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://meet.google.com/x")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove Cecília Reis" })) })
    expect(onUpdate).toHaveBeenCalledWith({ personIds: ["p1"] })
  })

  it("adds a suggestion as a point with one tap", async () => {
    const onAdd = vi.fn()
    render(<AgendaSuggestionsBox noteId="n1" onAdd={onAdd} />)
    const box = await screen.findByTestId("agenda-suggestions")
    expect(box.textContent).toContain("From the last meeting (30 Sep), still open:")
    expect(box.textContent).toContain("Terms v2: send to @Bruno Silva")
    expect(box.textContent).toContain("Open tasks with Bruno:")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Acme growth plan/ })) })
    expect(onAdd).toHaveBeenCalledWith("Acme growth plan")
    expect(screen.queryByRole("button", { name: /Acme growth plan/ })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Terms v2/ })) })
    expect(onAdd).toHaveBeenLastCalledWith("Terms v2: send to @[Bruno Silva](person:p1)")
  })
})
