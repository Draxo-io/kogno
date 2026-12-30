import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  createTask: vi.fn(),
  createFollowUp: vi.fn(),
  resolvePersonByName: vi.fn(),
  archiveTask: vi.fn(),
  createPerson: vi.fn(),
  resolveProjectByName: vi.fn(),
  routeForWorkspace: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/server/services/tasks", () => ({ createTask: m.createTask, createFollowUp: m.createFollowUp, archiveTask: m.archiveTask, updateTask: vi.fn() }))
vi.mock("@/server/services/people", () => ({
  createPerson: m.createPerson, updatePerson: vi.fn(), archivePerson: vi.fn(), resolvePersonByName: m.resolvePersonByName,
}))
vi.mock("@/server/services/projects", () => ({
  resolveProjectByName: m.resolveProjectByName, createProject: vi.fn(), updateProject: vi.fn(), archiveProject: vi.fn(),
}))

// UNI-04: without project_name the router decides; here it never is certain.
vi.mock("@/server/services/project-router", () => ({
  routeForWorkspace: m.routeForWorkspace, personIdsForEmails: vi.fn(async () => []), resolveProject: vi.fn(),
}))

import { runMcpWriteTool } from "@/server/mcp-tools"
import { notFound } from "@/server/services/errors"

beforeEach(() => {
  vi.clearAllMocks()
  m.routeForWorkspace.mockResolvedValue({ projectIds: [], rule: "review", needsReview: true, candidates: [], reason: "no rule matched" })
})

describe("MCP write tools on the service layer", () => {
  it("create_task keeps its output shape, with dates as YYYY-MM-DD", async () => {
    m.resolveProjectByName.mockResolvedValue({ pick: { id: "pr1", name: "Umbra", label: "Umbra" }, candidates: ["Umbra"] })
    m.createTask.mockResolvedValue({
      id: "t1", title: "Pay", priority: "HIGH",
      dueDate: new Date("2026-10-07T00:00:00Z"), scheduledDate: null,
    })

    const res = await runMcpWriteTool("ws1", "create_task", { title: "Pay", priority: "HIGH", due_date: "2026-10-07", project_name: "umbra" })

    expect(m.createTask).toHaveBeenCalledWith(
      "ws1",
      expect.objectContaining({ title: "Pay", dueDate: "2026-10-07", projectIds: ["pr1"], source: "human", createdVia: "MCP" }),
      { origin: "mcp" },
    )
    expect(res).toEqual({
      payload: {
        success: true,
        task: { id: "t1", title: "Pay", priority: "HIGH", dueDate: "2026-10-07", scheduledDate: null, project: { id: "pr1", name: "Umbra" } },
        // VOZ-01: one spoken sentence of what was saved and where (additive)
        confirmation: "Saved in Tasks: “Pay”, due Wednesday 7 October, in Umbra.",
      },
    })
  })

  it("create_task with assignee_name creates a follow-up (backward compatible extension)", async () => {
    m.resolvePersonByName.mockResolvedValue({ pick: { id: "p1", name: "Ana Lima" }, candidates: [] })
    m.createFollowUp.mockResolvedValue({ id: "f1", title: "Send contract", priority: "NONE", dueDate: new Date("2026-10-09T00:00:00Z"), scheduledDate: new Date("2026-10-10T00:00:00Z") })
    const res = await runMcpWriteTool("ws1", "create_task", { title: "Send contract", due_date: "2026-10-09", assignee_name: "Ana" })
    expect(m.createTask).not.toHaveBeenCalled()
    expect(m.createFollowUp.mock.calls[0][1]).toMatchObject({ title: "Send contract", assigneePersonId: "p1", dueDate: "2026-10-09", source: "human", createdVia: "MCP" })
    expect(res?.payload).toMatchObject({ success: true, task: { id: "f1", kind: "follow_up", assignee: { id: "p1", name: "Ana Lima" }, scheduledDate: "2026-10-10" } })
    expect((res?.payload as { confirmation: string }).confirmation).toBe("Saved in Follow-ups: Ana Lima will deliver “Send contract” by Friday 9 October; I'll remind you on Saturday 10 October.")
  })

  it("an unresolved assignee_name creates the user's own task and is reported", async () => {
    m.resolvePersonByName.mockResolvedValue({ pick: null, candidates: ["Ana Lima", "Ana Souza"] })
    m.createTask.mockResolvedValue({ id: "t3", title: "X", priority: "NONE", dueDate: null, scheduledDate: null })
    const res = await runMcpWriteTool("ws1", "create_task", { title: "X", assignee_name: "Ana" })
    expect(m.createFollowUp).not.toHaveBeenCalled()
    expect(res?.payload).toMatchObject({ unmatched_assignee: [{ name: "Ana", candidates: ["Ana Lima", "Ana Souza"] }] })
  })

  it("reports an ambiguous project instead of linking the first match", async () => {
    m.resolveProjectByName.mockResolvedValue({ pick: null, candidates: ["Casa A", "Casa B"] })
    m.createTask.mockResolvedValue({ id: "t2", title: "X", priority: "NONE", dueDate: null, scheduledDate: null })
    const res = await runMcpWriteTool("ws1", "create_task", { title: "X", project_name: "casa" })
    expect(m.createTask.mock.calls[0][1].projectIds).toEqual([])
    expect(res?.payload).toMatchObject({ task: { project: null }, unmatched_projects: [{ name: "casa", candidates: ["Casa A", "Casa B"] }] })
  })

  it("maps a missing or foreign id to the historical '<Entity> not found' error", async () => {
    m.archiveTask.mockRejectedValue(notFound())
    expect(await runMcpWriteTool("ws1", "archive_task", { task_id: "other-ws" })).toEqual({
      payload: { success: false, error: "Task not found" },
      isError: true,
    })
  })

  it("create_person reuses an identical name and reports how it matched", async () => {
    m.createPerson.mockResolvedValue({ status: "existing", matchedBy: "name", person: { id: "p1", name: "Ana Lima", threeLetterCode: "ANA" } })
    const res = await runMcpWriteTool("ws1", "create_person", { name: "ana lima" })
    expect(m.createPerson.mock.calls[0][2]).toEqual({ onNameConflict: "reuseExact" })
    expect(res?.payload).toEqual({
      success: true, existed: true, matched_by: "name", person: { id: "p1", name: "Ana Lima", threeLetterCode: "ANA" },
      confirmation: "Ana Lima was already in People; nothing new saved.",
    })
  })

  it("returns null for tools it does not implement", async () => {
    expect(await runMcpWriteTool("ws1", "get_tasks", {})).toBeNull()
    expect(await runMcpWriteTool("ws1", "__proto__", {})).toBeNull()
  })
})
