import { beforeEach, describe, expect, it, vi } from "vitest"

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findMany },
    person: { findMany },
    task: { findMany },
    note: { findMany },
    routine: { findMany },
  },
}))

import { assertOwned, ForeignIdError, normalizeIds, rejectForeignIds } from "@/lib/workspace-guard"

beforeEach(() => {
  findMany.mockReset()
})

describe("normalizeIds", () => {
  it("accepts a single id, a list, null and undefined", () => {
    expect(normalizeIds("a")).toEqual(["a"])
    expect(normalizeIds(["a", "b", "a"])).toEqual(["a", "b"])
    expect(normalizeIds(null)).toEqual([])
    expect(normalizeIds(undefined)).toEqual([])
  })

  it("rejects non-string ids", () => {
    expect(() => normalizeIds([1])).toThrow(TypeError)
    expect(() => normalizeIds([{ id: "x" }])).toThrow(TypeError)
  })
})

describe("assertOwned", () => {
  it("does not query for empty input", async () => {
    await expect(assertOwned("ws1", "project", [])).resolves.toEqual([])
    await expect(assertOwned("ws1", "note", undefined)).resolves.toEqual([])
    expect(findMany).not.toHaveBeenCalled()
  })

  it("scopes the lookup by workspaceId", async () => {
    findMany.mockResolvedValue([{ id: "p1" }, { id: "p2" }])
    await expect(assertOwned("ws1", "project", ["p1", "p2", "p1"])).resolves.toEqual(["p1", "p2"])
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ["p1", "p2"] }, workspaceId: "ws1" },
      select: { id: true },
    })
  })

  it("throws ForeignIdError listing the ids outside the workspace", async () => {
    findMany.mockResolvedValue([{ id: "p1" }])
    const err = await assertOwned("ws1", "person", ["p1", "foreign"]).catch((e) => e)
    expect(err).toBeInstanceOf(ForeignIdError)
    expect(err.model).toBe("person")
    expect(err.ids).toEqual(["foreign"])
  })

  it("treats malformed ids as foreign", async () => {
    await expect(assertOwned("ws1", "task", [42])).rejects.toBeInstanceOf(ForeignIdError)
  })
})

describe("rejectForeignIds", () => {
  it("returns null when every group is owned", async () => {
    findMany.mockImplementation(async ({ where }) => where.id.in.map((id: string) => ({ id })))
    await expect(rejectForeignIds("ws1", { project: ["p1"], person: ["x"], note: "n1" })).resolves.toBeNull()
    expect(findMany).toHaveBeenCalledTimes(3)
  })

  it("returns a 400 response when any id is foreign", async () => {
    findMany.mockResolvedValueOnce([{ id: "p1" }]).mockResolvedValueOnce([])
    const res = await rejectForeignIds("ws1", { project: ["p1"], person: ["other-ws-person"] })
    expect(res?.status).toBe(400)
    await expect(res?.json()).resolves.toEqual({ error: "Invalid person reference" })
  })

  it("rethrows unexpected errors", async () => {
    findMany.mockRejectedValue(new Error("db down"))
    await expect(rejectForeignIds("ws1", { project: ["p1"] })).rejects.toThrow("db down")
  })
})
