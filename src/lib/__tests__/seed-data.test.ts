import { describe, it, expect } from "vitest"
import { demoData } from "../../../prisma/seed"

const today = new Date("2026-10-18T12:00:00Z")

describe("demoData", () => {
  const d = demoData(today)

  it("has no health milestones", () => {
    expect(d.milestones.length).toBeGreaterThan(0)
    expect(d.milestones.every((m) => (m.category as string) !== "HEALTH")).toBe(true)
  })

  it("uses only fictional names and example domains", () => {
    const names = new Set(["Ana Costa", "Bruno Reis", "Chen Wei", "Maria Silva", "Daniel Park"])
    expect(d.people.every((p) => names.has(p.name) && p.email.endsWith(".example"))).toBe(true)
  })

  it("links tasks, notes and people only to existing keys", () => {
    const projects = new Set<string>(d.projects.map((p) => p.key))
    const people = new Set<string>(d.people.map((p) => p.key))
    for (const t of d.tasks) {
      expect(projects.has(t.project)).toBe(true)
      if ("person" in t && t.person) expect(people.has(t.person)).toBe(true)
    }
    for (const n of [...d.notes, ...d.meetings, d.agenda, d.undatedAgenda]) {
      expect(n.projects.every((k) => projects.has(k))).toBe(true)
      expect(n.people.every((k) => people.has(k))).toBe(true)
    }
    for (const p of d.projects) if (p.parent) expect(projects.has(p.parent)).toBe(true)
  })

  it("ties tasks to the meeting they were agreed in", () => {
    const meetings = new Set(d.meetings.map((m) => m.title))
    const linked = d.tasks.flatMap((t) => ("note" in t ? [t.note as string] : []))
    expect(linked.length).toBeGreaterThan(0)
    expect(linked.every((n) => meetings.has(n))).toBe(true)
  })

  it("has a mix of past, today and future task dates", () => {
    const dues = d.tasks.map((t) => t.due)
    expect(dues.some((x) => x < 0)).toBe(true)
    expect(dues.some((x) => x === 0)).toBe(true)
    expect(dues.some((x) => x > 0)).toBe(true)
  })
})
