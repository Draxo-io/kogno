import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  projectFindFirst: vi.fn(),
  projectFindMany: vi.fn(),
  projectCreate: vi.fn(),
  projectUpdate: vi.fn(),
  projectCount: vi.fn(),
  personFindFirst: vi.fn(),
  personFindMany: vi.fn(),
  ppUpsert: vi.fn(),
  ppFindFirst: vi.fn(),
  ppUpdate: vi.fn(),
  ppDeleteMany: vi.fn(),
  ppCreateMany: vi.fn(),
  resFindFirst: vi.fn(),
  resFindMany: vi.fn(),
  resCount: vi.fn(),
  resCreate: vi.fn(),
  resUpdate: vi.fn(),
  resUpdateMany: vi.fn(),
  executeRaw: vi.fn(),
  logJournalEntry: vi.fn(),
  googleFetch: vi.fn(),
  workspaceFindUnique: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: m.projectFindFirst, findMany: m.projectFindMany, create: m.projectCreate, update: m.projectUpdate, count: m.projectCount },
    person: { findFirst: m.personFindFirst, findMany: m.personFindMany },
    projectPerson: { upsert: m.ppUpsert, findFirst: m.ppFindFirst, update: m.ppUpdate, deleteMany: m.ppDeleteMany, createMany: m.ppCreateMany },
    projectResource: { findFirst: m.resFindFirst, findMany: m.resFindMany, count: m.resCount, create: m.resCreate, update: m.resUpdate, updateMany: m.resUpdateMany },
    workspace: { findUnique: m.workspaceFindUnique },
    $executeRaw: m.executeRaw,
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))
vi.mock("@/lib/google-token", () => ({ googleFetch: m.googleFetch }))

import {
  addProjectMember, aliasesAfterRename, createProject, newProjectSlug, parseRole, removeProjectMember, resolveProjectByName,
  setProjectMemberRole, updateProject,
} from "@/server/services/projects"
import { addProjectResource, normaliseResourceInput, refreshDriveFolderNames, removeProjectResource } from "@/server/services/project-resources"

beforeEach(() => {
  vi.clearAllMocks()
  m.projectFindMany.mockResolvedValue([])
  m.projectCreate.mockImplementation(async ({ data }) => ({ id: "p1", aliases: [], ...data }))
  m.projectUpdate.mockImplementation(async ({ data }) => ({ id: "p1", name: "X", ...data }))
  m.resCount.mockResolvedValue(0)
  m.resFindFirst.mockResolvedValue(null)
  m.resCreate.mockImplementation(async ({ data }) => ({ id: "r1", ...data }))
  m.workspaceFindUnique.mockResolvedValue({ userId: "u1" })
})

describe("UNI-01 slugs", () => {
  it("builds group/name slugs and skips taken ones", async () => {
    m.projectFindFirst.mockResolvedValueOnce({ slug: "acme" })
    m.projectFindMany.mockResolvedValueOnce([{ slug: "acme/geral" }])
    expect(await newProjectSlug("ws1", "Geral", "parent1")).toBe("acme/geral-2")
    expect(m.projectFindMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", slug: { startsWith: "acme/geral" } })
  })

  it("createProject stores the NFC name, the slug and normalised email domains, and journals", async () => {
    const decomposed = "Educação"
    await createProject("ws1", { name: `  ${decomposed} `, emailDomains: ["@Acme.PT", "bad domain", "acme.pt"] })
    const data = m.projectCreate.mock.calls[0][0].data
    expect(data.name).toBe("Educação")
    expect(data.name).toBe(data.name.normalize("NFC"))
    expect(data.slug).toBe("educacao")
    expect(data.emailDomains).toEqual(["acme.pt"])
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "CREATED", "PROJECT", "p1", expect.objectContaining({ slug: "educacao" }))
  })

  it("retries with the next slug when a concurrent create took it", async () => {
    m.projectCreate.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }))
    m.projectFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ slug: "alpha" }])
    const p = await createProject("ws1", { name: "Alpha" })
    expect(p.slug).toBe("alpha-2")
  })

  it("a rename keeps the slug and adds the old name as an alias", async () => {
    m.projectFindFirst.mockResolvedValueOnce({ id: "p1", name: "Acme", slug: "acme", aliases: ["LVT"], sensitivity: "NORMAL", parentId: null, archivedAt: null })
    await updateProject("ws1", "p1", { name: "Acme App" })
    const data = m.projectUpdate.mock.calls[0][0].data
    expect(data).toMatchObject({ name: "Acme App", aliases: ["LVT", "Acme"] })
    expect(data).not.toHaveProperty("slug")
  })

  it("aliasesAfterRename ignores case/NFC-only changes and never aliases the new name", () => {
    expect(aliasesAfterRename([], "Educação", "educação")).toEqual([])
    expect(aliasesAfterRename(["New"], "Old", "new")).toEqual(["Old"])
  })

  it("resolves a project by slug, and by name in NFC", async () => {
    m.projectFindMany.mockResolvedValue([
      { id: "p1", name: "Geral", slug: "acme/geral", aliases: [], parent: { name: "Acme" } },
      { id: "p2", name: "Educação", slug: "educacao", aliases: [], parent: null },
    ])
    expect((await resolveProjectByName("ws1", "Acme/Geral")).pick?.id).toBe("p1")
    expect((await resolveProjectByName("ws1", "educação")).pick?.id).toBe("p2")
  })
})

describe("PRJ-01 / UNI-03 members", () => {
  beforeEach(() => {
    m.projectFindFirst.mockResolvedValue({ id: "p1", name: "Acme" })
    m.personFindFirst.mockResolvedValue({ id: "a1", name: "Bruno" })
  })

  it("adds a member with a role, scoped to the workspace, and journals", async () => {
    m.ppUpsert.mockResolvedValue({ projectId: "p1", personId: "a1", role: "LAWYER" })
    await addProjectMember("ws1", "p1", "a1", "lawyer")
    expect(m.projectFindFirst.mock.calls[0][0].where).toEqual({ id: "p1", workspaceId: "ws1" })
    expect(m.personFindFirst.mock.calls[0][0].where).toEqual({ id: "a1", workspaceId: "ws1" })
    expect(m.ppUpsert.mock.calls[0][0]).toMatchObject({ create: { projectId: "p1", personId: "a1", role: "LAWYER" }, update: { role: "LAWYER" } })
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "EDITED", "PROJECT", "p1", expect.objectContaining({ action: "member_added", person: "Bruno" }))
  })

  it("adding without a role keeps the current one", async () => {
    m.ppUpsert.mockResolvedValue({ role: "CLIENT" })
    await addProjectMember("ws1", "p1", "a1")
    expect(m.ppUpsert.mock.calls[0][0].update).toEqual({})
  })

  it("refuses a person from another workspace", async () => {
    m.personFindFirst.mockResolvedValueOnce(null)
    await expect(addProjectMember("ws1", "p1", "foreign")).rejects.toMatchObject({ status: 404 })
    expect(m.ppUpsert).not.toHaveBeenCalled()
  })

  it("removes only the link, within the workspace", async () => {
    m.ppDeleteMany.mockResolvedValue({ count: 1 })
    await removeProjectMember("ws1", "p1", "a1")
    expect(m.ppDeleteMany.mock.calls[0][0].where).toEqual({ projectId: "p1", personId: "a1", project: { workspaceId: "ws1" } })
    m.ppDeleteMany.mockResolvedValue({ count: 0 })
    await expect(removeProjectMember("ws1", "p1", "zz")).rejects.toMatchObject({ status: 404 })
  })

  it("validates roles", async () => {
    expect(parseRole("Supplier")).toBe("SUPPLIER")
    expect(parseRole("")).toBeNull()
    expect(() => parseRole("boss")).toThrow(/Invalid role/)
    m.ppFindFirst.mockResolvedValue({ role: null })
    m.ppUpdate.mockResolvedValue({ role: null })
    await setProjectMemberRole("ws1", "p1", "a1", null)
    expect(m.ppUpdate.mock.calls[0][0].data).toEqual({ role: null })
  })

  it("replacing personIds keeps the roles of members who stay", async () => {
    m.projectFindFirst.mockResolvedValueOnce({ id: "p1", name: "X", aliases: [], sensitivity: "NORMAL", parentId: null })
    m.projectFindMany.mockResolvedValue([])
    // assertOwned uses person.findMany
    m.personFindMany.mockResolvedValue([{ id: "a1" }, { id: "b2" }])
    await updateProject("ws1", "p1", { personIds: ["a1", "b2"] })
    expect(m.ppDeleteMany.mock.calls[0][0].where).toMatchObject({ projectId: "p1", personId: { notIn: ["a1", "b2"] } })
    expect(m.ppCreateMany.mock.calls[0][0]).toMatchObject({ skipDuplicates: true })
  })
})

describe("PRJ-02 / UNI-02 resources", () => {
  beforeEach(() => {
    m.projectFindFirst.mockResolvedValue({ id: "p1", name: "Acme" })
  })

  it("guesses types and the Drive folder id from links", () => {
    expect(normaliseResourceInput({ url: "https://drive.google.com/drive/folders/1ExampleFolderIdAbc" })).toMatchObject({ type: "DRIVE_FOLDER", externalId: "1ExampleFolderIdAbc", label: null })
    expect(normaliseResourceInput({ url: "https://github.com/Draxo-io/kogno" })).toMatchObject({ type: "GIT_REPO", label: "Draxo-io/kogno" })
    expect(normaliseResourceInput({ url: "~/projects/kogno" })).toMatchObject({ type: "LOCAL_FOLDER", value: "~/projects/kogno", url: null, label: "kogno" })
    expect(normaliseResourceInput({ url: "acme.pt" })).toMatchObject({ type: "URL", url: "https://acme.pt" })
    expect(normaliseResourceInput({ type: "gmail_label", value: "Clients/Acme" })).toMatchObject({ type: "GMAIL_LABEL", label: "Clients/Acme" })
    expect(() => normaliseResourceInput({ type: "NOPE", url: "https://x.y" })).toThrow(/Invalid resource type/)
    expect(() => normaliseResourceInput({ type: "DRIVE_FOLDER", value: "abc" })).toThrow(/needs a link/)
  })

  it("adds a Drive folder with its real name from Drive", async () => {
    m.googleFetch.mockResolvedValue({ ok: true, json: async () => ({ name: "Acme / Geral" }) })
    const row = await addProjectResource("ws1", "p1", { url: "https://drive.google.com/drive/folders/1ExampleFolderIdAbc" })
    expect(row.label).toBe("Acme / Geral")
    expect(m.resCreate.mock.calls[0][0].data).toMatchObject({ workspaceId: "ws1", projectId: "p1", type: "DRIVE_FOLDER", externalId: "1ExampleFolderIdAbc" })
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "EDITED", "PROJECT", "p1", expect.objectContaining({ action: "resource_added" }))
  })

  it("does not duplicate a folder; restores a removed one", async () => {
    m.resFindFirst.mockResolvedValueOnce({ id: "r9", archivedAt: null, label: "A" })
    expect(await addProjectResource("ws1", "p1", { url: "https://drive.google.com/drive/folders/1ExampleFolderIdAbc", label: "A" })).toMatchObject({ id: "r9" })
    expect(m.resCreate).not.toHaveBeenCalled()

    m.resFindFirst.mockResolvedValueOnce({ id: "r8", archivedAt: new Date(), label: "B" })
    m.resUpdate.mockResolvedValueOnce({ id: "r8" })
    await addProjectResource("ws1", "p1", { url: "https://github.com/a/b" })
    expect(m.resUpdate.mock.calls[0][0]).toMatchObject({ where: { id: "r8" }, data: { archivedAt: null } })
  })

  it("removing is a soft delete within the workspace", async () => {
    m.resFindFirst.mockResolvedValueOnce({ id: "r1", type: "URL", label: "x" })
    m.resUpdate.mockResolvedValueOnce({})
    await removeProjectResource("ws1", "p1", "r1")
    expect(m.resFindFirst.mock.calls[0][0].where).toMatchObject({ id: "r1", projectId: "p1", workspaceId: "ws1" })
    expect(m.resUpdate.mock.calls[0][0].data.archivedAt).toBeInstanceOf(Date)
  })

  it("refreshes the names of folders copied from the old link", async () => {
    m.resFindMany.mockResolvedValue([{ id: "r1", externalId: "1ExampleFolderIdAbc" }])
    m.googleFetch.mockResolvedValue({ ok: true, json: async () => ({ name: "Contracts" }) })
    expect(await refreshDriveFolderNames("ws1", "p1")).toBe(1)
    expect(m.resUpdateMany).toHaveBeenCalledWith({ where: { id: "r1", workspaceId: "ws1" }, data: { label: "Contracts" } })
  })

  it("the legacy folderUrl in an update becomes a resource", async () => {
    m.projectFindFirst.mockResolvedValue({ id: "p1", name: "X", aliases: [], sensitivity: "NORMAL", parentId: null })
    m.googleFetch.mockResolvedValue(null)
    await updateProject("ws1", "p1", { folderUrl: "https://onedrive.live.com/f/abc" })
    expect(m.projectUpdate.mock.calls[0][0].data).not.toHaveProperty("folderUrl")
    expect(m.resCreate.mock.calls[0][0].data).toMatchObject({ type: "CLOUD_FOLDER", url: "https://onedrive.live.com/f/abc" })
  })
})
