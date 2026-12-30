import { beforeEach, describe, expect, it, vi } from "vitest"

const { findFirst, findMany, create } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findMany: vi.fn(),
  create: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: { person: { findFirst, findMany, create } },
}))

import { checkPersonDuplicate, nameConflict } from "@/lib/people-dedup"
import { createPerson } from "@/server/services/people"

beforeEach(() => {
  vi.clearAllMocks()
  findFirst.mockResolvedValue(null)
  findMany.mockResolvedValue([])
})

describe("nameConflict (NOT-07)", () => {
  it("does not flag a one-word contact contained in the new name", () => {
    expect(nameConflict("Fernando Matos", "Fernando")).toBeNull()
    expect(nameConflict("Bruno Tavares", "Bruno")).toBeNull()
  })

  it("flags identical full names, ignoring case, accents and spacing", () => {
    expect(nameConflict("João  Silva", "joao silva")).toBe("exact")
  })

  it("flags very similar full names (Dice >= 0.8)", () => {
    expect(nameConflict("Fernando Matoss", "Fernando Matos")).toBe("similar")
  })

  it("ignores unrelated names and too-short input", () => {
    expect(nameConflict("Maria Costa", "Fernando Matos")).toBeNull()
    expect(nameConflict("Jo", "Jo")).toBeNull()
  })
})

describe("checkPersonDuplicate", () => {
  it("creates 'Fernando Matos' without asking when only 'Fernando' exists", async () => {
    findMany.mockResolvedValue([
      { id: "p1", name: "Fernando", email: null },
      { id: "p2", name: "Fernando Pessoa", email: null },
    ])
    expect(await checkPersonDuplicate("ws1", "Fernando Matos")).toEqual({ type: "ok" })
  })

  it("raises a name conflict for the identical full name, exact candidates first", async () => {
    findMany.mockResolvedValue([
      { id: "p2", name: "Fernando Matoss", email: null },
      { id: "p1", name: "Fernando Matos", email: null },
    ])
    const res = await checkPersonDuplicate("ws1", "fernando matos")
    expect(res.type).toBe("name_conflict")
    if (res.type !== "name_conflict") return
    expect(res.candidates.map((c) => [c.id, c.exact])).toEqual([["p1", true], ["p2", false]])
  })

  it("hard-blocks the same email, scoped by workspace", async () => {
    findFirst.mockResolvedValue({ id: "p9", name: "Ana", email: "ana@x.pt" })
    const res = await checkPersonDuplicate("ws1", "Someone Else", " ANA@x.pt ")
    expect(res).toEqual({ type: "email_duplicate", existing: { id: "p9", name: "Ana", email: "ana@x.pt" } })
    expect(findFirst.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null })
  })

  it("hard-blocks the same phone on its last 9 digits, secondary phones included", async () => {
    findMany.mockResolvedValue([
      { id: "p3", name: "Bia", email: null, phone: null, phones: [{ value: "+55 11 99973-6922" }] },
    ])
    const res = await checkPersonDuplicate("ws1", "Beatriz", null, "11999736922")
    expect(res.type).toBe("phone_duplicate")
  })
})

describe("createPerson policies", () => {
  it("returns the candidates when asked to ('ask')", async () => {
    findMany.mockResolvedValue([{ id: "p1", name: "Fernando Matos", email: null }])
    const res = await createPerson("ws1", { name: "Fernando Matos" })
    expect(res.status).toBe("name_conflict")
    expect(create).not.toHaveBeenCalled()
  })

  it("reuses the identical name and creates despite mere similarity ('reuseExact', MCP)", async () => {
    findMany.mockResolvedValueOnce([{ id: "p1", name: "Fernando Matos", email: null }])
    findFirst.mockResolvedValueOnce({ id: "p1", name: "Fernando Matos" })
    const reused = await createPerson("ws1", { name: "Fernando Matos" }, { onNameConflict: "reuseExact" })
    expect(reused).toMatchObject({ status: "existing", matchedBy: "name" })

    findMany
      .mockResolvedValueOnce([{ id: "p2", name: "Fernando Matoss", email: null }]) // dedup scan
      .mockResolvedValueOnce([]) // three-letter codes in use
    create.mockImplementation(async ({ data }) => ({ id: "new", ...data }))
    const created = await createPerson("ws1", { name: "Fernando Matos" }, { onNameConflict: "reuseExact" })
    expect(created.status).toBe("created")
    if (created.status !== "created") return
    expect(created.similar.map((c) => c.id)).toEqual(["p2"])
    expect(create.mock.calls[0][0].data).toMatchObject({ workspaceId: "ws1", name: "Fernando Matos", threeLetterCode: "FER" })
  })
})
