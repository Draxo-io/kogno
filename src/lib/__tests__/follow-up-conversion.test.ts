import { describe, expect, it } from "vitest"
import { looksLikeFollowUp, planConversion, renderConversionReport, suggestTitle, type ConversionTaskRow } from "@/lib/follow-up-conversion"

const row = (id: string, title: string, people: string[], extra: Partial<ConversionTaskRow> = {}): ConversionTaskRow => ({
  id, workspaceId: "ws1", title, status: "NOT_DONE", archived: false, assigneePersonId: null,
  people: people.map((name, i) => ({ id: `${id}-p${i}`, name })), ...extra,
})

describe("follow-up conversion plan", () => {
  it("recognises the prefixes, in English and Portuguese", () => {
    for (const t of ["Follow up Ana: contract", "Follow-up viagem", "followup x", "Aguardar certidão", "Cobrar o Miguel"]) expect(looksLikeFollowUp(t)).toBe(true)
    for (const t of ["Review follow-up process", "Call Ana", "Cobranças do mês"]) expect(looksLikeFollowUp(t)).toBe(false)
  })

  it("converts open matches with exactly one person; reports the rest; skips done, archived and follow-ups", () => {
    const plan = planConversion([
      row("a", "Follow up Miguel: certidão de registo", ["Miguel Torres"]),
      row("b", "Aguardar balancete", []),
      row("c", "Cobrar proposta", ["Ana", "Rui"]),
      row("d", "Follow up done", ["Ana"], { status: "DONE" }),
      row("e", "Follow up archived", ["Ana"], { archived: true }),
      row("f", "Follow up already", ["Ana"], { assigneePersonId: "x" }),
      row("g", "Call the bank", ["Ana"]),
    ])
    expect(plan.counts).toEqual({ candidates: 3, convert: 1, no_person: 1, several_people: 1 })
    expect(plan.entries[0]).toMatchObject({ id: "a", status: "convert", assignee: { name: "Miguel Torres" }, suggestedTitle: "Certidão de registo" })
    const md = renderConversionReport(plan, { mode: "dry-run", database: "x/y", generatedAt: "now", rename: false })
    expect(md).toContain("| Follow up Miguel: certidão de registo | Miguel Torres | Certidão de registo |")
    expect(md).toContain("| Cobrar proposta | several people | Ana, Rui |")
  })

  it("suggests a title without the prefix and the person's name", () => {
    expect(suggestTitle("Cobrar o Miguel sobre o depósito", "Miguel Torres")).toBe("Sobre o depósito")
    expect(suggestTitle("Follow-up: viagem Itália")).toBe("Viagem Itália")
    expect(suggestTitle("Follow up")).toBe("Follow up")
  })
})
