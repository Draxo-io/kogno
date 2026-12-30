import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  workspaceFindUnique: vi.fn(),
  runMcpWriteTool: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: { workspace: { findUnique: m.workspaceFindUnique } } }))
vi.mock("@/server/mcp-tools", () => ({ runMcpWriteTool: m.runMcpWriteTool }))

import { NextRequest } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { POST } from "@/app/api/internal/mcp/[tool]/route"

const TOKEN = "a".repeat(40)

describe("checkInternalToken", () => {
  it("accepts the configured token as a Bearer header", () => {
    expect(checkInternalToken(`Bearer ${TOKEN}`, TOKEN)).toBe(true)
    expect(checkInternalToken(`bearer   ${TOKEN}`, TOKEN)).toBe(true)
  })

  it("rejects a wrong, truncated, longer or missing token", () => {
    expect(checkInternalToken(`Bearer ${"b".repeat(40)}`, TOKEN)).toBe(false)
    expect(checkInternalToken(`Bearer ${TOKEN.slice(1)}`, TOKEN)).toBe(false)
    expect(checkInternalToken(`Bearer ${TOKEN}x`, TOKEN)).toBe(false)
    expect(checkInternalToken(TOKEN, TOKEN)).toBe(false) // no Bearer scheme
    expect(checkInternalToken(null, TOKEN)).toBe(false)
  })

  it("fails closed when no token, or a short one, is configured", () => {
    expect(checkInternalToken("Bearer ", "")).toBe(false)
    expect(checkInternalToken("Bearer x", undefined)).toBe(false)
    expect(checkInternalToken("Bearer short", "short")).toBe(false)
  })
})

function call(tool: string, body: unknown, auth: string | null = `Bearer ${TOKEN}`) {
  const req = new NextRequest(`http://app:3000/api/internal/mcp/${tool}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth && { authorization: auth }) },
    body: JSON.stringify(body),
  })
  return POST(req, { params: Promise.resolve({ tool }) })
}

describe("POST /api/internal/mcp/[tool]", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("INTERNAL_API_TOKEN", TOKEN)
    m.workspaceFindUnique.mockResolvedValue({ id: "ws1" })
  })

  it("returns 401 without the internal token and never runs the tool", async () => {
    const res = await call("create_task", { workspaceId: "ws1", args: {} }, "Bearer nope")
    expect(res.status).toBe(401)
    expect(m.runMcpWriteTool).not.toHaveBeenCalled()
  })

  it("requires an explicit, existing workspace", async () => {
    expect((await call("create_task", { args: {} })).status).toBe(400)
    m.workspaceFindUnique.mockResolvedValueOnce(null)
    expect((await call("create_task", { workspaceId: "ghost", args: {} })).status).toBe(403)
    expect(m.runMcpWriteTool).not.toHaveBeenCalled()
  })

  it("runs the tool in the given workspace and returns its payload", async () => {
    m.runMcpWriteTool.mockResolvedValue({ payload: { success: true, task_id: "t1" } })
    const res = await call("archive_task", { workspaceId: "ws1", args: { task_id: "t1" } })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ result: { success: true, task_id: "t1" } })
    expect(m.runMcpWriteTool).toHaveBeenCalledWith("ws1", "archive_task", { task_id: "t1" })
  })

  it("passes tool errors through and 404s unknown tools", async () => {
    m.runMcpWriteTool.mockResolvedValueOnce({ payload: { success: false, error: "Task not found" }, isError: true })
    expect(await (await call("archive_task", { workspaceId: "ws1", args: {} })).json()).toEqual({
      result: { success: false, error: "Task not found" },
      isError: true,
    })
    m.runMcpWriteTool.mockResolvedValueOnce(null)
    expect((await call("drop_tables", { workspaceId: "ws1", args: {} })).status).toBe(404)
  })
})
