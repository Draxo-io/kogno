import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => {
  const fn = () => vi.fn()
  return {
    project: { findFirst: fn(), findMany: fn(), create: fn(), update: fn(), updateMany: fn(), count: fn() },
    projectResource: { findFirst: fn(), findMany: fn(), count: fn(), create: fn(), update: fn(), updateMany: fn() },
    projectPerson: { findMany: fn(), createMany: fn(), deleteMany: fn() },
    taskProject: { findMany: fn(), createMany: fn(), deleteMany: fn() },
    noteProject: { findMany: fn(), createMany: fn(), deleteMany: fn() },
    routineProject: { findMany: fn(), createMany: fn(), deleteMany: fn() },
    timelineEntry: { findMany: fn(), updateMany: fn() },
    milestone: { findMany: fn(), updateMany: fn() },
    noteExtract: { findMany: fn(), updateMany: fn() },
    projectOperation: { create: fn(), findFirst: fn(), update: fn(), findMany: fn() },
    task: { findMany: fn() },
    workspace: { findUnique: fn() },
    executeRaw: fn(),
    queryRaw: fn(),
    logJournalEntry: fn(),
    createDriveFolder: fn(),
    writeKognoFile: fn(),
    driveFolderPath: fn(),
    archiveDriveFolder: fn(),
    updateTask: fn(),
  }
})

vi.mock("@/lib/prisma", () => {
  const prisma = {
    project: m.project, projectResource: m.projectResource, projectPerson: m.projectPerson,
    taskProject: m.taskProject, noteProject: m.noteProject, routineProject: m.routineProject,
    timelineEntry: m.timelineEntry, milestone: m.milestone, noteExtract: m.noteExtract, projectOperation: m.projectOperation,
    task: m.task, workspace: m.workspace, $executeRaw: m.executeRaw, $queryRaw: m.queryRaw,
    $transaction: (f: (tx: unknown) => unknown) => f(prisma),
  }
  return { prisma }
})
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))
vi.mock("@/lib/google-token", () => ({ googleFetch: vi.fn(), getGoogleAccount: vi.fn(), hasScope: vi.fn() }))
vi.mock("@/server/services/drive-folders", async (orig) => ({
  ...(await orig<typeof import("@/server/services/drive-folders")>()),
  createDriveFolder: m.createDriveFolder, writeKognoFile: m.writeKognoFile, driveFolderPath: m.driveFolderPath, archiveDriveFolder: m.archiveDriveFolder,
}))
vi.mock("@/server/services/tasks", () => ({ updateTask: m.updateTask }))

import { createProjectWithFolder, parseFolderChoice, suggestFolder } from "@/server/services/project-create"
import { applyOperation, parseOpParams, planOperation, undoOperation } from "@/server/services/project-operations"
import { archiveWithChecklist } from "@/server/services/project-archive"
import { DriveFolderError } from "@/server/services/drive-folders"
import { resolveProject } from "@/server/services/project-router"

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://kogno.app")
  vi.clearAllMocks()
  for (const t of [m.taskProject, m.noteProject, m.routineProject]) t.findMany.mockResolvedValue([])
  m.projectPerson.findMany.mockResolvedValue([])
  m.projectResource.findMany.mockResolvedValue([])
  m.projectResource.findFirst.mockResolvedValue(null)
  m.projectResource.count.mockResolvedValue(0)
  m.projectResource.create.mockImplementation(async ({ data }) => ({ id: "res1", ...data }))
  m.timelineEntry.findMany.mockResolvedValue([])
  m.milestone.findMany.mockResolvedValue([])
  m.noteExtract.findMany.mockResolvedValue([])
  m.project.findMany.mockResolvedValue([])
  m.project.count.mockResolvedValue(0)
  m.project.create.mockImplementation(async ({ data }) => ({ id: "new1", aliases: [], ...data }))
  m.project.update.mockImplementation(async ({ data }) => data)
  m.projectOperation.create.mockImplementation(async ({ data }) => ({ id: "op1", ...data }))
  m.workspace.findUnique.mockResolvedValue({ userId: "u1" })
  m.driveFolderPath.mockResolvedValue(null)
  m.queryRaw.mockResolvedValue([])
})

describe("UNI-09 create a project with its folder", () => {
  it("the folder choice is parsed; only the app's Picker flow may claim 'picked'", () => {
    expect(parseFolderChoice(undefined)).toBeNull()
    expect(parseFolderChoice({ mode: "none" })).toEqual({ mode: "none" })
    expect(parseFolderChoice({ mode: "new", parentUrl: "https://drive.google.com/drive/folders/PARENT_FOLDER_1" })).toEqual({ mode: "new", parentFolderId: "PARENT_FOLDER_1" })
    expect(parseFolderChoice({ mode: "existing", url: "https://drive.google.com/drive/folders/EXISTING_123", picked: true })).toMatchObject({ folderId: "EXISTING_123", picked: false })
    expect(parseFolderChoice({ mode: "existing", folderId: "EXISTING_123", picked: true }, { trustPicked: true })).toMatchObject({ picked: true })
    expect(() => parseFolderChoice({ mode: "elsewhere" })).toThrow(/new, existing or none/)
    expect(() => parseFolderChoice({ mode: "existing" })).toThrow(/folder id or link/)
  })

  it("new: creates the Drive folder inside the group's folder, then the project, the link and .kogno.json", async () => {
    m.project.findFirst.mockResolvedValue({ id: "g1", slug: "empreendedorismo", parentId: null }) // validateParent + slug parent
    m.projectResource.findFirst.mockImplementation(async ({ where }) => (where.projectId === "g1" && where.type === "DRIVE_FOLDER" ? { id: "gr", externalId: "GROUP_FOLDER", label: "Empreendedorismo", appAccess: true } : null))
    m.createDriveFolder.mockResolvedValue({ id: "NEW_FOLDER", name: "Fabrikam.app", url: "https://drive.google.com/drive/folders/NEW_FOLDER" })
    const r = await createProjectWithFolder("ws1", { name: "Fabrikam.app", parentId: "g1" }, { mode: "new" })
    expect(m.createDriveFolder).toHaveBeenCalledWith("ws1", "Fabrikam.app", "GROUP_FOLDER")
    expect(m.createDriveFolder.mock.invocationCallOrder[0]).toBeLessThan(m.project.create.mock.invocationCallOrder[0])
    expect(m.projectResource.create.mock.calls[0][0].data).toMatchObject({ type: "DRIVE_FOLDER", externalId: "NEW_FOLDER", appAccess: true })
    expect(m.writeKognoFile).toHaveBeenCalledWith("ws1", "NEW_FOLDER", { slug: "empreendedorismo/fabrikam-app", projectId: "new1", workspace: "kogno.app" })
    expect(r.folder).toMatchObject({ mode: "new", folderId: "NEW_FOLDER", kognoFile: "written" })
  })

  it("new, in a group without a Drive folder: asks to pick where (and creates nothing)", async () => {
    m.project.findFirst.mockResolvedValue({ id: "g1", slug: "g", parentId: null })
    await expect(createProjectWithFolder("ws1", { name: "X", parentId: "g1" }, { mode: "new" })).rejects.toMatchObject({ status: 409, details: { code: "not_accessible", reason: "parent_needed" } })
    expect(m.createDriveFolder).not.toHaveBeenCalled()
    expect(m.project.create).not.toHaveBeenCalled()
  })

  it("new: a Drive refusal (no permission) creates no project", async () => {
    m.createDriveFolder.mockRejectedValue(new DriveFolderError("scope_missing", "no"))
    await expect(createProjectWithFolder("ws1", { name: "Top" }, { mode: "new" })).rejects.toMatchObject({ status: 403, details: { code: "scope_missing", feature: "drive" } })
    expect(m.project.create).not.toHaveBeenCalled()
  })

  it("new with a picked parent for a folderless group: the group keeps that folder (chosen once)", async () => {
    m.project.findFirst.mockResolvedValue({ id: "g1", slug: "g", parentId: null })
    m.createDriveFolder.mockResolvedValue({ id: "NEW_FOLDER_2", name: "X", url: "https://drive.google.com/drive/folders/NEW_FOLDER_2" })
    await createProjectWithFolder("ws1", { name: "X", parentId: "g1" }, { mode: "new", parentFolderId: "PICKED_PARENT" })
    expect(m.createDriveFolder).toHaveBeenCalledWith("ws1", "X", "PICKED_PARENT")
    const groupLink = m.projectResource.create.mock.calls.map((c) => c[0].data).find((d) => d.projectId === "g1")
    expect(groupLink).toMatchObject({ externalId: "PICKED_PARENT", appAccess: true })
  })

  it("existing from the MCP (not picked): linked, but no .kogno.json is written", async () => {
    const r = await createProjectWithFolder("ws1", { name: "Y" }, { mode: "existing", folderId: "SOME_FOLDER_1", picked: false })
    expect(m.writeKognoFile).not.toHaveBeenCalled()
    expect(m.projectResource.create.mock.calls[0][0].data).toMatchObject({ externalId: "SOME_FOLDER_1", appAccess: false })
    expect(r.folder.kognoFile).toBe("skipped")
  })

  it("a failed .kogno.json is a warning, not an error", async () => {
    m.writeKognoFile.mockRejectedValue(new DriveFolderError("not_accessible", "nope"))
    const r = await createProjectWithFolder("ws1", { name: "Z" }, { mode: "existing", folderId: "PICKED_FOLDER", picked: true })
    expect(r.folder).toMatchObject({ kognoFile: "failed" })
    expect(r.folder.warning).toMatch(/not written/)
  })

  it("none: just the project", async () => {
    const r = await createProjectWithFolder("ws1", { name: "Loose" }, { mode: "none" })
    expect(r.folder).toEqual({ mode: "none" })
    expect(m.projectResource.create).not.toHaveBeenCalled()
  })

  it("suggestFolder: the group's folder, My Drive at the top level, or 'pick one'", async () => {
    expect(await suggestFolder("ws1", "A/B", null)).toMatchObject({ folderName: "A-B", inside: "My Drive", needsParent: false })
    m.project.findFirst.mockResolvedValue({ name: "Saúde" })
    expect(await suggestFolder("ws1", "Marta", "g1")).toMatchObject({ needsParent: true })
  })
})

describe("UNI-08 operations", () => {
  const src = { id: "p1", name: "Market Notes", slug: "market-notes", aliases: [] as string[], parentId: null as string | null, archivedAt: null, status: "ACTIVE", emailDomains: ["ii.com"], sensitivity: "NORMAL" }
  const tgt = { id: "t1", name: "Trade Notes", slug: "trade-notes", aliases: ["CT"], parentId: null as string | null, archivedAt: null, status: "ACTIVE", emailDomains: [] as string[], sensitivity: "NORMAL" }
  const snapshot = (p: typeof src) => ({ ...p, parent: null, _count: { children: 0, tasks: 2, notes: 1, people: 1, routines: 0 }, resources: [] })

  beforeEach(() => {
    m.project.findFirst.mockImplementation(async ({ where, select }) => {
      const row = where.id === "t1" ? tgt : where.id === "p1" ? src : null
      if (!row) return null
      return select?._count ? snapshot(row) : row
    })
  })

  it("parses parameters per kind", () => {
    expect(parseOpParams("RENAME", { name: " New " })).toEqual({ kind: "RENAME", name: "New" })
    expect(() => parseOpParams("DELETE", {})).toThrow(/kind must be/)
    expect(() => parseOpParams("SPLIT", { name: "N" })).toThrow(/Pick the tasks/)
  })

  it("plan writes nothing", async () => {
    const plan = await planOperation("ws1", "p1", { kind: "MERGE", intoProjectId: "t1" })
    expect(plan.kind).toBe("MERGE")
    expect(m.project.update).not.toHaveBeenCalled()
    expect(m.projectOperation.create).not.toHaveBeenCalled()
  })

  it("refuses a merge into itself or into one of its sub-projects", async () => {
    await expect(planOperation("ws1", "p1", { kind: "MERGE", intoProjectId: "p1" })).rejects.toThrow(/itself/)
    m.project.findFirst.mockImplementation(async ({ where, select }) => (where.id === "t1" ? { ...tgt, parentId: "p1" } : select?._count ? snapshot(src) : src))
    await expect(planOperation("ws1", "p1", { kind: "MERGE", intoProjectId: "t1" })).rejects.toThrow(/sub-projects/)
  })

  it("merge moves the links, keeps names and slug as aliases, archives the source, and stores the undo", async () => {
    m.taskProject.findMany.mockImplementation(async ({ where }) => (where.projectId === "p1" ? [{ taskId: "a" }, { taskId: "b" }] : [{ taskId: "b" }]))
    m.projectPerson.findMany.mockImplementation(async ({ where }) => (where.projectId === "p1" ? [{ personId: "x", role: "PARTNER" }] : []))
    const r = await applyOperation("ws1", "p1", { kind: "MERGE", intoProjectId: "t1" })
    expect(m.taskProject.createMany).toHaveBeenCalledWith({ data: [{ taskId: "a", projectId: "t1" }], skipDuplicates: true })
    expect(m.taskProject.deleteMany).toHaveBeenCalledWith({ where: { projectId: "p1", taskId: { in: ["a", "b"] } } })
    expect(m.projectPerson.createMany).toHaveBeenCalledWith({ data: [{ projectId: "t1", personId: "x", role: "PARTNER" }], skipDuplicates: true })
    const targetUpdate = m.project.update.mock.calls.find((c) => c[0].where.id === "t1")![0].data
    expect(targetUpdate.aliases).toEqual(["CT", "Market Notes", "market-notes"])
    expect(targetUpdate.emailDomains).toEqual(["ii.com"])
    expect(m.project.update.mock.calls.find((c) => c[0].where.id === "p1")![0].data).toMatchObject({ status: "ARCHIVED" })
    const stored = m.projectOperation.create.mock.calls[0][0].data
    expect(stored.undo).toMatchObject({ kind: "MERGE", targetId: "t1", tasks: { all: ["a", "b"], added: ["a"] } })
    expect(r).toMatchObject({ operationId: "op1", projectId: "t1" })
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "EDITED", "PROJECT", "p1", expect.objectContaining({ action: "operation", kind: "MERGE", operationId: "op1" }), expect.anything())
  })

  it("undo of a merge restores the links and only removes what the merge added", async () => {
    m.projectOperation.findFirst.mockResolvedValue({
      id: "op1", projectId: "p1", undoneAt: null,
      undo: {
        kind: "MERGE", targetId: "t1", tasks: { all: ["a", "b"], added: ["a"] }, notes: { all: [], added: [] }, routines: { all: [], added: [] },
        people: { all: [{ personId: "x", role: "PARTNER" }], added: ["x"] }, resourceIds: ["r1"], childIds: [], timelineIds: [], extractIds: [],
        targetAliases: ["CT"], targetDomains: [], sourceArchivedAt: null, sourceStatus: "ACTIVE",
      },
    })
    await undoOperation("ws1", "op1")
    expect(m.taskProject.createMany).toHaveBeenCalledWith({ data: [{ taskId: "a", projectId: "p1" }, { taskId: "b", projectId: "p1" }], skipDuplicates: true })
    expect(m.taskProject.deleteMany).toHaveBeenCalledWith({ where: { projectId: "t1", taskId: { in: ["a"] } } })
    expect(m.projectResource.updateMany).toHaveBeenCalledWith({ where: { workspaceId: "ws1", id: { in: ["r1"] } }, data: { projectId: "p1" } })
    expect(m.project.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { archivedAt: null, status: "ACTIVE" } })
    expect(m.projectOperation.update).toHaveBeenCalledWith({ where: { id: "op1" }, data: { undoneAt: expect.any(Date) } })
  })

  it("rename keeps the old name as an alias; undo refuses when it was renamed again since", async () => {
    await applyOperation("ws1", "p1", { kind: "RENAME", name: "Market Digest" })
    expect(m.project.update.mock.calls[0][0].data).toEqual({ name: "Market Digest", aliases: ["Market Notes"] })
    m.projectOperation.findFirst.mockResolvedValue({ id: "op1", projectId: "p1", undoneAt: null, undo: { kind: "RENAME", name: "Market Notes", aliases: [], appliedName: "Something else" } })
    await expect(undoOperation("ws1", "op1")).rejects.toMatchObject({ status: 409 })
  })

  it("an undone operation can't be undone twice", async () => {
    m.projectOperation.findFirst.mockResolvedValue({ id: "op1", projectId: "p1", undoneAt: new Date(), undo: {} })
    await expect(undoOperation("ws1", "op1")).rejects.toThrow(/already undone/)
  })
})

describe("UNI-07 archive with checklist", () => {
  beforeEach(() => {
    m.project.findFirst.mockImplementation(async ({ where }) => (where.id === "p1"
      ? {
          id: "p1", name: "Old project", archivedAt: null, _count: { children: 0 },
          resources: [
            { id: "d1", type: "DRIVE_FOLDER", label: "Mine", url: null, value: null, externalId: "F1", appAccess: true },
            { id: "d2", type: "DRIVE_FOLDER", label: "Theirs", url: null, value: null, externalId: "F2", appAccess: false },
            { id: "i1", type: "INFRA_SERVICE", label: "api", url: "https://api.x", value: null, externalId: null, appAccess: false },
          ],
        }
      : where.id === "q1" ? { id: "q1" } : null))
    m.task.findMany.mockResolvedValue([{ id: "t1", title: "T", projects: [{ projectId: "p1" }, { projectId: "z" }] }])
  })

  it("keep: archives only the project; Drive moves happen only when ticked and allowed", async () => {
    const r = await archiveWithChecklist("ws1", "p1", { archiveFolderResourceIds: ["d1", "d2"] })
    expect(m.updateTask).not.toHaveBeenCalled()
    expect(m.archiveDriveFolder).toHaveBeenCalledTimes(1)
    expect(m.archiveDriveFolder).toHaveBeenCalledWith("ws1", "F1")
    expect(r.drive).toEqual([
      { resourceId: "d1", label: "Mine", moved: true },
      expect.objectContaining({ resourceId: "d2", moved: false }),
    ])
    expect(r.manual[0]).toMatch(/api/)
  })

  it("move: open tasks leave this project for the chosen one, keeping their other projects", async () => {
    await archiveWithChecklist("ws1", "p1", { tasks: "move", moveToProjectId: "q1" })
    expect(m.updateTask).toHaveBeenCalledWith("ws1", "t1", { projectIds: ["z", "q1"] })
    expect(m.archiveDriveFolder).not.toHaveBeenCalled()
  })

  it("complete marks them done; move without a target is refused before anything changes", async () => {
    await archiveWithChecklist("ws1", "p1", { tasks: "complete" })
    expect(m.updateTask).toHaveBeenCalledWith("ws1", "t1", { status: "DONE" })
    vi.clearAllMocks()
    await expect(archiveWithChecklist("ws1", "p1", { tasks: "move" })).rejects.toThrow(/Choose the project/)
    expect(m.project.update).not.toHaveBeenCalled()
  })
})

describe("UNI-05 resolve_project", () => {
  beforeEach(() => {
    m.project.findMany.mockResolvedValue([
      { id: "k", name: "Kogno", slug: "kogno", aliases: [], emailDomains: ["kogno.app"], parentId: null, resources: [{ type: "LOCAL_FOLDER", url: null, value: "/Users/me/task-app", externalId: null, label: null }], people: [] },
      { id: "e", name: "Educação", slug: "educacao", aliases: [], emailDomains: [], parentId: null, resources: [], people: [] },
    ])
  })
  it("by path (NFD too), by email domain, by slug from .kogno.json", async () => {
    expect((await resolveProject("ws1", { path: "/Users/me/task-app/src" })).project?.slug).toBe("kogno")
    expect((await resolveProject("ws1", { email: "hello@kogno.app" })).project?.slug).toBe("kogno")
    expect((await resolveProject("ws1", { slug: "educacao", path: "/anywhere" })).project?.id).toBe("e")
  })
  it("an unlinked folder named like a project is suggested, not linked", async () => {
    const r = await resolveProject("ws1", { path: "/Users/me/Drive/Educação/notas".normalize("NFD") })
    expect(r.project).toBeNull()
    expect(r.suggestion?.slug).toBe("educacao")
  })
})
