import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  auditFindFirst: vi.fn(),
  auditUpdateMany: vi.fn(),
  workspaceUpdate: vi.fn(),
  workspaceFindMany: vi.fn(),
  statusUpsert: vi.fn(),
  archiveTask: vi.fn(),
  restoreTask: vi.fn(),
  archiveNote: vi.fn(),
  updateNote: vi.fn(),
  updateProject: vi.fn(),
  updateNotificationSettings: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    auditLog: { findFirst: m.auditFindFirst, updateMany: m.auditUpdateMany },
    workspace: { update: m.workspaceUpdate, findMany: m.workspaceFindMany },
    integrationStatus: { upsert: m.statusUpsert },
  },
}))
vi.mock("@/server/services/tasks", () => ({ archiveTask: m.archiveTask, restoreTask: m.restoreTask }))
vi.mock("@/server/services/notes", () => ({ archiveNote: m.archiveNote, updateNote: m.updateNote }))
vi.mock("@/server/services/projects", () => ({ archiveProject: vi.fn(), updateProject: m.updateProject }))
vi.mock("@/server/services/people", () => ({ archivePerson: vi.fn(), updatePerson: vi.fn() }))
vi.mock("@/server/services/routines", () => ({ archiveRoutine: vi.fn(), updateRoutine: vi.fn() }))
vi.mock("@/server/services/calendar-suggestions", () => ({ getNotificationSettings: vi.fn(), updateNotificationSettings: m.updateNotificationSettings }))

import { entityHref, undoAgentAction, undoKindOf } from "@/server/services/agent-activity"
import { recordBackupStatus, updateAccountSettings } from "@/server/services/settings"

beforeEach(() => vi.clearAllMocks())

describe("AI & MCP: agent activity (SET-01)", () => {
  it("only creations and archives can be undone, once", () => {
    expect(undoKindOf({ tool: "create_note", action: "write", entityType: "note", entityId: "n1" })).toBe("archive_created")
    expect(undoKindOf({ tool: "archive_task", action: "archive", entityType: "task", entityId: "t1" })).toBe("restore_archived")
    expect(undoKindOf({ tool: "update_task", action: "write", entityType: "task", entityId: "t1" })).toBeNull()
    expect(undoKindOf({ tool: "search", action: "read", entityType: null, entityId: null })).toBeNull()
    expect(undoKindOf({ tool: "create_note", action: "write", entityType: "note", entityId: "n1", undoneAt: new Date() })).toBeNull()
  })

  it("links to what was touched", () => {
    expect(entityHref("task", "t1")).toBe("/tasks?task=t1")
    expect(entityHref("person", "p1")).toBe("/people/p1")
    expect(entityHref(null, "x")).toBeNull()
  })

  it("undoing a creation archives it; undoing an archive restores it; both are marked", async () => {
    m.auditFindFirst.mockResolvedValueOnce({ id: "a1", tool: "create_note", action: "write", entityType: "note", entityId: "n1", undoneAt: null })
    await undoAgentAction("ws1", "a1")
    expect(m.auditFindFirst.mock.calls[0][0].where).toEqual({ id: "a1", workspaceId: "ws1" })
    expect(m.archiveNote).toHaveBeenCalledWith("ws1", "n1")
    expect(m.auditUpdateMany.mock.calls[0][0]).toMatchObject({ where: { id: "a1", workspaceId: "ws1" } })

    m.auditFindFirst.mockResolvedValueOnce({ id: "a2", tool: "archive_project", action: "archive", entityType: "project", entityId: "p1", undoneAt: null })
    await undoAgentAction("ws1", "a2")
    expect(m.updateProject).toHaveBeenCalledWith("ws1", "p1", { status: "ACTIVE" })
  })

  it("refuses foreign, undone or non-undoable entries", async () => {
    m.auditFindFirst.mockResolvedValueOnce(null)
    await expect(undoAgentAction("ws1", "x")).rejects.toMatchObject({ status: 404 })
    m.auditFindFirst.mockResolvedValueOnce({ id: "a", tool: "create_note", action: "write", entityType: "note", entityId: "n", undoneAt: new Date() })
    await expect(undoAgentAction("ws1", "a")).rejects.toMatchObject({ status: 400 })
    m.auditFindFirst.mockResolvedValueOnce({ id: "b", tool: "update_note", action: "write", entityType: "note", entityId: "n", undoneAt: null })
    await expect(undoAgentAction("ws1", "b")).rejects.toMatchObject({ status: 400 })
    expect(m.archiveNote).not.toHaveBeenCalled()
  })
})

describe("Settings → Account", () => {
  it("stores the date of birth at midnight UTC and validates it", async () => {
    await updateAccountSettings("ws1", { birthDate: "1980-03-15" })
    expect(m.workspaceUpdate.mock.calls[0][0]).toMatchObject({ where: { id: "ws1" } })
    expect(m.workspaceUpdate.mock.calls[0][0].data.birthDate.toISOString()).toBe("1980-03-15T00:00:00.000Z")
    await updateAccountSettings("ws1", { birthDate: null })
    expect(m.workspaceUpdate.mock.calls[1][0].data.birthDate).toBeNull()
    await expect(updateAccountSettings("ws1", { birthDate: "15/03/1980" })).rejects.toMatchObject({ status: 400 })
    await expect(updateAccountSettings("ws1", { birthDate: "2999-01-01" })).rejects.toMatchObject({ status: 400 })
  })

  it("accepts only real time zones", async () => {
    await updateAccountSettings("ws1", { timeZone: "America/Sao_Paulo" })
    expect(m.updateNotificationSettings).toHaveBeenCalledWith("ws1", { timeZone: "America/Sao_Paulo" })
    await expect(updateAccountSettings("ws1", { timeZone: "Mars/Olympus" })).rejects.toMatchObject({ status: 400 })
  })

  it("stores the dictation language (VOZ-02): pt, en or auto", async () => {
    await updateAccountSettings("ws1", { dictationLanguage: "en" })
    expect(m.workspaceUpdate.mock.calls[0][0]).toEqual({ where: { id: "ws1" }, data: { dictationLanguage: "en" } })
    await expect(updateAccountSettings("ws1", { dictationLanguage: "fr" })).rejects.toMatchObject({ status: 400 })
    expect(m.workspaceUpdate).toHaveBeenCalledTimes(1)
  })
})

describe("Settings → Privacy: backups status", () => {
  it("records the server's report for every workspace, sanitised", async () => {
    m.workspaceFindMany.mockResolvedValue([{ id: "ws1" }])
    await recordBackupStatus({ ok: true, lastDumpAt: "2026-10-06T11:07:00Z", hourlyCopies: 24.7, note: "x".repeat(400) })
    const arg = m.statusUpsert.mock.calls[0][0]
    expect(arg.where).toEqual({ workspaceId_integration: { workspaceId: "ws1", integration: "backup" } })
    expect(arg.create.lastResult).toMatchObject({ ok: true, lastDumpAt: "2026-10-06T11:07:00Z", hourlyCopies: 24, offsiteAt: null })
    expect(arg.create.lastResult.note).toHaveLength(300)
  })
})
