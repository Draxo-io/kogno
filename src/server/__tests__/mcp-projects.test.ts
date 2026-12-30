import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  createProject: vi.fn(),
  updateProject: vi.fn(),
  addProjectMember: vi.fn(),
  removeProjectMember: vi.fn(),
  resolveProjectByName: vi.fn(),
  resolvePersonByName: vi.fn(),
  addProjectResource: vi.fn(),
  removeProjectResource: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/server/services/people", () => ({
  createPerson: vi.fn(), updatePerson: vi.fn(), archivePerson: vi.fn(), resolvePersonByName: m.resolvePersonByName,
}))
vi.mock("@/server/services/projects", () => ({
  resolveProjectByName: m.resolveProjectByName, createProject: m.createProject, updateProject: m.updateProject, archiveProject: vi.fn(),
  addProjectMember: m.addProjectMember, removeProjectMember: m.removeProjectMember,
}))
vi.mock("@/server/services/project-resources", () => ({ addProjectResource: m.addProjectResource, removeProjectResource: m.removeProjectResource }))

import { runMcpWriteTool } from "@/server/mcp-tools"
import { invalid, notFound } from "@/server/services/errors"

beforeEach(() => {
  vi.clearAllMocks()
  m.updateProject.mockResolvedValue({ id: "p1", slug: "acme/geral" })
})

describe("MCP project tools (PRJ-01, UNI-01..03)", () => {
  it("create_project returns the slug and attaches email domains and resources", async () => {
    m.createProject.mockResolvedValue({ id: "p1", name: "Acme", slug: "acme", status: "ACTIVE" })
    m.addProjectResource.mockResolvedValue({ id: "r1", type: "GIT_REPO", label: "a/b", url: "https://github.com/a/b", value: null })
    const res = await runMcpWriteTool("ws1", "create_project", { name: "Acme", email_domains: ["acme.pt"], resources: [{ url: "https://github.com/a/b" }] })
    expect(m.createProject.mock.calls[0][1]).toMatchObject({ name: "Acme", emailDomains: ["acme.pt"], createdVia: "MCP" })
    expect(m.addProjectResource).toHaveBeenCalledWith("ws1", "p1", expect.objectContaining({ url: "https://github.com/a/b", createdVia: "MCP" }))
    expect(res?.payload).toMatchObject({ success: true, project: { slug: "acme" }, resources_added: [{ id: "r1", type: "git_repo" }] })
  })

  it("update_project adds members with roles, removes members and reports unknown names", async () => {
    m.resolvePersonByName.mockImplementation(async (_ws: string, name: string) =>
      name === "Bruno" ? { pick: { id: "a1", name: "Bruno Silva" }, candidates: [] }
        : name === "Duarte" ? { pick: { id: "e1", name: "Duarte" }, candidates: [] }
          : { pick: null, candidates: ["Zé A", "Zé B"] })
    m.addProjectMember.mockResolvedValue({ role: "ACCOUNTANT" })
    m.removeProjectMember.mockRejectedValueOnce(notFound("Not a member of this project"))
    const res = await runMcpWriteTool("ws1", "update_project", {
      project_id: "p1",
      email_domains: ["acme.pt"],
      add_people: [{ name: "Bruno", role: "accountant" }, { name: "Zé" }],
      remove_people: ["Duarte"],
    })
    expect(m.updateProject.mock.calls[0][2]).toMatchObject({ emailDomains: ["acme.pt"] })
    expect(m.addProjectMember).toHaveBeenCalledWith("ws1", "p1", "a1", "accountant")
    expect(res?.payload).toMatchObject({
      success: true, slug: "acme/geral",
      people_added: [{ id: "a1", name: "Bruno Silva", role: "accountant" }],
      not_members: ["Duarte"],
      unmatched_people: [{ name: "Zé", candidates: ["Zé A", "Zé B"] }],
    })
  })

  it("update_project adds and removes resources; bad ones are reported, not fatal", async () => {
    m.addProjectResource.mockRejectedValueOnce(invalid("A google drive folder needs a link"))
    m.removeProjectResource.mockResolvedValueOnce({ removed: true }).mockRejectedValueOnce(notFound("Resource not found"))
    const res = await runMcpWriteTool("ws1", "update_project", {
      project_id: "p1",
      add_resources: [{ type: "drive_folder", value: "x" }],
      remove_resource_ids: ["r1", "zz"],
    })
    expect(res?.payload).toMatchObject({
      success: true,
      resources_removed: ["r1"],
      unknown_resource_ids: ["zz"],
      failed_resources: [{ error: "A google drive folder needs a link" }],
    })
  })

  it("an unknown project is the usual not-found error", async () => {
    m.updateProject.mockRejectedValueOnce(notFound())
    const res = await runMcpWriteTool("ws1", "update_project", { project_id: "nope" })
    expect(res).toEqual({ payload: { success: false, error: "Project not found" }, isError: true })
  })
})
