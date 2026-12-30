// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

const consent = vi.hoisted(() => vi.fn(async () => ({ error: "failed" as const })))
vi.mock("@/app/actions/google-consent", () => ({ startGoogleConsent: consent }))
vi.mock("@/lib/drive-picker", () => ({ pickDriveFolders: vi.fn(async () => [{ id: "PICKED", name: "Picked folder", url: "https://drive.google.com/drive/folders/PICKED" }]) }))
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => [{ id: "g1", name: "Empreendedorismo", parentId: null, hasChildren: true, isFavorite: false, personIds: [] }],
  projectOptionsResource: { invalidate: vi.fn() },
}))

import { NewProjectDialog } from "../projects/new-project-dialog"
import { PlanView } from "../projects/project-operation-dialog"

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")

describe("UNI-09 New project dialog", () => {
  it("offers the three folder choices and sends the default 'new folder' with the group", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("/api/projects/folder-suggestion")
        ? json({ folderName: "Fabrikam.app", inside: "Empreendedorismo", parentFolderId: "G", needsParent: false })
        : json({ id: "p1", name: "Fabrikam.app", slug: "empreendedorismo/fabrikam-app", parentId: "g1", folder: { mode: "new" } }, 201))
    const onClose = vi.fn()
    render(<NewProjectDialog open initialName="Fabrikam.app" initialParentId="g1" onClose={onClose} />)
    expect(screen.getByTestId("folder-new").getAttribute("aria-checked")).toBe("true")
    expect(screen.getByTestId("folder-existing")).toBeTruthy()
    expect(screen.getByTestId("folder-none")).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })) })
    const [url, init] = posts()[0]
    expect(url).toBe("/api/projects")
    expect(JSON.parse(init.body)).toEqual({ name: "Fabrikam.app", parentId: "g1", folder: { mode: "new" } })
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }))
  })

  it("'No folder' is explicit; a missing Drive permission shows Connect Google Drive", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("/api/projects/folder-suggestion") ? json({ folderName: "X", inside: "My Drive", parentFolderId: null, needsParent: false })
        : json({ error: "no permission", code: "scope_missing" }, 403))
    render(<NewProjectDialog open initialName="X" onClose={vi.fn()} />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })) })
    expect(screen.getByRole("button", { name: "Connect Google Drive" })).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByTestId("folder-none")) })
    fetchMock.mockImplementation(async () => json({ id: "p2", name: "X", slug: "x", parentId: null }, 201))
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })) })
    expect(JSON.parse(posts().at(-1)![1].body).folder).toEqual({ mode: "none" })
  })

  it("an existing folder comes from the Picker and is sent as picked", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("/api/projects/folder-suggestion") ? json({ folderName: "Y", inside: "My Drive", parentFolderId: null, needsParent: false })
        : json({ id: "p3", name: "Y", slug: "y", parentId: null }, 201))
    render(<NewProjectDialog open initialName="Y" onClose={vi.fn()} />)
    await act(async () => { fireEvent.click(screen.getByTestId("folder-existing")) })
    expect(screen.getByText("Picked folder")).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create" })) })
    expect(JSON.parse(posts().at(-1)![1].body).folder).toEqual({ mode: "existing", folderId: "PICKED", url: "https://drive.google.com/drive/folders/PICKED", name: "Picked folder", picked: true })
  })
})

describe("UNI-08 plan view", () => {
  it("shows the Kogno side, the local steps and what is manual", () => {
    render(<PlanView plan={{
      kind: "MOVE", projectId: "p1", title: "Move",
      kogno: ["Move “A” to the group “B”."],
      fs: [{ op: "mv", from: { root: "drive", rel: "X/A" }, to: { root: "drive", rel: "B/A" }, claude: true, note: "" }],
      manual: ["Infra service “api”: …"], warnings: [],
    }} />)
    expect(screen.getByText("Move “A” to the group “B”.")).toBeTruthy()
    expect(screen.getByText("move Drive/X/A → Drive/B/A (+ Claude Code memory)")).toBeTruthy()
    expect(screen.getByText("By hand")).toBeTruthy()
  })
})
