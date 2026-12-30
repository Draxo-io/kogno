import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { project: { findMany: m.findMany, findFirst: m.findFirst, create: m.create } } }))

import { leafProjectIds } from "@/server/services/project-leaf"

beforeEach(() => vi.clearAllMocks())

describe("leafProjectIds (PRJ-10): a parent only groups", () => {
  it("keeps sub-projects and projects without children", async () => {
    m.findMany.mockResolvedValueOnce([{ id: "contoso", slug: "empreendedorismo/contoso", _count: { children: 0 } }])
    expect(await leafProjectIds("ws1", ["contoso"])).toEqual(["contoso"])
    expect(m.findFirst).not.toHaveBeenCalled()
  })

  it("a parent goes to its Geral", async () => {
    m.findMany.mockResolvedValueOnce([{ id: "acme", slug: "acme", _count: { children: 9 } }])
    m.findFirst.mockResolvedValueOnce({ id: "acme-geral" })
    expect(await leafProjectIds("ws1", ["acme", "acme-geral"])).toEqual(["acme-geral"])
  })

  it("creates the Geral when the parent has none", async () => {
    m.findMany.mockResolvedValueOnce([{ id: "juridico", slug: "juridico", _count: { children: 14 } }]).mockResolvedValueOnce([])
    m.findFirst.mockResolvedValueOnce(null)
    m.create.mockResolvedValueOnce({ id: "juridico-geral" })
    expect(await leafProjectIds("ws1", ["juridico"])).toEqual(["juridico-geral"])
    expect(m.create.mock.calls[0][0].data).toMatchObject({ name: "Geral", slug: "juridico/geral", parentId: "juridico", createdVia: "SYSTEM" })
  })
})
