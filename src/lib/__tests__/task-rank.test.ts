import { describe, expect, it } from "vitest"
import { byRank, rankForPriority, ranksForMove, type Ranked } from "../task-rank"

const r = (id: string, rank: number, createdAt = "2026-12-01"): Ranked => ({ id, rank, createdAt })
const apply = (list: Ranked[], ch: Record<string, number>) => list.map((x) => ({ ...x, rank: ch[x.id] ?? x.rank })).sort(byRank).map((x) => x.id)

describe("task-rank (TSK-22)", () => {
  it("priorities seed the score; new tasks 50", () => {
    expect([rankForPriority("HIGH"), rankForPriority("MEDIUM"), rankForPriority("LOW"), rankForPriority("NONE"), rankForPriority(undefined)]).toEqual([80, 70, 60, 50, 50])
  })
  it("moving between distinct neighbours changes only the moved task", () => {
    const list = [r("a", 80), r("b", 60), r("c", 40)]
    const ch = ranksForMove(list, 2, 1)
    expect(Object.keys(ch)).toEqual(["c"])
    expect(apply(list, ch)).toEqual(["a", "c", "b"])
  })
  it("to the top and to the bottom", () => {
    const list = [r("a", 80), r("b", 60), r("c", 40)]
    expect(apply(list, ranksForMove(list, 2, 0))).toEqual(["c", "a", "b"])
    expect(apply(list, ranksForMove(list, 0, 2))).toEqual(["b", "c", "a"])
  })
  it("inside a run of equal scores (even below the last 0-like one)", () => {
    const list = [r("a", 80), r("x", 40, "2026-12-05"), r("y", 40, "2026-12-04"), r("z", 40, "2026-12-03")].sort(byRank)
    expect(apply(list, ranksForMove(list, 1, 2))).toEqual(["a", "y", "x", "z"])
    expect(apply(list, ranksForMove(list, 1, 3))).toEqual(["a", "y", "z", "x"])
    expect(apply(list, ranksForMove(list, 3, 1))).toEqual(["a", "z", "x", "y"])
  })
})
