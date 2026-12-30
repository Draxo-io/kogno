import { describe, expect, it } from "vitest"
import { estimateTextWidth, packRows, rowCount, stickyLabelOffset, truncateLabel } from "../lane-packing"
import { laneLayout } from "@/components/milestones/milestone-lanes"
import type { LineItem, MilestoneItem } from "@/components/milestones/milestone-types"

describe("packRows", () => {
  it("boxes that do not overlap share a row; overlapping ones stack", () => {
    const r = packRows([
      { id: "a", start: 0, end: 100 },
      { id: "b", start: 50, end: 150 },
      { id: "c", start: 110, end: 200 },
      { id: "d", start: 160, end: 220 },
    ])
    expect(Object.fromEntries(r.map((x) => [x.id, x.row]))).toEqual({ a: 0, b: 1, c: 0, d: 1 })
    expect(rowCount(r)).toBe(2)
  })

  it("respects the gap and sorts by x, whatever the input order", () => {
    const r = packRows([{ id: "b", start: 103, end: 150 }, { id: "a", start: 0, end: 100 }], 6)
    expect(r.map((x) => [x.id, x.row])).toEqual([["a", 0], ["b", 1]])
    expect(packRows([{ id: "b", start: 106, end: 150 }, { id: "a", start: 0, end: 100 }], 6).every((x) => x.row === 0)).toBe(true)
  })

  it("reuses the first free row (greedy) and handles nothing", () => {
    const r = packRows([{ start: 0, end: 50 }, { start: 10, end: 300 }, { start: 20, end: 40 }, { start: 60, end: 70 }])
    expect(r.map((x) => x.row)).toEqual([0, 1, 2, 0])
    expect(packRows([])).toEqual([])
    expect(rowCount([])).toBe(0)
  })
})

describe("labels", () => {
  it("estimates ~6.5 px per character and truncates with an ellipsis", () => {
    expect(estimateTextWidth("abcd")).toBe(26)
    expect(truncateLabel("Short")).toBe("Short")
    const long = "Sentença da regulação das responsabilidades parentais transitada em julgado"
    const cut = truncateLabel(long, 160)
    expect(cut.endsWith("…")).toBe(true)
    expect(estimateTextWidth(cut)).toBeLessThanOrEqual(160)
    expect(long.startsWith(cut.slice(0, -1))).toBe(true)
  })

  it("a bar's name sticks to the visible left edge, but not past the bar's end", () => {
    expect(stickyLabelOffset(100, 500, 80, 0)).toBe(0) // bar fully in view
    expect(stickyLabelOffset(100, 500, 80, 300)).toBe(200) // bar began before the view
    expect(stickyLabelOffset(100, 500, 80, 590)).toBe(420) // near its end
    expect(stickyLabelOffset(100, 40, 80, 300)).toBe(0) // shorter than its name
  })
})

describe("laneLayout packing", () => {
  const ms = (id: string, date: string, title: string, extra: Partial<MilestoneItem> = {}): MilestoneItem => ({
    id, lineId: null, lineTitle: null, category: "FAMILY", kind: "SINGLE", date, datePrecision: "DAY", title, details: null, dose: null,
    evidence: null, project: null, restricted: false, createdVia: "web", ...extra,
  })
  const family = [
    ms("1", "2022-03-10", "Pedido de licença"),
    ms("2", "2022-09-20", "Divórcio decretado"),
    ms("3", "2023-01-15", "Filhos passam a viver comigo durante a semana"),
    ms("4", "2023-06-01", "Sentença da regulação das responsabilidades parentais"),
  ]

  function overlaps(pxPerYear: number) {
    const lane = laneLayout(family, [], "2026-10-07", pxPerYear).lanes.find((l) => l.category === "FAMILY")!
    const boxes = lane.dots.map((d) => ({ row: d.row, start: d.x * pxPerYear - 5, end: d.x * pxPerYear - 5 + 14 + d.textPx }))
    let clash = false
    for (const a of boxes) for (const b of boxes) if (a !== b && a.row === b.row && a.start < b.end && b.start < a.end) clash = true
    return { lane, clash }
  }

  it("close milestones never share a row with an overlapping label, at any zoom", () => {
    for (const z of [24, 48, 96, 192, 384]) expect(overlaps(z).clash).toBe(false)
  })

  it("zooming re-packs: more room → fewer rows", () => {
    expect(overlaps(24).lane.rows).toBe(4)
    expect(overlaps(384).lane.rows).toBeLessThan(overlaps(24).lane.rows)
    expect(overlaps(96).lane.dots.every((d) => d.text.length <= d.title.length)).toBe(true)
  })

  it("each line bar has its own row, with its full name and combined dose", () => {
    const lines: LineItem[] = ["a", "b"].map((id) => ({ id, title: id === "a" ? "Initech" : "Metformin", category: "HEALTH", kind: "MEDICATION", open: true, start: "2020-01-01", end: null, summary: "", restricted: false }))
    const health = [
      ms("s1", "2020-01-01", "Started Initech", { lineId: "a", lineTitle: "Initech", category: "HEALTH", kind: "START", dose: "10 mg + 16 mg" }),
      ms("s2", "2030-01-01", "Started Metformin", { lineId: "b", lineTitle: "Metformin", category: "HEALTH", kind: "START", dose: "50 mg" }),
    ]
    const lane = laneLayout(health, lines, "2031-01-01", 96).lanes.find((l) => l.category === "HEALTH")!
    expect(lane.bars.map((b) => b.row).sort()).toEqual([0, 1])
    expect(lane.bars.find((b) => b.lineId === "a")!.label).toBe("Initech · 10 mg + 16 mg")
    expect(lane.rows).toBe(2)
  })
})
