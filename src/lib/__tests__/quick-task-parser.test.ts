import { describe, expect, it } from "vitest"
import { parseQuickTask, type ParseContext } from "@/lib/quick-task-parser"

// Monday 5 October 2026
const ctx: ParseContext = {
  today: "2026-10-05",
  projects: [
    { id: "pr1", name: "Taxes" },
    { id: "pr2", name: "Impostos › IRS" },
    { id: "pr3", name: "Jurídico › Registo do contrato" },
    { id: "pr4", name: "Acme" },
  ],
  people: [
    { id: "p1", name: "Cecília Lima" },
    { id: "p2", name: "Miguel Torres" },
    { id: "p3", name: "Bruno" },
    { id: "p4", name: "Ana Souza" },
    { id: "p5", name: "Ana Lima" },
  ],
}

const parse = (t: string) => parseQuickTask(t, ctx)

describe("parseQuickTask — dates (English)", () => {
  it.each([
    ["Pay the rent today", "2026-10-05", "Pay the rent"],
    ["Pay the rent tomorrow", "2026-10-06", "Pay the rent"],
    ["Pay the rent day after tomorrow", "2026-10-07", "Pay the rent"],
    ["Call the bank on friday", "2026-10-09", "Call the bank"],
    ["Call the bank Friday", "2026-10-09", "Call the bank"],
    ["Weekly review monday", "2026-10-12", "Weekly review"], // today is Monday → next week
    ["Plan the trip next week", "2026-10-12", "Plan the trip"],
    ["Renew passport in 10 days", "2026-10-15", "Renew passport"],
    ["Send invoice 20/10", "2026-10-20", "Send invoice"],
    ["Send invoice 03/01", "2027-01-03", "Send invoice"], // already past this year → next year
    ["Send invoice 2026-11-02", "2026-11-02", "Send invoice"],
  ])("%s", (text, date, title) => {
    const r = parse(text)
    expect(r.date).toBe(date)
    expect(r.title).toBe(title)
    expect(r.kind).toBe("task")
  })
})

describe("parseQuickTask — dates (Portuguese)", () => {
  it.each([
    ["Pagar a renda hoje", "2026-10-05", "Pagar a renda"],
    ["Pagar a renda amanhã", "2026-10-06", "Pagar a renda"],
    ["Pagar a renda amanha", "2026-10-06", "Pagar a renda"],
    ["Pagar a renda depois de amanhã", "2026-10-07", "Pagar a renda"],
    ["Ligar ao banco sexta", "2026-10-09", "Ligar ao banco"],
    ["Ligar ao banco na sexta-feira", "2026-10-09", "Ligar ao banco"],
    ["Ligar ao banco até terça", "2026-10-06", "Ligar ao banco"],
    ["Ligar ao banco sábado", "2026-10-10", "Ligar ao banco"],
    ["Rever plano próxima semana", "2026-10-12", "Rever plano"],
    ["Rever plano semana que vem", "2026-10-12", "Rever plano"],
    ["Renovar passaporte daqui a 3 dias", "2026-10-08", "Renovar passaporte"],
  ])("%s", (text, date, title) => {
    const r = parse(text)
    expect(r.date).toBe(date)
    expect(r.title).toBe(title)
  })

  it("leaves text without a date alone", () => {
    expect(parse("Comprar pão")).toMatchObject({ date: null, title: "Comprar pão" })
  })
})

describe("parseQuickTask — #project and @person", () => {
  it("reads the mockup example: date and project", () => {
    const r = parse("Ligar à Cecília sobre o IRS amanhã #Impostos")
    expect(r).toMatchObject({ kind: "task", date: "2026-10-06", title: "Ligar à Cecília sobre o IRS" })
    expect(r.projects).toEqual([{ id: "pr2", name: "Impostos › IRS" }])
  })

  it("matches a multi-word project by its own name, accent-insensitive, longest first", () => {
    const r = parse("Preparar documentos #registo-do-contrato")
    expect(r.projects.map((p) => p.id)).toEqual(["pr3"])
    expect(r.title).toBe("Preparar documentos")
  })

  it("@person in the middle links the person; the task stays mine", () => {
    const r = parse("Review contract with @Bruno friday #Acme")
    expect(r).toMatchObject({ kind: "task", assignee: null, date: "2026-10-09", title: "Review contract with" })
    expect(r.people).toEqual([{ id: "p3", name: "Bruno" }])
    expect(r.projects.map((p) => p.id)).toEqual(["pr4"])
  })

  it("a text starting with @person is a follow-up for that person", () => {
    const r = parse("@Miguel enviar a certidão quarta")
    expect(r).toMatchObject({ kind: "followup", assignee: { id: "p2", name: "Miguel Torres" }, date: "2026-10-07", title: "enviar a certidão" })
  })

  it("matches a full name typed without spaces", () => {
    expect(parse("@CeciliaLima send the IRS papers").assignee?.id).toBe("p1")
  })

  it("keeps unknown and ambiguous tags in the title and reports them", () => {
    const r = parse("@Ana call about #Foo")
    expect(r.kind).toBe("task")
    expect(r.assignee).toBeNull()
    expect(r.unmatched).toEqual(["@Ana", "#Foo"])
    expect(r.title).toBe("@Ana call about #Foo")
  })

  it("a full name resolves the ambiguity", () => {
    expect(parse("@Ana Lima send the photos").assignee).toEqual({ id: "p5", name: "Ana Lima" })
  })
})
