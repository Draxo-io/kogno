import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  lineFindMany: vi.fn(),
  lineFindFirst: vi.fn(),
  lineCreate: vi.fn(),
  lineUpdate: vi.fn(),
  lineUpdateMany: vi.fn(),
  msCreate: vi.fn(),
  msFindFirst: vi.fn(),
  msFindMany: vi.fn(),
  msUpdate: vi.fn(),
  msUpdateMany: vi.fn(),
  msCount: vi.fn(),
  noteFindFirst: vi.fn(),
  noteFindMany: vi.fn(),
  journal: vi.fn(),
  refine: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    milestoneLine: { findMany: m.lineFindMany, findFirst: m.lineFindFirst, create: m.lineCreate, update: m.lineUpdate, updateMany: m.lineUpdateMany },
    milestone: { create: m.msCreate, findFirst: m.msFindFirst, findMany: m.msFindMany, update: m.msUpdate, updateMany: m.msUpdateMany, count: m.msCount },
    note: { findFirst: m.noteFindFirst, findMany: m.noteFindMany },
    project: { findMany: vi.fn(async () => []) },
    workspace: { findUnique: vi.fn(async () => ({ birthDate: new Date("1980-03-15T00:00:00Z") })) },
    notificationSettings: { findUnique: vi.fn(async () => null) },
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.journal }))
vi.mock("@/lib/milestone-ai", () => ({ refineMilestoneLine: m.refine }))

import { archiveMilestone, bulkCreateMilestones, createMilestone, listMilestones, updateMilestone } from "@/server/services/milestones"
import { noteMilestoneSuggestion } from "@/server/services/milestone-suggestions"

const TODAY = "2026-10-07"
const row = (over: Record<string, unknown> = {}) => ({
  id: "m1", lineId: null, category: "OTHER", kind: "SINGLE", date: new Date("2024-03-01T00:00:00Z"), datePrecision: "MONTH",
  title: "Trip", details: null, dose: null, evidenceType: null, evidenceRef: null, evidenceLabel: null, projectId: null,
  createdVia: "APP", createdAt: new Date(), updatedAt: new Date(), line: null, project: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.lineFindMany.mockResolvedValue([])
  m.msFindMany.mockResolvedValue([])
  m.msCreate.mockImplementation(async ({ data }) => row({ ...data, id: "new", line: data.lineId ? { id: data.lineId, title: "Metformin", kind: "MEDICATION", category: data.category } : null }))
  m.lineCreate.mockResolvedValue({ id: "l-new" })
})

describe("createMilestone", () => {
  it("quick text → a medication line with its START, journaled without the title", async () => {
    const res = await createMilestone("ws1", { text: "Started Metformin 10 mg — Mar 2024", today: TODAY, createdVia: "MCP" })
    expect(m.lineCreate.mock.calls[0][0].data).toEqual({ workspaceId: "ws1", category: "HEALTH", kind: "MEDICATION", title: "Metformin", createdVia: "MCP" })
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({
      workspaceId: "ws1", lineId: "l-new", category: "HEALTH", kind: "START", datePrecision: "MONTH", dose: "10 mg", title: "Started Metformin 10 mg", createdVia: "MCP",
    })
    expect(m.msCreate.mock.calls[0][0].data.date.toISOString()).toBe("2024-03-01T00:00:00.000Z")
    expect(res.confirmation).toBe("Saved in Milestones › Health: Metformin started at 10 mg, March 2024.")
    // Journal: entity MILESTONE, never the title (health stays out of get_journal)
    for (const call of m.journal.mock.calls) {
      expect(call[2]).toBe("MILESTONE")
      expect(JSON.stringify(call[4])).not.toContain("Metformin")
    }
  })

  it("a dose change attaches to the existing line (accent/case-insensitive) and takes its area", async () => {
    m.lineFindMany.mockResolvedValue([{ id: "l1", title: "Metformina", category: "HEALTH", kind: "MEDICATION" }])
    await createMilestone("ws1", { text: "Increased metformina to 20 mg — June 2024", today: TODAY })
    expect(m.lineCreate).not.toHaveBeenCalled()
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({ lineId: "l1", kind: "CHANGE", dose: "20 mg", category: "HEALTH" })
    expect(m.lineFindMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null })
  })

  it("structured fields (MCP): medication + dose + phrase date, category inferred", async () => {
    await createMilestone("ws1", { title: "Dose up", medication: "Atorvastatin", dose: "20mg", date: "march 2024", today: TODAY })
    expect(m.lineCreate.mock.calls[0][0].data).toMatchObject({ category: "HEALTH", kind: "MEDICATION", title: "Atorvastatin" })
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({ kind: "CHANGE", dose: "20 mg", datePrecision: "MONTH" })
  })

  it("no date → today (and says so); invalid inputs are 400s", async () => {
    const res = await createMilestone("ws1", { text: "Got married", today: TODAY })
    expect(res.dateAssumed).toBe(true)
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({ kind: "SINGLE", category: "RELATIONSHIPS", lineId: null })
    await expect(createMilestone("ws1", { title: "x", date: "someday", today: TODAY })).rejects.toMatchObject({ status: 400 })
    await expect(createMilestone("ws1", { title: "x", category: "SPORTS", today: TODAY })).rejects.toMatchObject({ status: 400 })
    await expect(createMilestone("ws1", { title: " ", today: TODAY })).rejects.toMatchObject({ status: 400 })
  })

  it("evidence: links are typed, a note id must be the workspace's", async () => {
    await createMilestone("ws1", { title: "Lease", date: "2024-03", evidence: { ref: "https://drive.google.com/file/d/abc" }, today: TODAY })
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({ evidenceType: "DRIVE", evidenceRef: "https://drive.google.com/file/d/abc" })
    m.noteFindMany.mockResolvedValue([])
    await expect(createMilestone("ws1", { title: "Rx", evidence: { type: "note", ref: "foreign" }, today: TODAY })).rejects.toThrow()
    await expect(createMilestone("ws1", { title: "Rx", evidence: { ref: "18c2f0a" }, today: TODAY })).rejects.toMatchObject({ status: 400 })
  })
})

describe("update / archive", () => {
  it("a new date keeps the workspace and sets the precision", async () => {
    m.msFindFirst.mockResolvedValue(row())
    m.msUpdate.mockImplementation(async ({ data }) => row({ ...data }))
    const res = await updateMilestone("ws1", "m1", { date: "2019", today: TODAY })
    expect(m.msFindFirst.mock.calls[0][0].where).toEqual({ id: "m1", workspaceId: "ws1", archivedAt: null })
    expect(m.msUpdate.mock.calls[0][0].data).toMatchObject({ datePrecision: "YEAR" })
    expect(m.msUpdate.mock.calls[0][0].data.date.toISOString()).toBe("2019-01-01T00:00:00.000Z")
    expect(res.confirmation).toMatch(/^Updated in Milestones › Other: Trip, 2019\.$/)
  })

  it("archiving the last milestone of a line archives the line (soft delete only)", async () => {
    m.msFindFirst.mockResolvedValue({ id: "m1", lineId: "l1", category: "HEALTH", title: "Stopped X" })
    m.msCount.mockResolvedValue(0)
    await archiveMilestone("ws1", "m1")
    expect(m.msUpdate.mock.calls[0][0]).toMatchObject({ where: { id: "m1" }, data: { archivedAt: expect.any(Date) } })
    expect(m.lineUpdateMany.mock.calls[0][0]).toMatchObject({ where: { id: "l1", workspaceId: "ws1", archivedAt: null }, data: { archivedAt: expect.any(Date) } })
  })

  it("a foreign id is a 404", async () => {
    m.msFindFirst.mockResolvedValue(null)
    await expect(archiveMilestone("ws1", "x")).rejects.toMatchObject({ status: 404 })
  })
})

describe("listMilestones (UNI-06)", () => {
  const rows = [
    row({ id: "h1", category: "HEALTH", kind: "START", lineId: "l1", dose: "10 mg", line: { id: "l1", title: "Metformin", kind: "MEDICATION", category: "HEALTH" } }),
    row({ id: "w1", category: "WORK", title: "New job" }),
    row({ id: "p1", category: "HOME", title: "Secret", project: { id: "pr", name: "Legal", sensitivity: "NORMAL", parent: { sensitivity: "RESTRICTED" } } }),
  ]

  it("leaves health and restricted-project milestones out unless asked", async () => {
    m.msFindMany.mockResolvedValue(rows)
    const res = await listMilestones("ws1")
    expect(res.milestones.map((x) => x.id)).toEqual(["w1"])
    expect(res.hiddenRestricted).toBe(2)
    expect(m.msFindMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null })
  })

  it("category HEALTH, a line name or includeRestricted are explicit asks", async () => {
    m.msFindMany.mockResolvedValue(rows)
    m.lineFindMany.mockResolvedValue([{ id: "l1", title: "Metformin", category: "HEALTH", kind: "MEDICATION" }])
    const byLine = await listMilestones("ws1", { line: "metformin" })
    expect(byLine.milestones.map((x) => x.id)).toEqual(["h1"])
    expect(byLine.lines[0]).toMatchObject({ id: "l1", open: true, summary: "Metformin: since March 2024; 10 mg from March 2024.", restricted: true })
    const all = await listMilestones("ws1", { includeRestricted: true })
    expect(all.milestones).toHaveLength(3)
    expect(all.hiddenRestricted).toBe(0)
  })

  it("filters by month ranges", async () => {
    await listMilestones("ws1", { from: "2024-03", to: "2024-06", category: "work" })
    const where = m.msFindMany.mock.calls[0][0].where
    expect(where.category).toBe("WORK")
    expect(where.date.gte.toISOString()).toBe("2024-03-01T00:00:00.000Z")
    expect(where.date.lte.toISOString()).toBe("2024-06-30T00:00:00.000Z")
  })
})

describe("listMilestones for a note's box", () => {
  it("filters to the note's projects or milestones recorded from the note", async () => {
    m.msFindMany.mockResolvedValue([])
    await listMilestones("ws1", { projectIds: ["pa", "pb"], evidenceNoteId: "n1", includeRestricted: true })
    const where = m.msFindMany.mock.calls[0][0].where
    expect(where.AND).toContainEqual({ OR: [{ projectId: { in: ["pa", "pb"] } }, { evidenceRef: "n1" }] })
  })

  it("without projects it still finds the ones from the note", async () => {
    m.msFindMany.mockResolvedValue([])
    await listMilestones("ws1", { projectIds: [], evidenceNoteId: "n1", includeRestricted: true })
    expect(m.msFindMany.mock.calls[0][0].where.AND).toContainEqual({ OR: [{ evidenceRef: "n1" }] })
  })
})

describe("bulkCreateMilestones (TML-03 plumbing)", () => {
  const proposals = [
    { title: "Dose up", line: "Metformin", kind: "change", dose: "20 mg", date: "2024-06", evidence: { type: "email", ref: "18c2f" } },
    { title: "Started Metformin", line: "Metformin", kind: "start", dose: "10 mg", date: "2024-03", category: "health", evidence: { type: "drive", ref: "https://drive.google.com/x" } },
    { title: "Moved to Lyon", date: "2024-03" },
    { title: "Bad", date: "nope", evidence: { type: "url", ref: "https://x.y" } },
  ]

  it("is a dry run by default: nothing written, oldest first, a line planned once", async () => {
    const res = await bulkCreateMilestones("ws1", proposals)
    expect(res.dryRun).toBe(true)
    expect(m.msCreate).not.toHaveBeenCalled()
    expect(m.lineCreate).not.toHaveBeenCalled()
    expect(res.results.map((r) => r.status)).toEqual(["would_create", "would_create", "needs_evidence", "invalid"])
    expect(res.results[1].milestone).toMatchObject({ kind: "START", line: "Metformin", lineIsNew: true })
    expect(res.results[0].milestone).toMatchObject({ kind: "CHANGE", lineIsNew: false })
    expect(res.summary).toMatchObject({ would_create: 2, needs_evidence: 1, invalid: 1 })
    expect(res.confirmation).toMatch(/^Dry run: 2 would be saved/)
  })

  it("apply: true writes, as IMPORT, and skips duplicates", async () => {
    // Already saved: same area, kind, day and title ("Dose up").
    m.msFindMany.mockImplementation(async ({ where }) => (where.kind === "CHANGE" ? [{ id: "dup", title: "Dose up" }] : []))
    const res = await bulkCreateMilestones("ws1", proposals, { apply: true })
    expect(res.dryRun).toBe(false)
    expect(res.results[0]).toMatchObject({ status: "duplicate", duplicateOf: "dup" })
    expect(res.results[1].status).toBe("created")
    expect(m.msCreate).toHaveBeenCalledTimes(1)
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({ createdVia: "IMPORT", evidenceType: "DRIVE" })
  })

  it("one document proving two different milestones on the same day saves both", async () => {
    const lease = { type: "drive", ref: "https://drive.google.com/file/d/lease" }
    m.msFindMany.mockImplementation(async ({ where }) => (where.category === "HOME" ? [{ id: "h1", title: "Moved to Lyon" }] : []))
    const res = await bulkCreateMilestones("ws1", [
      { title: "Moved to Lyon", category: "home", kind: "start", date: "2025-06-15", evidence: lease },
      { title: "Moving in", category: "relationships", kind: "start", date: "2025-06-15", evidence: lease },
    ], { apply: true })
    expect(res.results.map((r) => r.status)).toEqual(["duplicate", "created"])
  })

  it("rejects a non-list", async () => {
    await expect(bulkCreateMilestones("ws1", { a: 1 })).rejects.toMatchObject({ status: 400 })
  })
})

describe("noteMilestoneSuggestion (TML-02)", () => {
  const note = (over: Record<string, unknown> = {}) => ({
    id: "n1", title: "Novo contrato de arrendamento", body: null, bodyMd: "Rua das Flores, Lyon. Início março 2024.", date: null, source: "human", projects: [], ...over,
  })

  it("suggests, refined by the AI when allowed", async () => {
    m.noteFindFirst.mockResolvedValue(note())
    m.msFindFirst.mockResolvedValue(null)
    m.refine.mockResolvedValue({ line: "Started lease in Lyon — Mar 2024" })
    const res = await noteMilestoneSuggestion("ws1", "n1")
    expect(m.noteFindFirst.mock.calls[0][0].where).toEqual({ id: "n1", workspaceId: "ws1", archivedAt: null })
    expect(res.suggestion).toMatchObject({ reason: "lease", source: "ai", text: "Started lease in Lyon — Mar 2024", parsed: { category: "HOME", kind: "START" } })
  })

  it("never sends health or restricted notes to the AI", async () => {
    m.msFindFirst.mockResolvedValue(null)
    m.noteFindFirst.mockResolvedValue(note({ title: "Consulta", bodyMd: "Receita: Metformina 50 mg" }))
    const health = await noteMilestoneSuggestion("ws1", "n1")
    expect(health.suggestion).toMatchObject({ source: "heuristic", parsed: { category: "HEALTH" } })
    m.noteFindFirst.mockResolvedValue(note({ projects: [{ project: { sensitivity: "RESTRICTED", parent: null } }] }))
    await noteMilestoneSuggestion("ws1", "n1")
    expect(m.refine).not.toHaveBeenCalled()
  })

  it("nothing when already saved, or for ordinary notes", async () => {
    m.noteFindFirst.mockResolvedValue(note())
    m.msFindFirst.mockResolvedValue({ id: "m1" })
    expect(await noteMilestoneSuggestion("ws1", "n1")).toEqual({ suggestion: null, reason: "already_saved" })
    m.msFindFirst.mockResolvedValue(null)
    m.noteFindFirst.mockResolvedValue(note({ title: "Weekly sync", bodyMd: "Roadmap" }))
    expect(await noteMilestoneSuggestion("ws1", "n1")).toEqual({ suggestion: null, reason: "none" })
  })
})

describe("FEATURE_HEALTH_MILESTONES=false (the hosted cloud)", () => {
  beforeEach(() => { process.env.FEATURE_HEALTH_MILESTONES = "false" })
  afterEach(() => { delete process.env.FEATURE_HEALTH_MILESTONES })

  it("refuses health milestones and writes nothing; other areas still save", async () => {
    await expect(createMilestone("ws1", { text: "Started Metformin 10 mg — Mar 2024", today: TODAY })).rejects.toMatchObject({ status: 400 })
    await expect(createMilestone("ws1", { title: "Checkup", category: "HEALTH", today: TODAY })).rejects.toMatchObject({ status: 400 })
    expect(m.lineCreate).not.toHaveBeenCalled()
    expect(m.msCreate).not.toHaveBeenCalled()
    await createMilestone("ws1", { text: "Moved to Lyon — March 2024", today: TODAY })
    expect(m.msCreate.mock.calls[0][0].data).toMatchObject({ category: "HOME" })
  })

  it("never moves a milestone into Health", async () => {
    m.msFindFirst.mockResolvedValue(row())
    await expect(updateMilestone("ws1", "m1", { category: "HEALTH" })).rejects.toMatchObject({ status: 400 })
    expect(m.msUpdate).not.toHaveBeenCalled()
  })

  it("never suggests a health milestone from a note", async () => {
    m.msFindFirst.mockResolvedValue(null)
    m.noteFindFirst.mockResolvedValue({ id: "n1", title: "Consulta", body: null, bodyMd: "Receita: Metformina 500 mg", date: null, source: "human", projects: [] })
    expect(await noteMilestoneSuggestion("ws1", "n1")).toEqual({ suggestion: null, reason: "none" })
  })

  it("hides health rows stored before it was turned off, even when asked", async () => {
    await listMilestones("ws1", { includeRestricted: true })
    expect(m.msFindMany.mock.calls[0][0].where.AND).toEqual([{ category: { not: "HEALTH" } }])
  })
})
