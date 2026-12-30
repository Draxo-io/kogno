import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
  projectFindFirst: vi.fn(),
  projectUpdate: vi.fn(),
  noteFindMany: vi.fn(),
  generateEmbedding: vi.fn(),
  generateEmbeddings: vi.fn(),
  logJournalEntry: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: m.queryRaw,
    $executeRaw: m.executeRaw,
    project: { findFirst: m.projectFindFirst, update: m.projectUpdate },
    note: { findMany: m.noteFindMany },
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))
vi.mock("@/lib/embeddings", async (orig) => ({
  ...(await orig<typeof import("@/lib/embeddings")>()),
  generateEmbedding: m.generateEmbedding,
  generateEmbeddings: m.generateEmbeddings,
}))

import { effectiveSensitivity, isRestrictedNote } from "@/server/services/sensitivity"
import { updateProject } from "@/server/services/projects"
import { embedPendingNotes } from "@/server/services/embeddings"
import { searchNotes } from "@/server/services/search"
import { noteEmbeddingText } from "@/lib/embeddings"
import { rrfMerge } from "@/lib/rrf"
import { mergeHybridRows, rrfMerge as mcpRrfMerge } from "../../../mcp-server/src/rrf"
import { GET as cronEmbedNotes } from "@/app/api/cron/embed-notes/route"

/** The SQL text of a tagged-template call to $queryRaw / $executeRaw. */
const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join("?")

const ENV = { ...process.env }
beforeEach(() => {
  vi.clearAllMocks()
  process.env.OPENAI_API_KEY = "sk-test"
})
afterEach(() => {
  process.env = { ...ENV }
})

describe("effective sensitivity (UNI-06)", () => {
  it("a NORMAL child takes its parent's level; an explicit level wins", () => {
    expect(effectiveSensitivity({ sensitivity: "NORMAL" })).toBe("NORMAL")
    expect(effectiveSensitivity({ sensitivity: "NORMAL", parent: { sensitivity: "RESTRICTED" } })).toBe("RESTRICTED")
    expect(effectiveSensitivity({ sensitivity: "NORMAL", parent: { sensitivity: "CONFIDENTIAL" } })).toBe("CONFIDENTIAL")
    expect(effectiveSensitivity({ sensitivity: "CONFIDENTIAL", parent: { sensitivity: "RESTRICTED" } })).toBe("CONFIDENTIAL")
    expect(effectiveSensitivity({ sensitivity: "RESTRICTED", parent: null })).toBe("RESTRICTED")
  })

  it("a note is restricted when any linked project is effectively RESTRICTED", () => {
    expect(isRestrictedNote({ projects: [] })).toBe(false)
    expect(isRestrictedNote({ projects: [{ project: { sensitivity: "CONFIDENTIAL" } }] })).toBe(false)
    expect(isRestrictedNote({
      projects: [
        { project: { sensitivity: "NORMAL" } },
        { project: { sensitivity: "NORMAL", parent: { sensitivity: "RESTRICTED" } } },
      ],
    })).toBe(true)
  })
})

describe("updateProject sensitivity", () => {
  const stored = { id: "p1", workspaceId: "ws1", name: "Saúde", parentId: null, sensitivity: "NORMAL", archivedAt: null }

  it("stores a new level and marks the project's notes for the embedding job", async () => {
    m.projectFindFirst.mockResolvedValueOnce(stored)
    m.projectUpdate.mockImplementation(async ({ data }) => ({ ...stored, ...data }))
    await updateProject("ws1", "p1", { sensitivity: "RESTRICTED" })
    expect(m.projectUpdate.mock.calls[0][0].data).toMatchObject({ sensitivity: "RESTRICTED" })
    expect(m.executeRaw).toHaveBeenCalledTimes(1)
    expect(sqlOf(m.executeRaw.mock.calls[0])).toMatch(/SET "embeddedAt" = NULL/)
  })

  it("rejects an unknown level and leaves embeddings alone when nothing changed", async () => {
    m.projectFindFirst.mockResolvedValueOnce(stored)
    await expect(updateProject("ws1", "p1", { sensitivity: "SECRET" })).rejects.toThrow(/sensitivity/)

    m.projectFindFirst.mockResolvedValueOnce(stored)
    m.projectUpdate.mockImplementation(async ({ data }) => ({ ...stored, ...data }))
    await updateProject("ws1", "p1", { sensitivity: "NORMAL", name: "Saúde" })
    expect(m.executeRaw).not.toHaveBeenCalled()
  })
})

describe("embedPendingNotes (AIX-02)", () => {
  const updatedAt = new Date("2026-10-05T10:00:00.000Z")

  it("without OPENAI_API_KEY does nothing", async () => {
    delete process.env.OPENAI_API_KEY
    expect(await embedPendingNotes(100)).toEqual({ skipped: "no_key" })
    expect(m.queryRaw).not.toHaveBeenCalled()
    expect(m.executeRaw).not.toHaveBeenCalled()
  })

  it("never sends restricted notes to OpenAI: marks them with a NULL embedding", async () => {
    m.queryRaw.mockResolvedValueOnce([
      { id: "secret", title: "Consulta", bodyMd: "dose 20 mg", summary: null, restricted: true, updatedAt },
      { id: "open", title: "Budget", bodyMd: "Q4 plan", summary: "Gemini summary", restricted: false, updatedAt },
    ])
    m.generateEmbeddings.mockResolvedValueOnce([[0.1, 0.2]])

    const result = await embedPendingNotes(100)

    expect(result).toEqual({ selected: 2, embedded: 1, restricted: 1, failed: 0 })
    expect(m.generateEmbeddings).toHaveBeenCalledTimes(1)
    expect(m.generateEmbeddings).toHaveBeenCalledWith(["Budget\n\nQ4 plan\n\nGemini summary"])
    const [restrictedCall, embeddedCall] = m.executeRaw.mock.calls
    expect(sqlOf(restrictedCall)).toMatch(/embedding = NULL, "embeddedAt" = now\(\)/)
    expect(restrictedCall).toContain("secret")
    expect(sqlOf(embeddedCall)).toMatch(/embedding = \?::vector, "embeddedAt" = now\(\)/)
    expect(embeddedCall).toContain("[0.1,0.2]")
    expect(embeddedCall).toContain("open")
  })

  it("selects stale notes only, skips archived and drafts, and caps the batch at 100", async () => {
    m.queryRaw.mockResolvedValueOnce([])
    await embedPendingNotes(500)
    const call = m.queryRaw.mock.calls[0]
    const sql = sqlOf(call)
    expect(sql).toMatch(/"archivedAt" IS NULL/)
    expect(sql).toMatch(/"isDraft" = false/)
    expect(sql).toMatch(/"embeddedAt" IS NULL/)
    expect(sql).toMatch(/"embeddedAt" < n\."updatedAt"/)
    expect(call[call.length - 1]).toBe(100)
  })

  it("marks a failed note for backoff instead of writing an embedding", async () => {
    m.queryRaw.mockResolvedValueOnce([{ id: "n1", title: "T", bodyMd: null, summary: null, restricted: false, updatedAt }])
    m.generateEmbeddings.mockResolvedValueOnce(null)
    expect(await embedPendingNotes(10)).toEqual({ selected: 1, embedded: 0, restricted: 0, failed: 1 })
    expect(m.executeRaw).toHaveBeenCalledTimes(1)
    const sql = sqlOf(m.executeRaw.mock.calls[0])
    expect(sql).toMatch(/"embedFailedAt" = now\(\), "embedAttempts" = "embedAttempts" \+ 1/)
    expect(sql).not.toMatch(/embedding =/)
  })

  it("embeds the whole batch in one request; a success clears the backoff", async () => {
    m.queryRaw.mockResolvedValueOnce([
      { id: "a", title: "A", bodyMd: "x", summary: null, restricted: false, updatedAt },
      { id: "b", title: "B", bodyMd: "y", summary: null, restricted: false, updatedAt },
      { id: "c", title: "C", bodyMd: "z", summary: null, restricted: false, updatedAt },
    ])
    m.generateEmbeddings.mockResolvedValueOnce([[0.1], null, [0.3]])
    expect(await embedPendingNotes(10)).toEqual({ selected: 3, embedded: 2, restricted: 0, failed: 1 })
    expect(m.generateEmbeddings).toHaveBeenCalledTimes(1)
    expect(m.generateEmbeddings.mock.calls[0][0]).toHaveLength(3)
    const sqls = m.executeRaw.mock.calls.map(sqlOf)
    expect(sqls.filter((q) => /"embedFailedAt" = NULL, "embedAttempts" = 0/.test(q))).toHaveLength(2)
    expect(sqls.filter((q) => /"embedAttempts" \+ 1/.test(q))).toHaveLength(1)
  })

  it("skips notes in backoff and reads the legacy body only without bodyMd", async () => {
    m.queryRaw.mockResolvedValueOnce([])
    await embedPendingNotes(10)
    const sql = sqlOf(m.queryRaw.mock.calls[0])
    expect(sql).toMatch(/CASE WHEN n\."bodyMd" IS NULL THEN n\.body END AS body/)
    expect(sql).toMatch(/n\."embedFailedAt" IS NULL/)
    expect(sql).toMatch(/n\."updatedAt" > n\."embedFailedAt"/)
    expect(sql).toMatch(/power\(2, n\."embedAttempts"\)/)
  })

  it("builds the text from title, body and summary, trimmed to 8000 chars", () => {
    expect(noteEmbeddingText("T", "", null)).toBe("T")
    expect(noteEmbeddingText("T", "x".repeat(9000), "s")).toHaveLength(8000)
  })
})

describe("Reciprocal Rank Fusion", () => {
  it("ranks ids found by both lists first, and ties keep first appearance", () => {
    const merged = rrfMerge([["a", "b", "c"], ["c", "d", "a"]])
    expect(merged.map((h) => h.id)).toEqual(["a", "c", "b", "d"])
    expect(merged[0].score).toBeCloseTo(1 / 61 + 1 / 63)
    expect(merged.find((h) => h.id === "d")!.ranks).toEqual([null, 2])
  })

  it("counts a duplicate within one list once, and handles empty lists", () => {
    expect(rrfMerge([["a", "a"], []])).toEqual([{ id: "a", score: 1 / 61, ranks: [1, null] }])
    expect(rrfMerge([[], []])).toEqual([])
  })

  it("the MCP copy behaves the same and merges rows with similarity and matched_by", () => {
    const lists = [["x", "y"], ["y", "z"]]
    expect(mcpRrfMerge(lists)).toEqual(rrfMerge(lists))

    const rows = mergeHybridRows(
      [{ id: "x", title: "X", similarity: 0 }, { id: "y", title: "Y", similarity: 0 }],
      [{ id: "y", title: "Y", similarity: 0.876 }, { id: "z", title: "Z", similarity: 0.5 }],
      2,
    )
    expect(rows.map((r) => r.id)).toEqual(["y", "x"])
    expect(rows[0]).toMatchObject({ title: "Y", similarity: 0.88, matched_by: ["keyword", "semantic"] })
    expect(rows[1]).toMatchObject({ similarity: 0, matched_by: ["keyword"] })
  })
})

describe("searchNotes (app, hybrid)", () => {
  it("merges keyword and semantic hits; the semantic list excludes restricted notes", async () => {
    m.generateEmbedding.mockResolvedValueOnce([0.3])
    m.queryRaw
      .mockResolvedValueOnce([{ id: "k1" }, { id: "both" }]) // keyword
      .mockResolvedValueOnce([{ id: "both", similarity: 0.9 }, { id: "s1", similarity: 0.7 }]) // semantic
    m.noteFindMany.mockImplementation(async ({ where }) => where.id.in.map((id: string) => ({ id, title: id })))

    const out = await searchNotes("ws1", "budget")

    // The keyword query is issued before the query is embedded (in parallel).
    expect(m.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(m.generateEmbedding.mock.invocationCallOrder[0])
    expect(sqlOf(m.queryRaw.mock.calls[0])).toMatch(/"NoteAnnotation"/)
    expect(out.searchType).toBe("hybrid")
    expect(out.results.map((r) => r.id)).toEqual(["both", "k1", "s1"])
    expect(out.results[0]).toMatchObject({ similarity: 0.9, matchedBy: ["keyword", "semantic"] })
    const semanticSql = m.queryRaw.mock.calls[1]
    expect(sqlOf(semanticSql)).toMatch(/AND NOT/)
    expect(JSON.stringify(semanticSql)).toMatch(/RESTRICTED/)
    expect(m.noteFindMany.mock.calls[0][0].where.workspaceId).toBe("ws1")
  })

  it("lite: returns the list shape (no bodies)", async () => {
    m.generateEmbedding.mockResolvedValueOnce(null)
    m.queryRaw.mockResolvedValueOnce([{ id: "k1" }])
    m.noteFindMany.mockResolvedValueOnce([{ id: "k1", title: "K" }])
    await searchNotes("ws1", "x", { lite: true })
    const arg = m.noteFindMany.mock.calls[0][0]
    expect(arg.select).toBeDefined()
    expect(arg.include).toBeUndefined()
    expect(arg.select.bodyMd).toBeUndefined()
    expect(arg.select.body).toBeUndefined()
  })

  it("falls back to keyword only without an embedding", async () => {
    m.generateEmbedding.mockResolvedValueOnce(null)
    m.queryRaw.mockResolvedValueOnce([{ id: "k1" }])
    m.noteFindMany.mockResolvedValueOnce([{ id: "k1", title: "K" }])
    const out = await searchNotes("ws1", "x")
    expect(out.searchType).toBe("keyword")
    expect(m.queryRaw).toHaveBeenCalledTimes(1)
    expect(out.results).toHaveLength(1)
  })
})

describe("GET /api/cron/embed-notes auth", () => {
  const SECRET = "cron-secret-of-at-least-32-characters" // gitleaks:allow (fictional test value)
  const call = (auth?: string) =>
    cronEmbedNotes(new Request("http://x/api/cron/embed-notes", { headers: auth ? { authorization: auth } : {} }))

  it("fails closed without CRON_SECRET, and rejects a wrong token", async () => {
    delete process.env.CRON_SECRET
    expect((await call("Bearer undefined")).status).toBe(401)
    process.env.CRON_SECRET = "s3cret"
    // Shorter than 32 characters: refused even when it matches.
    expect((await call("Bearer s3cret")).status).toBe(401)
    process.env.CRON_SECRET = SECRET
    expect((await call()).status).toBe(401)
    expect((await call("Bearer nope")).status).toBe(401)
    expect(m.queryRaw).not.toHaveBeenCalled()
  })

  it("runs the job with the right token (no key: skipped)", async () => {
    process.env.CRON_SECRET = SECRET
    delete process.env.OPENAI_API_KEY
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ skipped: "no_key" })
  })
})
