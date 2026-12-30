// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock("@/app/actions/google-consent", () => ({ startGoogleConsent: vi.fn(async () => ({ error: "failed" })) }))
vi.mock("@/app/actions/sign-out", () => ({ signOutAction: vi.fn(async () => {}) }))
vi.mock("@/components/settings/notifications-view", () => ({ NotificationsView: () => <div>notifications rules</div> }))
vi.mock("@/components/settings/connect-claude-view", () => ({ ConnectClaudeView: () => <div>hook setup</div> }))
vi.mock("@/components/settings/ai-activity-view", () => ({ AIActivityView: ({ embedded }: { embedded?: boolean }) => <div>agent activity {embedded ? "embedded" : ""}</div> }))

import { ProjectPeopleSection } from "../projects/project-people-section"
import { ProjectResourcesSection, resourceTitle } from "../projects/project-resources-section"
import { Avatar } from "../people/person-avatar"
import { ContextBox, meetingLine, PersonOverviewSections, type PersonOverviewData } from "../people/person-overview"
import { SettingsView, SETTINGS_SECTIONS } from "../settings/settings-view"
import { groupRoutinesByProject } from "@/lib/routine-groups"
import type { ProjectResourceRow } from "@/types/project"
import type { TaskWithRelations } from "@/types/task"

const ok = () => Promise.resolve({ ok: true })

afterEach(() => cleanup())

describe("PRJ-01 project people", () => {
  const project = {
    id: "p1",
    emailDomains: ["acme.pt"],
    members: [{ personId: "a1", role: "ACCOUNTANT" as const, person: { id: "a1", name: "Bruno Silva" } }],
    notePeople: [{ person: { id: "e1", name: "Duarte" }, noteCount: 3 }],
  }

  it("members can be removed, note people become members in one click, roles change", async () => {
    const onAdd = vi.fn(ok), onRemove = vi.fn(ok), onSetRole = vi.fn(ok), onSetDomains = vi.fn(ok)
    render(<ProjectPeopleSection project={project} people={[]} onAdd={onAdd} onRemove={onRemove} onSetRole={onSetRole} onSetDomains={onSetDomains} />)
    expect(screen.getAllByTestId("project-member")).toHaveLength(1)
    expect(screen.getByText("· 3 notes")).toBeTruthy()

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove Bruno Silva from the project" })) })
    expect(onRemove).toHaveBeenCalledWith("a1")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "+ member" })) })
    expect(onAdd).toHaveBeenCalledWith("e1")
    await act(async () => { fireEvent.change(screen.getByLabelText("Role of Bruno Silva"), { target: { value: "LAWYER" } }) })
    expect(onSetRole).toHaveBeenCalledWith("a1", "LAWYER")
  })

  it("adds an email domain in its canonical form and refuses junk", async () => {
    const onSetDomains = vi.fn(ok)
    render(<ProjectPeopleSection project={project} people={[]} onAdd={ok} onRemove={ok} onSetRole={ok} onSetDomains={onSetDomains} />)
    const domains = screen.getByTestId("project-domains")
    fireEvent.click(within(domains).getByRole("button", { name: "+" }))
    fireEvent.change(within(domains).getByPlaceholderText("company.com"), { target: { value: "not a domain" } })
    await act(async () => { fireEvent.click(within(domains).getByRole("button", { name: "Add" })) })
    expect(onSetDomains).not.toHaveBeenCalled()
    fireEvent.change(within(domains).getByPlaceholderText("company.com"), { target: { value: "@LawFirm.example" } })
    await act(async () => { fireEvent.click(within(domains).getByRole("button", { name: "Add" })) })
    expect(onSetDomains).toHaveBeenCalledWith(["acme.pt", "lawfirm.example"])
  })

  it("is read-only for an archived project", () => {
    render(<ProjectPeopleSection project={project} people={[]} readOnly onAdd={ok} onRemove={ok} onSetRole={ok} onSetDomains={ok} />)
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "+ member" })).toBeNull()
    expect(screen.getByText("Accountant")).toBeTruthy()
  })
})

describe("PRJ-02 folders & links", () => {
  const rows: ProjectResourceRow[] = [
    { id: "r1", type: "DRIVE_FOLDER", label: "Acme / Geral", url: "https://drive.google.com/drive/folders/abc", value: null, externalId: "abc", position: 0 },
    { id: "r2", type: "LOCAL_FOLDER", label: "kogno", url: null, value: "~/projects/kogno", externalId: null, position: 1 },
  ]

  it("shows folder names (not URLs), opens and removes", async () => {
    const onRemove = vi.fn(ok)
    render(<ProjectResourcesSection resources={rows} onAdd={ok} onRemove={onRemove} />)
    expect(screen.getByText("Acme / Geral")).toBeTruthy()
    expect(screen.queryByText("https://drive.google.com/drive/folders/abc")).toBeNull()
    expect(screen.getByRole("link", { name: "Open Acme / Geral" }).getAttribute("href")).toBe("https://drive.google.com/drive/folders/abc")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove Acme / Geral" })) })
    expect(onRemove).toHaveBeenCalledWith("r1")
    expect(resourceTitle({ type: "DRIVE_FOLDER", label: null, url: "https://drive.google.com/x", value: null })).toBe("Drive folder")
  })

  it("adds a pasted link with its detected type", async () => {
    const onAdd = vi.fn(ok)
    render(<ProjectResourcesSection resources={[]} onAdd={onAdd} onRemove={ok} />)
    fireEvent.click(screen.getByRole("button", { name: /Link/ }))
    const form = screen.getByTestId("add-resource-form")
    fireEvent.change(within(form).getAllByRole("textbox")[0], { target: { value: "https://github.com/Draxo-io/kogno" } })
    expect(within(form).getByText("Git repository (detected)")).toBeTruthy()
    await act(async () => { fireEvent.click(within(form).getByRole("button", { name: "Add" })) })
    expect(onAdd).toHaveBeenCalledWith({ type: "GIT_REPO", url: "https://github.com/Draxo-io/kogno" })
  })
})

describe("PPL-01 avatars", () => {
  it("initials on a fixed colour without a photo; a logo sits in a rounded square", () => {
    const { container, rerender } = render(<Avatar person={{ id: "x", name: "Miguel Torres" }} size={40} />)
    expect(container.textContent).toBe("MT")
    rerender(<Avatar person={{ id: "x", name: "Miguel Torres", avatarUrl: "https://unavatar.io/lawfirm.example?fallback=false", avatarSource: "LOGO" }} size={40} />)
    const img = container.querySelector("img")!
    expect(img.className).toContain("rounded-[22%]")
    expect(img.style.objectFit).toBe("contain")
  })
})

describe("PPL-02 person page", () => {
  const task = (over: Partial<TaskWithRelations>) => ({ id: "t", title: "T", status: "NOT_DONE", priority: "NONE", projects: [], people: [], dueDate: null, scheduledDate: null, ...over }) as unknown as TaskWithRelations
  const data: PersonOverviewData = {
    iOwe: [task({ id: "t1", title: "Send signed power of attorney" })],
    waitingOn: [{ ...task({ id: "f1", title: "Lease certificate", assigneePersonId: "p1" }), snoozedCount: 2 }],
    done: [task({ id: "d1", title: "Old thing", status: "DONE" })],
    meetings: { total: 17, since: "2025-01-10T00:00:00.000Z", last: "2026-09-09T00:00:00.000Z", next: null, recent: [{ id: "n1", title: "Alex <> Miguel", date: "2026-09-09T00:00:00.000Z", time: null, summary: "Appeal deadline." }] },
    openAgendas: [],
    projects: [{ id: "pr1", name: "Registo", slug: "juridico/registo", role: "LAWYER", parent: { id: "j", name: "Jurídico" } }],
  }

  it("shows I owe and Waiting on, with the done ones collapsed", () => {
    const onToggle = vi.fn()
    render(<PersonOverviewSections person={{ id: "p1", name: "Miguel Torres" }} data={data} allNotes={[]} onOpenTask={vi.fn()} onToggleTask={onToggle} />)
    expect(within(screen.getByTestId("person-i-owe")).getByText("Send signed power of attorney")).toBeTruthy()
    expect(within(screen.getByTestId("person-waiting-on")).getByText("Lease certificate")).toBeTruthy()
    expect(screen.getByText(/snoozed 2×/)).toBeTruthy()
    expect(screen.queryByTestId("person-done-list")).toBeNull()
    fireEvent.click(screen.getByTestId("person-done-toggle"))
    expect(within(screen.getByTestId("person-done-list")).getByText("Old thing")).toBeTruthy()
    expect(screen.getByText("Appeal deadline.")).toBeTruthy()
    expect(screen.getByText("Jurídico › Registo")).toBeTruthy()
    fireEvent.click(within(screen.getByTestId("person-waiting-on")).getByRole("button", { name: "Mark as delivered" }))
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }))
  })

  it("the meeting line reads like the mockup", () => {
    expect(meetingLine(data.meetings, "2026-10-06")).toBe("Last meeting: 9 Sep · Next: — · 17 meetings since 2025")
  })

  it("Context saves on blur, once, and only when changed", async () => {
    const onSave = vi.fn(async () => {})
    render(<ContextBox person={{ id: "p1", name: "Miguel", bio: "Lawyer" }} onSave={onSave} />)
    const box = screen.getByRole("textbox")
    fireEvent.blur(box)
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: "Lawyer. Prefers WhatsApp." } })
    await act(async () => { fireEvent.blur(box); fireEvent.blur(box) })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith("Lawyer. Prefers WhatsApp.")
  })
})

describe("ROT-01 routines by project", () => {
  it("groups by the top-level project, sorted, with No project last", () => {
    const r = (id: string, project?: { id: string; name: string; parent?: { id: string; name: string } | null }) => ({ id, projects: project ? [{ project }] : [] })
    const groups = groupRoutinesByProject([
      r("1", { id: "g", name: "Geral", parent: { id: "l", name: "Nimbus" } }),
      r("2"),
      r("3", { id: "f", name: "Finanças" }),
      r("4", { id: "l", name: "Nimbus" }),
    ])
    expect(groups.map((g) => [g.name, g.routines.map((x) => x.id)])).toEqual([
      ["Finanças", ["3"]],
      ["Nimbus", ["1", "4"]],
      ["No project", ["2"]],
    ])
  })
})

describe("SET-01 settings page", () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      account: { email: "alex@x.com", name: "Alex", signupsClosed: true, birthDate: null, timeZone: "Europe/Lisbon" },
      google: { connected: true, features: { calendar: true, calendarWrite: false, contacts: true, contactsWrite: false, drive: true }, meet: null, photos: { GOOGLE: 3, NONE: 7 } },
      mcp: { connections: [{ clientId: "c1", name: "claude.ai", since: null }] },
      backups: null,
      projects: [{ id: "p1", name: "Saúde", parentId: null, sensitivity: "RESTRICTED", effectiveSensitivity: "RESTRICTED" }],
    }), { status: 200 })) as typeof fetch
  })

  it("has every section with its anchor; AI & MCP shows agent activity and no costs", async () => {
    await act(async () => { render(<SettingsView />) })
    for (const s of SETTINGS_SECTIONS) expect(document.getElementById(s.id)).toBeTruthy()
    expect(screen.getAllByRole("link", { name: /Suggested notes & notifications/ })[0].getAttribute("href")).toBe("#notifications")
    expect(screen.getByText("notifications rules")).toBeTruthy()
    expect(within(screen.getByTestId("settings-ai")).getByText(/agent activity embedded/)).toBeTruthy()
    expect(within(screen.getByTestId("settings-ai")).queryByText(/cost/i)).toBeNull()
    expect(screen.getByText(/Sign-ups are closed/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Give write permission" })).toBeTruthy()
    expect(screen.getByText(/3 of 10 people have a photo/)).toBeTruthy()
    expect(screen.getByText(/Saúde: restricted/)).toBeTruthy()
    expect(screen.getByText("1 active connection")).toBeTruthy()
  })
})
