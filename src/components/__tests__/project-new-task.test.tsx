// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const state = vi.hoisted(() => ({ project: {} as Record<string, unknown> }))
const dialog = vi.hoisted(() => vi.fn())

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/projects/p1",
}))
vi.mock("@/hooks/use-projects", () => ({
  useProject: () => ({ project: state.project, loading: false, refetch: vi.fn() }),
  useProjects: () => ({ projects: [], refetch: vi.fn() }),
}))
vi.mock("@/hooks/use-people", () => ({ usePeople: () => ({ people: [] }) }))
vi.mock("@/components/focus/project-focus", () => ({ ProjectFocusLine: () => null, FocusSession: () => null }))
vi.mock("@/components/tasks/task-grid", () => ({ TaskGrid: () => null }))
vi.mock("@/components/projects/project-people-section", () => ({ ProjectPeopleSection: () => null }))
vi.mock("@/components/projects/project-resources-section", () => ({ ProjectResourcesSection: () => null }))
vi.mock("@/components/projects/project-operation-dialog", () => ({ ProjectOperationDialog: () => null }))
vi.mock("@/components/projects/archive-project-dialog", () => ({ ArchiveProjectDialog: () => null }))
vi.mock("@/components/tasks/task-dialog", () => ({ TaskDialog: (props: unknown) => { dialog(props); return null } }))

import { ProjectDetail } from "@/components/projects/project-detail"

const base = { id: "p1", name: "Acme", slug: "acme", parentId: null, archivedAt: null, children: [], tasks: [], notes: [], resources: [], routines: [] }
const child = (id: string, name: string) => ({ id, name, _count: { tasks: 0, notes: 0 } })
const last = () => dialog.mock.calls.at(-1)![0] as { open: boolean; defaultProjectIds: string[] }

describe("New task on the project page", () => {
  beforeEach(() => dialog.mockClear())
  afterEach(cleanup)

  it("a parent has it in the header, and starts the task in its Geral", () => {
    state.project = { ...base, children: [child("c1", "Dev"), child("c2", "Geral")] }
    render(<ProjectDetail projectId="p1" />)
    fireEvent.click(screen.getByTestId("project-new-task"))
    expect(last()).toMatchObject({ open: true, defaultProjectIds: ["c2"] })
  })

  it("a parent without Geral sends itself (the server makes it); a plain project too", () => {
    state.project = { ...base, children: [child("c1", "Dev")] }
    render(<ProjectDetail projectId="p1" />)
    expect(last().defaultProjectIds).toEqual(["p1"])
  })

  it("an archived project has no New task", () => {
    state.project = { ...base, archivedAt: "2026-12-01T00:00:00Z" }
    render(<ProjectDetail projectId="p1" />)
    expect(screen.queryByText("New task")).toBeNull()
  })
})
