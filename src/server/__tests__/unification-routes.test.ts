import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  createProjectWithFolder: vi.fn(),
  suggestFolder: vi.fn(),
  createProject: vi.fn(),
  planOperation: vi.fn(),
  applyOperation: vi.fn(),
  resolveProject: vi.fn(),
  routeForWorkspace: vi.fn(),
  personIdsForEmails: vi.fn(),
  projectContextMarkdown: vi.fn(),
  workspaceForContextKey: vi.fn(),
  createNote: vi.fn(),
  addNoteLinks: vi.fn(),
  projectFindFirst: vi.fn(),
  projectFindMany: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: { project: { findFirst: m.projectFindFirst, findMany: m.projectFindMany } } }))
vi.mock("@/lib/session", () => ({ getWorkspaceId: async () => "ws1" }))
vi.mock("@/lib/journal", () => ({ logJournalEntry: vi.fn() }))
vi.mock("@/server/services/project-create", async (orig) => ({
  ...(await orig<typeof import("@/server/services/project-create")>()),
  createProjectWithFolder: m.createProjectWithFolder, suggestFolder: m.suggestFolder,
}))
vi.mock("@/server/services/projects", () => ({
  createProject: m.createProject, updateProject: vi.fn(), archiveProject: vi.fn(), addProjectMember: vi.fn(), removeProjectMember: vi.fn(),
  resolveProjectByName: vi.fn(async () => ({ pick: null, candidates: [] })), effectiveSensitivity: () => "NORMAL",
}))
vi.mock("@/server/services/project-operations", async (orig) => ({
  ...(await orig<typeof import("@/server/services/project-operations")>()),
  planOperation: m.planOperation, applyOperation: m.applyOperation,
}))
vi.mock("@/server/services/project-router", () => ({
  resolveProject: m.resolveProject, routeForWorkspace: m.routeForWorkspace, personIdsForEmails: m.personIdsForEmails,
}))
vi.mock("@/server/services/project-context", async (orig) => ({
  ...(await orig<typeof import("@/server/services/project-context")>()),
  projectContextMarkdown: m.projectContextMarkdown,
}))
vi.mock("@/server/context-auth", () => ({ workspaceForContextKey: m.workspaceForContextKey }))
vi.mock("@/server/services/notes", () => ({ createNote: m.createNote, addNoteLinks: m.addNoteLinks, updateNote: vi.fn(), archiveNote: vi.fn() }))
vi.mock("@/server/services/people", () => ({ resolvePersonByName: vi.fn(async () => ({ pick: null, candidates: [] })), createPerson: vi.fn(), updatePerson: vi.fn(), archivePerson: vi.fn() }))

import { NextRequest } from "next/server"
import { POST as createProjectRoute } from "@/app/api/projects/route"
import { POST as operationsRoute } from "@/app/api/projects/[id]/operations/route"
import { GET as contextRoute } from "@/app/api/context/route"
import { GET as resolveRoute } from "@/app/api/context/resolve/route"
import { runMcpWriteTool } from "@/server/mcp-tools"

const post = (url: string, body: unknown) => new NextRequest(`http://app${url}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } })
const get = (url: string) => new NextRequest(`http://app${url}`, { headers: { Authorization: "Bearer ms_0123456789abcdef" } })
const params = <T,>(v: T) => ({ params: Promise.resolve(v) })

beforeEach(() => {
  vi.clearAllMocks()
  m.workspaceForContextKey.mockResolvedValue("ws1")
  m.routeForWorkspace.mockResolvedValue({ projectIds: [], rule: "review", needsReview: true, candidates: [], reason: "" })
  m.personIdsForEmails.mockResolvedValue([])
})

describe("UNI-09 POST /api/projects", () => {
  it("requires the folder step", async () => {
    const res = await createProjectRoute(post("/api/projects", { name: "X" }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "folder_required" })
    expect(m.createProjectWithFolder).not.toHaveBeenCalled()
  })
  it("passes the choice (picked folders are trusted from the app) and returns what happened to the folder", async () => {
    m.createProjectWithFolder.mockResolvedValue({ project: { id: "p1", name: "X", slug: "x" }, folder: { mode: "existing", kognoFile: "written" } })
    const res = await createProjectRoute(post("/api/projects", { name: "X", folder: { mode: "existing", folderId: "FOLDER_ABCDEF", picked: true } }))
    expect(res.status).toBe(201)
    expect(m.createProjectWithFolder.mock.calls[0][2]).toMatchObject({ mode: "existing", folderId: "FOLDER_ABCDEF", picked: true })
    expect(await res.json()).toMatchObject({ id: "p1", folder: { kognoFile: "written" } })
  })
})

describe("UNI-08 POST /api/projects/<id>/operations", () => {
  it("dryRun returns the plan; without confirm nothing is applied", async () => {
    m.planOperation.mockResolvedValue({ kind: "RENAME", kogno: ["x"], fs: [], manual: [], warnings: [] })
    const dry = await operationsRoute(post("/api/projects/p1/operations", { kind: "RENAME", name: "New", dryRun: true }), params({ id: "p1" }))
    expect((await dry.json()).plan.kind).toBe("RENAME")
    const noConfirm = await operationsRoute(post("/api/projects/p1/operations", { kind: "RENAME", name: "New" }), params({ id: "p1" }))
    expect(noConfirm.status).toBe(400)
    expect(m.applyOperation).not.toHaveBeenCalled()
  })
  it("confirm applies", async () => {
    m.applyOperation.mockResolvedValue({ operationId: "op1", plan: {}, projectId: "p1" })
    const res = await operationsRoute(post("/api/projects/p1/operations", { kind: "PROMOTE", confirm: true }), params({ id: "p1" }))
    expect(res.status).toBe(201)
    expect(m.applyOperation).toHaveBeenCalledWith("ws1", "p1", { kind: "PROMOTE" })
  })
})

describe("UNI-05 /api/context", () => {
  it("with a path: only that project's context", async () => {
    m.resolveProject.mockResolvedValue({ project: { id: "p1", slug: "kogno", name: "Kogno", label: "Kogno" }, rule: "folder", reason: "local path", confirm: false, candidates: [], suggestion: null })
    m.projectContextMarkdown.mockResolvedValue("## Kogno project: Kogno")
    const res = await contextRoute(get(`/api/context?path=${encodeURIComponent("/Users/me/task-app".normalize("NFD"))}`))
    expect(await res.text()).toBe("## Kogno project: Kogno")
    expect(m.resolveProject.mock.calls[0][1].path).toBe("/Users/me/task-app")
  })
  it("an unlinked folder gets the one-line suggestion", async () => {
    m.resolveProject.mockResolvedValue({ project: null, rule: "review", reason: "", confirm: false, candidates: [], suggestion: { id: "e", slug: "educacao", name: "Educação", label: "Educação" } })
    const res = await contextRoute(get("/api/context?path=/x/Educa%C3%A7%C3%A3o"))
    expect(await res.text()).toMatch(/^This folder isn't linked to a Kogno project\. Link it to “Educação” \(slug educacao\) or create one\?/)
    expect(m.projectContextMarkdown).not.toHaveBeenCalled()
  })
  it("refuses an unknown key; resolve needs something to resolve", async () => {
    m.workspaceForContextKey.mockResolvedValueOnce(null)
    expect((await contextRoute(get("/api/context?path=/x"))).status).toBe(401)
    expect((await resolveRoute(get("/api/context/resolve"))).status).toBe(400)
  })
})

describe("MCP (UNI-04/05/09)", () => {
  it("create_project without folder creates it and suggests the folder", async () => {
    m.createProject.mockResolvedValue({ id: "p1", name: "Fabrikam", slug: "fabrikam", status: "ACTIVE", parentId: null })
    m.suggestFolder.mockResolvedValue({ mode: "new", folderName: "Fabrikam", inside: "My Drive", parentFolderId: null, needsParent: false })
    const r = await runMcpWriteTool("ws1", "create_project", { name: "Fabrikam" })
    expect(m.createProjectWithFolder).not.toHaveBeenCalled()
    expect(r?.payload).toMatchObject({ success: true, folder_suggestion: { folderName: "Fabrikam", ask_user: expect.stringMatching(/Create a Drive folder/) } })
  })
  it("create_project with folder new goes through the folder flow (never as 'picked')", async () => {
    m.createProjectWithFolder.mockResolvedValue({ project: { id: "p1", name: "L", slug: "l", status: "ACTIVE", parentId: null }, folder: { mode: "new", kognoFile: "written" } })
    const r = await runMcpWriteTool("ws1", "create_project", { name: "L", folder: { mode: "existing", url: "https://drive.google.com/drive/folders/FOLDER_XYZ123" } })
    expect(m.createProjectWithFolder.mock.calls[0][2]).toMatchObject({ mode: "existing", folderId: "FOLDER_XYZ123", picked: false })
    expect(r?.payload).toMatchObject({ folder: { kognoFile: "written" } })
  })
  it("create_note without project_name is routed from cwd and reports it", async () => {
    m.createNote.mockResolvedValue({ note: { id: "n1", title: "Session", isDraft: false } })
    m.routeForWorkspace.mockResolvedValue({ projectIds: ["p1"], rule: "folder", needsReview: false, candidates: ["p1"], reason: "local path /Users/me/task-app" })
    m.projectFindFirst.mockResolvedValue({ id: "p1", name: "Kogno", slug: "kogno" })
    const r = await runMcpWriteTool("ws1", "create_note", { title: "Session", source: "agent", cwd: "/Users/me/task-app" })
    expect(m.routeForWorkspace).toHaveBeenCalledWith("ws1", { paths: ["/Users/me/task-app"], emails: [], personIds: [] })
    expect(m.addNoteLinks).toHaveBeenLastCalledWith("ws1", "n1", { projectIds: ["p1"], personIds: [] })
    expect(r?.payload).toMatchObject({ project_routed: { slug: "kogno", rule: "folder" }, linked_projects: [{ id: "p1", name: "Kogno" }] })
  })
  it("resolve_project answers in the app", async () => {
    m.resolveProject.mockResolvedValue({ project: { id: "p1", slug: "kogno", name: "Kogno", label: "Kogno" }, rule: "email_domain", reason: "", confirm: false, candidates: [], suggestion: null })
    const r = await runMcpWriteTool("ws1", "resolve_project", { email: "a@kogno.app" })
    expect(m.resolveProject).toHaveBeenCalledWith("ws1", { path: undefined, email: "a@kogno.app", url: undefined })
    expect(r?.payload).toMatchObject({ success: true, project: { slug: "kogno" } })
  })
})
