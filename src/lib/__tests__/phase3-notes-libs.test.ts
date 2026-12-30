import { describe, expect, it } from "vitest"
import { isUrl, platformFromLink, rankPlatforms, splitPlatform } from "@/lib/meeting-platform"
import { filterTitles, frequentTitles, matchTitle, normalizeTitle, stripDates } from "@/lib/note-titles"
import { attachmentKind, driveFilesFromEvent, parseDriveLink, readStrategy } from "@/lib/drive-links"
import { avatarColorIndex, initials } from "@/lib/avatar"
import { backfillTargets, showMcpBadge } from "@/lib/created-via"
import { isTimeMatchCertain, needsMeetReview } from "@/lib/meet-review"

describe("platform derivation (NOT-15)", () => {
  it("names the platform from the link", () => {
    expect(platformFromLink("https://meet.google.com/abc-defg-hij")).toBe("Google Meet")
    expect(platformFromLink("https://us02web.zoom.us/j/123")).toBe("Zoom")
    expect(platformFromLink("https://teams.microsoft.com/l/meetup-join/x")).toBe("Teams")
    expect(platformFromLink("https://example.com/room")).toBeNull()
    expect(platformFromLink("Google Meet")).toBeNull()
  })
  it("splits a stored URL into platform and link", () => {
    expect(splitPlatform("https://meet.google.com/x")).toEqual({ platform: "Google Meet", link: "https://meet.google.com/x" })
    expect(splitPlatform("Zoom", "https://zoom.us/j/1")).toEqual({ platform: "Zoom", link: "https://zoom.us/j/1" })
    expect(splitPlatform(null, "https://zoom.us/j/1").platform).toBe("Zoom")
    expect(isUrl("http://x")).toBe(true)
  })
  it("ranks platforms by use, defaults after", () => {
    const ranked = rankPlatforms(["Google Meet", "https://meet.google.com/a", "Zoom", "Jitsi", "jitsi"])
    expect(ranked[0]).toEqual({ name: "Google Meet", count: 2 })
    expect(ranked.find((r) => r.name === "Jitsi")?.count).toBe(2)
    expect(ranked.some((r) => r.name === "Teams" && r.count === 0)).toBe(true)
  })
})

describe("title normalization and frequency (NOT-13)", () => {
  it("strips dates from titles", () => {
    expect(stripDates("Reunião semanal Acme 29/09")).toBe("Reunião semanal Acme")
    expect(stripDates("Weekly sync - 2026-09-29")).toBe("Weekly sync")
    expect(stripDates("Fechamento (29 set)")).toBe("Fechamento")
    expect(stripDates("Call Sep 29, 2026")).toBe("Call")
    expect(normalizeTitle("Reunião Semanal ACME 22/09/2026")).toBe("reuniao semanal acme")
  })
  it("groups, counts and orders by frequency, latest spelling and note kept", () => {
    const notes = [
      { id: "1", title: "Reunião semanal Acme 22/09", date: "2026-09-22" },
      { id: "2", title: "Reunião semanal Acme 29/09", date: "2026-09-29" },
      { id: "3", title: "Reunião com o Bruno", date: "2026-09-30" },
      { id: "4", title: "reuniao semanal acme", date: "2026-09-15" },
      { id: "5", title: "Untitled Note", date: "2026-10-01" },
    ]
    const titles = frequentTitles(notes)
    expect(titles.map((t) => [t.title, t.count])).toEqual([["Reunião semanal Acme", 3], ["Reunião com o Bruno", 1]])
    expect(titles[0].last.id).toBe("2")
    expect(titles[0].lastDate).toBe("2026-09-29")
    expect(filterTitles(titles, "")).toHaveLength(2)
    expect(filterTitles(titles, "brun").map((t) => t.last.id)).toEqual(["3"])
    expect(matchTitle(titles, "Reunião semanal acme 06/10")?.last.id).toBe("2")
  })
})

describe("Drive attachment links (NOT-18)", () => {
  it("parses Drive and Docs links", () => {
    expect(parseDriveLink("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit?usp=sharing")).toBe("1AbCdEfGhIjKlMnOp")
    expect(parseDriveLink("https://docs.google.com/spreadsheets/u/0/d/1SheetIdXXXXXX/edit#gid=0")).toBe("1SheetIdXXXXXX")
    expect(parseDriveLink("https://drive.google.com/file/d/1PdfIdYYYYYYYY/view")).toBe("1PdfIdYYYYYYYY")
    expect(parseDriveLink("https://drive.google.com/open?id=1OpenIdZZZZZZ")).toBe("1OpenIdZZZZZZ")
    expect(parseDriveLink("https://example.com/document/d/1AbCdEfGhIjKlMnOp")).toBeNull()
    expect(parseDriveLink("not a link")).toBeNull()
  })
  it("chooses how to read each kind", () => {
    expect(readStrategy("application/vnd.google-apps.document")).toEqual({ via: "export", exportMime: "text/markdown", format: "markdown" })
    expect(readStrategy("application/vnd.google-apps.spreadsheet")).toMatchObject({ exportMime: "text/csv" })
    expect(readStrategy("application/pdf")).toEqual({ via: "pdf" })
    expect(readStrategy("text/plain")).toEqual({ via: "download", format: "text" })
    expect(readStrategy("image/png")).toBeNull()
    expect(attachmentKind("application/vnd.google-apps.folder")).toBe("folder")
  })
  it("takes Drive files from a calendar invite, once each", () => {
    const files = driveFilesFromEvent([
      { fileUrl: "https://drive.google.com/file/d/1PdfIdYYYYYYYY/view", title: "Contract.pdf", mimeType: "application/pdf" },
      { fileId: "1PdfIdYYYYYYYY", title: "dup" },
      { fileUrl: "https://example.com/x" },
    ])
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ fileId: "1PdfIdYYYYYYYY", title: "Contract.pdf" })
  })
})

describe("avatars (TSK-14)", () => {
  it("uses two initials", () => {
    expect(initials("Ana Maria Costa")).toBe("AC")
    expect(initials("Fernando")).toBe("FE")
    expect(initials("  ")).toBe("?")
  })
  it("gives the same colour to the same key", () => {
    expect(avatarColorIndex("person-1")).toBe(avatarColorIndex("person-1"))
    const spread = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(avatarColorIndex))
    expect(spread.size).toBeGreaterThan(2)
  })
})

describe("MCP badge and backfill mapping", () => {
  it("shows the badge only for MCP records", () => {
    expect(showMcpBadge({ createdVia: "MCP" })).toBe(true)
    expect(showMcpBadge({ createdVia: "APP" })).toBe(false)
    expect(showMcpBadge({ createdVia: "IMPORT" })).toBe(false)
    expect(showMcpBadge({})).toBe(false)
    expect(showMcpBadge(null)).toBe(false)
  })
  it("maps create tools with an entity id to their table, each id once", () => {
    const t = backfillTargets([
      { tool: "create_task", action: "write", entityId: "t1" },
      { tool: "create_task", action: "write", entityId: "t1" },
      { tool: "create_meeting_agenda", action: "write", entityId: "n1" },
      { tool: "create_note", action: "write", entityId: "n2" },
      { tool: "create_person", action: "write", entityId: "p1" },
      { tool: "create_routine", action: "write", entityId: "r1" },
      { tool: "create_project", action: "write", entityId: "j1" },
      { tool: "update_task", action: "write", entityId: "t2" },
      { tool: "create_task", action: "write", entityId: null },
      { tool: "get_tasks", action: "read", entityId: "t3" },
    ])
    expect(t).toEqual({ task: ["t1"], note: ["n1", "n2"], person: ["p1"], routine: ["r1"], project: ["j1"] })
  })
})

describe("Meet review rule (NOT-06)", () => {
  it("reviews only what needs a decision", () => {
    expect(needsMeetReview({ match: "event" })).toBe(false)
    expect(needsMeetReview({ match: "none", inherited: true })).toBe(false)
    expect(needsMeetReview({ match: "none", clearProject: true })).toBe(false)
    expect(needsMeetReview({ match: "none" })).toBe(true)
    expect(needsMeetReview({ match: "time", timeMatchCertain: true })).toBe(false)
    expect(needsMeetReview({ match: "time", timeMatchCertain: false })).toBe(true)
  })
  it("a time match is certain with the same title or a person and a close start", () => {
    expect(isTimeMatchCertain({ sameTitle: true, sharedPeople: 0, gapMin: 40 })).toBe(true)
    expect(isTimeMatchCertain({ sameTitle: false, sharedPeople: 1, gapMin: 10 })).toBe(true)
    expect(isTimeMatchCertain({ sameTitle: false, sharedPeople: 1, gapMin: 30 })).toBe(false)
    expect(isTimeMatchCertain({ sameTitle: false, sharedPeople: 0, gapMin: 5 })).toBe(false)
  })
})

import { meetingNotePayload, meetingStatusLabel } from "@/lib/meeting-note-payload"

describe("calendar note payload", () => {
  const base = {
    eventId: "s_20261007T100000Z", seriesId: "s", title: "Weekly", start: "2026-10-07T10:00:00Z", end: "2026-10-07T11:00:00Z",
    date: "2026-10-07", time: "11:00", endTime: "12:00", locationType: "VIDEO_CALL" as const, locationValue: "Google Meet",
    locationLink: "https://meet.google.com/x", status: "ended" as const, hasGuests: true,
    matchedPeople: [{ id: "p1", name: "Ana", threeLetterCode: "ANA" }], unmatchedAttendees: [],
    suggestedProjects: [{ id: "j1", name: "A" }, { id: "j2", name: "B" }], inheritedFromNoteId: null, driveFiles: [], existingNoteId: null,
  }
  it("attaches a project only when clear, or all of the series' projects", () => {
    expect(meetingNotePayload(base).projectIds).toEqual([])
    expect(meetingNotePayload({ ...base, inheritedFromNoteId: "n1" }).projectIds).toEqual(["j1", "j2"])
    expect(meetingNotePayload({ ...base, suggestedProjects: [{ id: "j1", name: "A" }] }, "hi")).toMatchObject({ projectIds: ["j1"], text: "hi", locationLink: "https://meet.google.com/x" })
  })
  it("labels the moment", () => {
    expect(meetingStatusLabel(base, new Date("2026-10-07T11:20:00Z"))).toBe("ended 20 min ago")
    expect(meetingStatusLabel({ ...base, status: "in_progress" })).toBe("in progress · 11:00–12:00")
  })
})

import { distanceMeters, sortPlacesByDistance } from "@/lib/geolocation"

describe("places nearest first (NOT-16)", () => {
  it("sorts places with coordinates by distance, the others by use", () => {
    const here = { lat: 41.5503, lng: -8.4201 } // Lyon
    const places = [
      { name: "Office", lat: 41.5454, lng: -8.4265, count: 14 },
      { name: "Café", lat: 41.5504, lng: -8.4202, count: 1 },
      { name: "Home", lat: null, lng: null, count: 3 },
      { name: "Porto", lat: 41.1579, lng: -8.6291, count: 9 },
    ]
    expect(sortPlacesByDistance(places, here).map((p) => p.name)).toEqual(["Café", "Office", "Porto", "Home"])
    expect(sortPlacesByDistance(places, null).map((p) => p.name)).toEqual(["Office", "Porto", "Home", "Café"])
    expect(Math.round(distanceMeters(here, { lat: 41.1579, lng: -8.6291 }) / 1000)).toBe(47)
  })
})

import { classifyStep, primaryOwner } from "@/lib/next-steps"

describe("Gemini next steps: I do / Others do", () => {
  const me = { name: "Alex Morgan", email: "owner@example.com" }
  const notePeople = [{ id: "p1", name: "Ana Lima" }, { id: "p2", name: "Rui Costa" }]
  const allPeople = [...notePeople, { id: "p3", name: "Bruno Reis" }, { id: "p4", name: "Ana Souza" }]
  it("owner = me (or none) → my task", () => {
    expect(classifyStep("Alex Morgan", me, { notePeople })).toEqual({ side: "me" })
    expect(classifyStep("Alex", me, { notePeople })).toEqual({ side: "me" })
    expect(classifyStep(null, me, { notePeople })).toEqual({ side: "me" })
  })
  it("owner = another person → follow-up for that contact", () => {
    expect(classifyStep("Ana Lima", me, { notePeople, allPeople })).toEqual({ side: "other", personId: "p1", name: "Ana Lima" })
    expect(classifyStep("[Bruno Reis], Alex Morgan", me, { notePeople, allPeople })).toEqual({ side: "other", personId: "p3", name: "Bruno Reis" })
    // "Ana" is in the note once: that Ana, not Ana Souza.
    expect(classifyStep("Ana", me, { notePeople, allPeople })).toMatchObject({ personId: "p1" })
    expect(classifyStep("Marta", me, { notePeople, allPeople })).toEqual({ side: "other", personId: null, name: "Marta" })
  })
  it("takes the first owner", () => {
    expect(primaryOwner("Ana Lima, Rui Costa")).toBe("Ana Lima")
    expect(primaryOwner("  ")).toBeNull()
  })
})
