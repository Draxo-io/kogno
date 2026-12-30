import { describe, expect, it } from "vitest"
import { completeParent, matchProjects, namesExistingProject, newProjectBody } from "../project-input"

const P = [
  { id: "e", name: "Empreendedorismo", hasChildren: true },
  { id: "b", name: "Empreendedorismo › Bulletin", parentId: "e" },
  { id: "k", name: "Empreendedorismo › Kogno.app", parentId: "e" },
  { id: "f", name: "Finanças", hasChildren: false },
]

describe("project-input (PRJ-09)", () => {
  it("Tab completes the group from a prefix, accents ignored", () => {
    expect(completeParent("empr", P)).toBe("Empreendedorismo › ")
    expect(completeParent("financ", P)).toBe("Finanças › ")
    expect(completeParent("Empreendedorismo › Bu", P)).toBeNull()
    expect(completeParent("zzz", P)).toBeNull()
  })
  it("finds by path, with > or ›", () => {
    expect(matchProjects("empreendedorismo > bul", P).map((p) => p.id)).toEqual(["b"])
    expect(matchProjects("bull", P).map((p) => p.id)).toEqual(["b"])
  })
  it("never offers to create an existing project again", () => {
    expect(namesExistingProject("Bulletin", P)).toBe(true)
    expect(namesExistingProject("Empreendedorismo › bulletin", P)).toBe(true)
    expect(namesExistingProject("Finanças › Bulletin", P)).toBe(false)
    expect(namesExistingProject("Bull", P)).toBe(false)
  })
  it("creates a sub-project under the typed group", () => {
    expect(newProjectBody("Empreendedorismo › Novo", P)).toEqual({ name: "Novo", parentId: "e" })
    expect(newProjectBody("Solto", P)).toEqual({ name: "Solto" })
  })
})
