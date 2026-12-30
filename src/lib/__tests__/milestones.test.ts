import { describe, expect, it } from "vitest"
import {
  extractDate, formatMilestoneDate, inferCategory, isRestrictedMilestone, lineSegments, lineSummary, milestoneConfirmation,
  normalizeDose, parseDose, parseFuzzyDate, parseQuickMilestone, pickEnum, septenniumOf, septenniums, suggestFromNote, type LinePoint,
} from "@/lib/milestones"

const TODAY = "2026-10-07"

describe("parseFuzzyDate", () => {
  it.each([
    ["2024-03-15", { date: "2024-03-15", precision: "DAY" }],
    ["2024-03", { date: "2024-03-01", precision: "MONTH" }],
    ["2024", { date: "2024-01-01", precision: "YEAR" }],
    ["march 2024", { date: "2024-03-01", precision: "MONTH" }],
    ["Mar. 2024", { date: "2024-03-01", precision: "MONTH" }],
    ["março de 2024", { date: "2024-03-01", precision: "MONTH" }],
    ["15 march 2024", { date: "2024-03-15", precision: "DAY" }],
    ["15 de março de 2024", { date: "2024-03-15", precision: "DAY" }],
    ["March 15, 2024", { date: "2024-03-15", precision: "DAY" }],
    ["15/03/2024", { date: "2024-03-15", precision: "DAY" }],
    ["03/2024", { date: "2024-03-01", precision: "MONTH" }],
    ["today", { date: TODAY, precision: "DAY" }],
    ["yesterday", { date: "2026-10-06", precision: "DAY" }],
    ["in 2019", { date: "2019-01-01", precision: "YEAR" }],
    ["last month", { date: "2026-09-01", precision: "MONTH" }],
  ])("%s", (input, expected) => {
    expect(parseFuzzyDate(input, TODAY)).toEqual(expected)
  })

  it("a month without a year is the latest one not in the future", () => {
    expect(parseFuzzyDate("march", TODAY)).toEqual({ date: "2026-03-01", precision: "MONTH" })
    expect(parseFuzzyDate("december", TODAY)).toEqual({ date: "2025-12-01", precision: "MONTH" })
  })

  it("rejects garbage and impossible days", () => {
    expect(parseFuzzyDate("soon", TODAY)).toBeNull()
    expect(parseFuzzyDate("2024-02-31", TODAY)).toBeNull()
    expect(parseFuzzyDate("", TODAY)).toBeNull()
  })
})

describe("extractDate / formatMilestoneDate", () => {
  it("cuts the date and its separator out of a sentence", () => {
    expect(extractDate("Started Metformin 10 mg — Mar 2024", TODAY)).toMatchObject({ date: "2024-03-01", precision: "MONTH", rest: "Started Metformin 10 mg" })
    expect(extractDate("Moved to Lyon in March 2024", TODAY)).toMatchObject({ rest: "Moved to Lyon" })
    expect(extractDate("Mudei de casa para Lyon em março de 2024", TODAY)).toMatchObject({ date: "2024-03-01", rest: "Mudei de casa para Lyon" })
    expect(extractDate("no date here", TODAY)).toBeNull()
  })

  it("formats by precision", () => {
    expect(formatMilestoneDate("2024-03-15", "DAY")).toBe("15 Mar 2024")
    expect(formatMilestoneDate("2024-03-01", "MONTH")).toBe("Mar 2024")
    expect(formatMilestoneDate("2024-03-01", "MONTH", "long")).toBe("March 2024")
    expect(formatMilestoneDate(new Date("2024-01-01T00:00:00Z"), "YEAR")).toBe("2024")
  })
})

describe("parseQuickMilestone", () => {
  it("Started X 10 mg — Mar 2024 → a medication START", () => {
    expect(parseQuickMilestone("Started Metformin 10 mg — Mar 2024", TODAY)).toEqual({
      title: "Started Metformin 10 mg", kind: "START", category: "HEALTH", lineTitle: "Metformin", lineKind: "MEDICATION",
      dose: "10 mg", date: "2024-03-01", precision: "MONTH", dateFound: true,
    })
  })

  it("dose changes, said in several ways", () => {
    expect(parseQuickMilestone("Increased metformin to 20 mg in June 2024", TODAY)).toMatchObject({ kind: "CHANGE", lineTitle: "Metformin", dose: "20 mg", date: "2024-06-01" })
    expect(parseQuickMilestone("today the dose of Metformin went to 20 mg", TODAY)).toMatchObject({ kind: "CHANGE", lineTitle: "Metformin", dose: "20 mg", date: TODAY, dateFound: true })
    expect(parseQuickMilestone("Metformin is now 25 mg", TODAY)).toMatchObject({ kind: "CHANGE", lineTitle: "Metformin", dose: "25 mg", dateFound: false })
  })

  it("ends, moves, conditions and single events", () => {
    expect(parseQuickMilestone("Stopped taking metformin, Jan 2025", TODAY)).toMatchObject({ kind: "END", lineTitle: "Metformin", category: "HEALTH" })
    expect(parseQuickMilestone("Moved to Lyon — March 2024", TODAY)).toMatchObject({ kind: "START", lineTitle: "Lyon", category: "HOME" })
    expect(parseQuickMilestone("Mudei de casa para Lyon em março de 2024", TODAY)).toMatchObject({ kind: "START", lineTitle: "Lyon", category: "HOME", date: "2024-03-01" })
    expect(parseQuickMilestone("Diagnosed with hypertension 2019", TODAY)).toMatchObject({ kind: "START", lineTitle: "Hypertension", lineKind: "CONDITION", category: "HEALTH", precision: "YEAR" })
    expect(parseQuickMilestone("Sofia was born 12/05/2015", TODAY)).toMatchObject({ kind: "SINGLE", lineTitle: null, category: "FAMILY", date: "2015-05-12" })
  })

  it("no date said → today; empty → null", () => {
    expect(parseQuickMilestone("Got married", TODAY)).toMatchObject({ date: TODAY, dateFound: false, category: "RELATIONSHIPS" })
    expect(parseQuickMilestone("   ", TODAY)).toBeNull()
  })
})

describe("categories, doses, enums", () => {
  it("infers the area", () => {
    expect(inferCategory("New job at Acme")).toBe("WORK")
    expect(inferCategory("Lease signed for the flat")).toBe("HOME")
    expect(inferCategory("Trip to Japan")).toBeNull()
    expect(parseDose("Take 2,5 mg daily")).toBe("2.5 mg")
  })

  it("combined doses are kept whole", () => {
    expect(parseDose("10 mg + 16 mg")).toBe("10 mg + 16 mg")
    expect(parseDose("Initech 10mg+16mg daily")).toBe("10 mg + 16 mg")
    expect(parseDose("5 mg and 2,5 mg")).toBe("5 mg and 2.5 mg")
    expect(parseDose("Started Initech 10 mg, Mar 2024")).toBe("10 mg")
    expect(normalizeDose("10 mg + 16 mg")).toBe("10 mg + 16 mg")
    expect(normalizeDose("10 mg morning + 16 mg night")).toBe("10 mg morning + 16 mg night")
    expect(normalizeDose("  20mg ")).toBe("20 mg")
    expect(parseQuickMilestone("Started Initech 10 mg + 16 mg — Mar 2024", "2026-10-07")).toMatchObject({ kind: "START", lineTitle: "Initech", dose: "10 mg + 16 mg" })
    const pts: LinePoint[] = [{ id: "s", kind: "START", date: "2024-03-01", precision: "MONTH", dose: "10 mg + 16 mg", title: "s" }]
    expect(lineSummary("Initech", pts)).toBe("Initech: since March 2024; 10 mg + 16 mg from March 2024.")
  })
  it("pickEnum is case-insensitive with aliases", () => {
    expect(pickEnum(["HEALTH", "RELATIONSHIPS"] as const, "health")).toBe("HEALTH")
    expect(pickEnum(["HEALTH", "RELATIONSHIPS"] as const, "relationship")).toBe("RELATIONSHIPS")
    expect(pickEnum(["HEALTH"] as const, "nope")).toBeUndefined()
  })
  it("health is restricted", () => {
    expect(isRestrictedMilestone({ category: "HEALTH" })).toBe(true)
    expect(isRestrictedMilestone({ category: "HOME" })).toBe(false)
    expect(isRestrictedMilestone({ category: "HOME", projectRestricted: true })).toBe(true)
  })
})

describe("lines", () => {
  const p = (id: string, kind: LinePoint["kind"], date: string, dose: string | null = null, precision: LinePoint["precision"] = "MONTH"): LinePoint => ({ id, kind, date, dose, precision, title: id })

  it("answers since when and in what doses", () => {
    const pts = [p("c", "CHANGE", "2024-06-01", "20 mg"), p("s", "START", "2024-03-01", "10 mg")]
    expect(lineSummary("Metformin", pts)).toBe("Metformin: since March 2024; 10 mg from March 2024, 20 mg from June 2024.")
  })

  it("an ended line, and restarts", () => {
    const pts = [p("s1", "START", "2020-01-01"), p("e1", "END", "2021-01-01"), p("s2", "START", "2023-05-01")]
    expect(lineSegments(pts)).toHaveLength(2)
    expect(lineSummary("Lyon", pts)).toBe("Lyon: since May 2023 (2 periods).")
    expect(lineSummary("Job", [p("s", "START", "2020-01-01"), p("e", "END", "2022-02-01")], "short")).toBe("Job: from Jan 2020 to Feb 2022.")
  })
})

describe("septenniums", () => {
  it("blocks of seven years from birth up to today", () => {
    const blocks = septenniums("1980-03-15", TODAY)
    expect(blocks).toHaveLength(7) // 0–7 … 42–49 (46 today)
    expect(blocks[0]).toMatchObject({ fromAge: 0, toAge: 7, start: "1980-03-15", end: "1987-03-15", current: false })
    expect(blocks[6]).toMatchObject({ fromAge: 42, toAge: 49, current: true })
    expect(septenniumOf(blocks, "1990-01-01")).toBe(1)
    expect(septenniumOf(blocks, "1970-01-01")).toBeNull()
  })
  it("29 February birthdays", () => {
    expect(septenniums("2000-02-29", "2010-01-01")[1].start).toBe("2007-02-28")
  })
})

describe("milestoneConfirmation", () => {
  it("says what and where in one sentence", () => {
    expect(milestoneConfirmation({ title: "x", kind: "CHANGE", category: "HEALTH", lineTitle: "Metformin", dose: "20 mg", date: "2024-06-01", precision: "MONTH" }))
      .toBe("Saved in Milestones › Health: Metformin changed to 20 mg, June 2024.")
    expect(milestoneConfirmation({ title: "Sofia was born", kind: "SINGLE", category: "FAMILY", date: "2015-05-12", precision: "DAY" }))
      .toBe("Saved in Milestones › Family: Sofia was born, 12 May 2015.")
  })
})

describe("suggestFromNote", () => {
  it("a prescription → start the medicine", () => {
    const s = suggestFromNote({ title: "Consulta Dr. Silva", body: "Receita: Metformina 50 mg, toma diária", date: "2026-09-20" }, TODAY)
    expect(s?.reason).toBe("prescription")
    expect(s?.text).toBe("Started Metformina 50 mg — 20 Sep 2026")
    expect(s?.parsed).toMatchObject({ kind: "START", category: "HEALTH", lineTitle: "Metformina", dose: "50 mg" })
  })
  it("a move, a lease, an appointment", () => {
    expect(suggestFromNote({ title: "Mudança", body: "We moved to Lyon", date: "2024-03-02" }, TODAY)?.parsed).toMatchObject({ kind: "START", category: "HOME", lineTitle: "Lyon" })
    expect(suggestFromNote({ title: "Contrato de arrendamento Rua X", body: "", date: null }, TODAY)?.parsed).toMatchObject({ category: "HOME", kind: "START" })
    expect(suggestFromNote({ title: "Appointment with cardiologist", body: "", date: "2026-10-01" }, TODAY)?.parsed).toMatchObject({ category: "HEALTH", kind: "SINGLE" })
  })
  it("an ordinary note → nothing", () => {
    expect(suggestFromNote({ title: "Weekly sync", body: "Discussed the roadmap", date: null }, TODAY)).toBeNull()
  })
})
