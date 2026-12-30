import { describe, expect, it } from "vitest"
import { planMigration, renderReportMarkdown, type MigrationNoteRow } from "../note-markdown-migration"

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] })
const doc = (...content: unknown[]) => ({ type: "doc", content })

function row(id: string, body: unknown, bodyMd: string | null = null): MigrationNoteRow {
  return { id, workspaceId: "ws1", title: `Note ${id}`, body, bodyMd, archived: false }
}

describe("planMigration", () => {
  const rows = [
    row("md", doc(para("old")), "# already"),
    row("empty", null, null),
    row("blank", doc({ type: "paragraph" }), null),
    row("ok", doc(para("hello"), { type: "paragraph", content: [{ type: "mention", attrs: { id: "p1", label: "Ana" } }] }), null),
    row("cleared", doc(para("was here")), ""),
    row("weird", doc({ type: "iframe", attrs: { src: "x" } }, para("text")), null),
  ]
  const plan = planMigration(rows, new Map([["ws1", new Set(["p1"])]]))
  const byId = Object.fromEntries(plan.entries.map((e) => [e.id, e]))

  it("classifies every note", () => {
    expect(byId.md.status).toBe("already_markdown")
    expect(byId.md.bothFormats).toBe(true)
    expect(byId.empty.status).toBe("empty")
    expect(byId.blank.status).toBe("empty_body")
    expect(byId.ok.status).toBe("migrate")
    expect(byId.ok.markdown).toBe("hello\n\n@[Ana](person:p1)")
    expect(byId.cleared.status).toBe("migrate")
    expect(byId.cleared.bodyMdEmptyString).toBe(true)
    expect(byId.weird.status).toBe("lossy")
    expect(byId.weird.unknownTypes).toEqual(["node:iframe"])
  })

  it("counts", () => {
    expect(plan.counts).toMatchObject({
      total: 6, already_markdown: 1, empty: 1, empty_body: 1, migrate: 2, lossy: 1,
      bothFormats: 1, bodyMdEmptyString: 1, withUnknownTypes: 1,
    })
  })

  it("renders a Markdown report", () => {
    const md = renderReportMarkdown(plan, { mode: "dry-run", database: "localhost:5432/restore", generatedAt: "2026-10-05T00:00:00Z" })
    expect(md).toContain("| **To migrate (lossless)** | 2 |")
    expect(md).toContain("## Lossy conversions")
    expect(md).toContain("weird")
    expect(md).toContain('## bodyMd = "" but a legacy body exists')
  })
})
