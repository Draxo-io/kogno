// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { ProjectSelect, projectRows } from "@/components/focus/project-select"
import type { ProjectOption } from "@/hooks/use-projects"

const p = (id: string, name: string, parentId: string | null = null): ProjectOption => ({ id, name, parentId, hasChildren: false, isFavorite: id === "z", personIds: [] })
const projects = [
  p("z", "Viagens"),
  p("j2", "Jurídico › IMI Casa", "j"), p("j", "Jurídico"), p("j1", "Jurídico › Contrato Northwind", "j"),
  p("e", "Empreendedorismo"), p("e1", "Empreendedorismo › Contoso.pt", "e"),
]

describe("ProjectSelect (FOC-03)", () => {
  it("lists each project A–Z followed by its sub-projects A–Z", () => {
    expect(projectRows(projects).map((r) => r.label)).toEqual([
      "Empreendedorismo · whole project", "Contoso.pt",
      "Jurídico · whole project", "Contrato Northwind", "IMI Casa",
      "Viagens",
    ])
  })

  it("filters as you type, ignoring accents, and picks with Enter", () => {
    const onChange = vi.fn()
    render(<ProjectSelect projects={projects} value="" onChange={onChange} />)
    fireEvent.click(screen.getByRole("button"))
    const search = screen.getByRole("textbox", { name: "Search projects" })
    fireEvent.change(search, { target: { value: "xyz" } })
    expect(screen.queryAllByRole("option")).toHaveLength(0)
    fireEvent.change(search, { target: { value: "juridico imi" } })
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Jurídico › IMI Casa"])
    fireEvent.keyDown(search, { key: "Enter" })
    expect(onChange).toHaveBeenCalledWith("j2")
  })
})
