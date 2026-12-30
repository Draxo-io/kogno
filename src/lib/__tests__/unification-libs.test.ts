import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import {
  domainMatches, emailDomainOf, matchExplicit, matchFolders, normalisePath, normaliseUrl, routeProject, type IndexProject,
} from "@/lib/project-router"
import { buildOperationPlan, describeFsStep, type OpProject } from "@/lib/project-ops"
import { buildArchiveChecklist, parseOpenTaskAction } from "@/lib/archive-checklist"
import { kognoFileContent, parseKognoFile, serialiseKognoFile } from "@/lib/kogno-file"
import { claudeProjectDirName, claudeProjectDirVariants, hasUnicodeVariants } from "@/lib/claude-paths"
import { safeFolderName } from "@/lib/project-slug"
import { APPLY_OP_PY, applyOpScript } from "@/lib/reorg/apply-op-script"
import { KOGNO_HOOK_SH, kognoHookScript } from "@/lib/claude-hook-script"

const P = (over: Partial<IndexProject> & { id: string }): IndexProject => ({
  name: over.id, slug: over.id, aliases: [], emailDomains: [], parentId: null, resources: [], memberIds: [], ...over,
})

const DRIVE = "/Users/me/Library/CloudStorage/GoogleDrive-me@x.com/My Drive"

const index: IndexProject[] = [
  P({ id: "liv", name: "Acme", slug: "acme", emailDomains: ["acme.pt"], resources: [{ type: "DRIVE_FOLDER", url: null, value: null, externalId: "DRIVE_LIV_123", label: "Acme" }] }),
  P({ id: "liv-mkt", name: "Marketing", slug: "acme/marketing", parentId: "liv", emailDomains: ["acme.pt"], memberIds: ["ana"] }),
  P({ id: "liv-dev", name: "Dev", slug: "acme/dev", parentId: "liv", emailDomains: ["acme.pt"], memberIds: ["rui"], resources: [{ type: "GIT_REPO", url: "https://github.com/alex/acme-app", value: null, externalId: null }] }),
  P({ id: "kogno", name: "Kogno", slug: "kogno", aliases: ["task-app"], resources: [{ type: "LOCAL_FOLDER", url: null, value: "~/task-app", externalId: null }] }),
  P({ id: "edu", name: "Educação", slug: "educacao", resources: [{ type: "DRIVE_FOLDER", url: null, value: null, externalId: "DRIVE_EDU_456", label: "Educação" }], memberIds: ["marta"] }),
  P({ id: "saude", name: "Saúde", slug: "saude", memberIds: ["marta"] }),
  P({ id: "old", name: "Old", slug: "old", archived: true, emailDomains: ["old.pt"] }),
]

describe("UNI-04 router: helpers", () => {
  it("normalises paths to NFC, expands ~ and drops trailing slashes", () => {
    expect(normalisePath("~/Educação/".normalize("NFD"), "/Users/me")).toBe("/Users/me/Educação".normalize("NFC"))
  })
  it("compares links without scheme, www, .git or the ssh form", () => {
    expect(normaliseUrl("git@github.com:alex/acme-app.git")).toBe("github.com/alex/acme-app")
    expect(normaliseUrl("https://www.GitHub.com/alex/acme-app/")).toBe("github.com/alex/acme-app")
  })
  it("reads domains and matches sub-domains", () => {
    expect(emailDomainOf("Ana@Acme.PT")).toBe("acme.pt")
    expect(emailDomainOf("not an email")).toBeNull()
    expect(domainMatches("mail.acme.pt", "acme.pt")).toBe(true)
    expect(domainMatches("notacme.pt", "acme.pt")).toBe(false)
  })
  it("explicit references: id, slug, exact name or alias, and Group › Name", () => {
    expect(matchExplicit("acme/dev", index).map((p) => p.id)).toEqual(["liv-dev"])
    expect(matchExplicit("task-app", index).map((p) => p.id)).toEqual(["kogno"])
    expect(matchExplicit("Acme › Marketing", index).map((p) => p.id)).toEqual(["liv-mkt"])
    expect(matchExplicit("educação".normalize("NFD"), index).map((p) => p.id)).toEqual(["edu"])
  })
  it("folder matches: the deepest local folder, a repo link, a Drive id, and Drive folder names as a hint", () => {
    expect(matchFolders({ paths: ["/Users/me/task-app/src/lib"] }, index, "/Users/me")[0]).toMatchObject({ project: { id: "kogno" }, how: "local_path" })
    expect(matchFolders({ urls: ["https://github.com/alex/acme-app/pull/3"] }, index)[0].project.id).toBe("liv-dev")
    expect(matchFolders({ urls: ["https://drive.google.com/drive/folders/DRIVE_EDU_456"] }, index)[0]).toMatchObject({ project: { id: "edu" }, how: "drive_id" })
    const hint = matchFolders({ paths: [`${DRIVE}/Educação/Marta/CJD`.normalize("NFD")] }, index)
    expect(hint[0]).toMatchObject({ project: { id: "edu" }, how: "folder_name" })
  })
})

describe("UNI-04 router: rule order", () => {
  it("1. explicit wins over everything", () => {
    const r = routeProject({ explicit: ["kogno"], emails: ["a@acme.pt"], personIds: ["marta"] }, index)
    expect(r).toMatchObject({ projectIds: ["kogno"], rule: "explicit", needsReview: false })
  })
  it("2. a folder beats the series and the domain", () => {
    const r = routeProject({ paths: ["/Users/me/task-app"], seriesProjectIds: ["edu"], emails: ["x@acme.pt"] }, index, { home: "/Users/me" })
    expect(r).toMatchObject({ projectIds: ["kogno"], rule: "folder" })
  })
  it("a Drive folder *name* decides but asks for review", () => {
    const r = routeProject({ paths: [`${DRIVE}/Educação/notes`] }, index)
    expect(r).toMatchObject({ projectIds: ["edu"], rule: "folder", needsReview: true })
  })
  it("3. the series (NOT-05) keeps every project of the last reviewed note, and beats people", () => {
    const r = routeProject({ seriesProjectIds: ["liv-mkt", "liv-dev"], personIds: ["marta"] }, index)
    expect(r).toMatchObject({ projectIds: ["liv-mkt", "liv-dev"], rule: "series", needsReview: false })
  })
  it("4. a domain shared by several projects narrows, then 5. the people decide", () => {
    const r = routeProject({ emails: ["ana@acme.pt"], personIds: ["ana"] }, index)
    expect(r).toMatchObject({ projectIds: ["liv-mkt"], rule: "people" })
  })
  it("4. a domain of one project decides; webmail and archived projects never count", () => {
    expect(routeProject({ emails: ["x@old.pt"] }, index).rule).toBe("review")
    expect(routeProject({ emails: ["someone@gmail.com"], personIds: [] }, index).rule).toBe("review")
    const single = [...index, P({ id: "acme", emailDomains: ["acme.com"] })]
    expect(routeProject({ emails: ["boss@sub.acme.com"] }, single)).toMatchObject({ projectIds: ["acme"], rule: "email_domain" })
  })
  it("5. people: a tie is not certain → review with the candidates", () => {
    const r = routeProject({ personIds: ["marta"] }, index)
    expect(r).toMatchObject({ projectIds: [], rule: "review", needsReview: true })
    expect(r.candidates.sort()).toEqual(["edu", "saude"])
  })
  it("keeps the old meeting rule: people pointing at a single project still resolve it", () => {
    expect(routeProject({ personIds: ["rui"] }, index)).toMatchObject({ projectIds: ["liv-dev"], rule: "people" })
  })
  it("6. nothing → review, no candidates", () => {
    expect(routeProject({}, index)).toMatchObject({ projectIds: [], rule: "review", needsReview: true, candidates: [] })
  })
})

const op = (over: Partial<OpProject> = {}): OpProject => ({
  id: "p1", name: "Fabrikam", slug: "empreendedorismo/fabrikam", aliases: [], parentId: "g1", parentName: "Empreendedorismo", childCount: 0,
  drive: [{ resourceId: "r1", folderId: "F1", label: "Fabrikam", path: "Empreendedorismo/Fabrikam", appAccess: true }],
  localFolders: [], otherResources: [], counts: { tasks: 3, notes: 2, people: 1, routines: 0 }, ...over,
})

describe("UNI-08 plan builders", () => {
  it("rename: Kogno keeps the alias and slug; the folder named after the project follows (NFC)", () => {
    const plan = buildOperationPlan({ project: op({ localFolders: ["/Users/me/projects/Fabrikam"] }) }, { kind: "RENAME", name: "Fabrikam.app".normalize("NFD") })
    expect(plan.kogno.join(" ")).toContain("alias")
    expect(plan.kogno.join(" ")).toContain("empreendedorismo/fabrikam")
    expect(plan.fs).toEqual([
      expect.objectContaining({ op: "mv", from: { root: "drive", rel: "Empreendedorismo/Fabrikam", driveId: "F1" }, to: { root: "drive", rel: "Empreendedorismo/Fabrikam.app" }, claude: true }),
      expect.objectContaining({ op: "mv", from: { root: "local", path: "/Users/me/projects/Fabrikam" }, to: { root: "local", path: "/Users/me/projects/Fabrikam.app" } }),
    ])
  })
  it("rename: a folder with another name stays; a folder without a known path is a warning", () => {
    const plan = buildOperationPlan({ project: op({ drive: [
      { resourceId: "r1", folderId: "F1", label: "Docs", path: "Empreendedorismo/Docs", appAccess: false },
      { resourceId: "r2", folderId: "F2", label: "X", path: null, appAccess: false },
    ] }) }, { kind: "RENAME", name: "New" })
    expect(plan.fs).toEqual([])
    expect(plan.warnings).toHaveLength(2)
  })
  it("move: the folder goes into the group's folder; other resources are manual", () => {
    const group = op({ id: "g2", name: "Ideias", slug: "ideias", parentId: null, parentName: null, drive: [{ resourceId: "g", folderId: "G", label: "Ideias", path: "Empreendedorismo/Ideias de projetos", appAccess: false }] })
    const plan = buildOperationPlan({ project: op({ otherResources: [{ type: "INFRA_SERVICE", label: "fabrikam-api", url: "https://api.fabrikam.app", value: null }] }), group }, { kind: "MOVE", groupId: "g2" })
    expect(plan.fs[0]).toMatchObject({ op: "mv", to: { root: "drive", rel: "Empreendedorismo/Ideias de projetos/Fabrikam" } })
    expect(plan.manual[0]).toMatch(/Infra service “fabrikam-api”/)
  })
  it("move to a group without a known folder: nothing moves, and it says so", () => {
    const group = op({ id: "g2", name: "Sem pasta", drive: [] })
    const plan = buildOperationPlan({ project: op(), group }, { kind: "MOVE", groupId: "g2" })
    expect(plan.fs).toEqual([])
    expect(plan.warnings[0]).toMatch(/no Drive folder/)
  })
  it("promote: Kogno only, the folder stays", () => {
    const plan = buildOperationPlan({ project: op() }, { kind: "PROMOTE" })
    expect(plan.fs).toEqual([])
    expect(plan.kogno.join(" ")).toMatch(/top-level/)
  })
  it("merge: the folder moves inside the target's and its .kogno.json points at the target", () => {
    const target = op({ id: "t1", name: "Trade Notes", slug: "empreendedorismo/trade-notes", drive: [{ resourceId: "t", folderId: "T", label: "Trade ideas", path: "Empreendedorismo/Trade ideas", appAccess: true }] })
    const plan = buildOperationPlan({ project: op({ name: "Market Notes", drive: [{ resourceId: "r1", folderId: "F1", label: "Market Notes", path: "Empreendedorismo/Market Notes", appAccess: false }] }), target }, { kind: "MERGE", intoProjectId: "t1" })
    expect(plan.fs.map((s) => s.op)).toEqual(["mv", "write_kogno"])
    expect(plan.fs[1]).toMatchObject({ content: { slug: "empreendedorismo/trade-notes", projectId: "t1" } })
    expect(describeFsStep(plan.fs[0])).toBe("move Drive/Empreendedorismo/Market Notes → Drive/Empreendedorismo/Trade ideas/Market Notes (+ Claude Code memory)")
  })
  it("split: a new folder next to the source, with .kogno.json once the slug exists", () => {
    const before = buildOperationPlan({ project: op() }, { kind: "SPLIT", name: "Fabrikam API", taskIds: ["t1"], noteIds: [] })
    expect(before.fs.map((s) => s.op)).toEqual(["mkdir"])
    const after = buildOperationPlan({ project: op(), created: { id: "n1", slug: "empreendedorismo/fabrikam-api" } }, { kind: "SPLIT", name: "Fabrikam API", taskIds: ["t1"], noteIds: [] })
    expect(after.fs.map((s) => s.op)).toEqual(["mkdir", "write_kogno"])
    expect(after.fs[0]).toMatchObject({ at: { root: "drive", rel: "Empreendedorismo/Fabrikam API" } })
  })
  it("folder names lose / \\ : and stay NFC", () => {
    expect(safeFolderName(" A/B:C  d ".normalize("NFD"))).toBe("A-B-C d")
    expect(safeFolderName("Educação".normalize("NFD"))).toBe("Educação".normalize("NFC"))
  })
})

describe("UNI-07 archive checklist", () => {
  it("splits resources into Drive folders (movable only with app access), infra and the rest", () => {
    const c = buildArchiveChecklist({
      project: { id: "p", name: "P", childCount: 2 },
      openTasks: [{ id: "t", title: "T", otherProjectIds: ["q"] }],
      resources: [
        { id: "d1", type: "DRIVE_FOLDER", label: "Mine", url: "u", value: null, externalId: "F1", appAccess: true },
        { id: "d2", type: "DRIVE_FOLDER", label: "Old", url: "u", value: null, externalId: "F2", appAccess: false },
        { id: "i", type: "INFRA_SERVICE", label: null, url: null, value: "kogno-db", externalId: null, appAccess: false },
        { id: "u", type: "URL", label: "site", url: "https://x", value: null, externalId: null, appAccess: false },
        { id: "g", type: "GIT_REPO", label: "repo", url: "https://github.com/a/b", value: null, externalId: null, appAccess: false },
      ],
    })
    expect(c.driveFolders.map((f) => [f.resourceId, f.canMove])).toEqual([["d1", true], ["d2", false]])
    expect(c.infra.map((i) => i.label)).toEqual(["kogno-db", "site"])
    expect(c.others.map((o) => o.resourceId)).toEqual(["g"])
    expect(c.openTasks[0].alsoInOtherProjects).toBe(true)
    expect(c.subProjects).toBe(2)
  })
  it("open tasks are kept unless asked otherwise", () => {
    expect(parseOpenTaskAction(undefined)).toBe("keep")
    expect(parseOpenTaskAction("delete")).toBe("keep")
    expect(parseOpenTaskAction("move")).toBe("move")
  })
})

describe("UNI-01/05 .kogno.json and Claude Code paths", () => {
  it(".kogno.json round-trips and rejects junk", () => {
    vi.stubEnv("APP_URL", "https://kogno.app")
    const f = kognoFileContent({ slug: "acme/geral", id: "p1" })
    expect(parseKognoFile(serialiseKognoFile(f))).toEqual({ slug: "acme/geral", projectId: "p1", workspace: "kogno.app" })
    expect(parseKognoFile("nope")).toBeNull()
    expect(parseKognoFile("{}")).toBeNull()
    vi.unstubAllEnvs()
  })
  it("one folder, two memory directories: NFC and NFD encode differently", () => {
    const p = "/Users/me/Meu Drive/Educação/Marta"
    expect(claudeProjectDirName(p.normalize("NFC"))).toBe("-Users-me-Meu-Drive-Educa--o-Marta")
    expect(claudeProjectDirVariants(p)).toEqual(["-Users-me-Meu-Drive-Educa--o-Marta", "-Users-me-Meu-Drive-Educac-a-o-Marta"])
    expect(hasUnicodeVariants("/plain/path")).toBe(false)
  })
})

describe("embedded scripts stay in sync with scripts/", () => {
  const root = path.resolve(__dirname, "../../..")
  it("apply-op.py", () => {
    expect(APPLY_OP_PY).toBe(readFileSync(path.join(root, "scripts/reorg/apply-op.py"), "utf8"))
    const script = applyOpScript({ title: "T", fs: [] })
    const b64 = script.match(/PLAN_B64 = "([^"]+)"/)![1]
    expect(JSON.parse(Buffer.from(b64, "base64").toString("utf8"))).toEqual({ title: "T", fs: [] })
  })
  it("kogno-context.sh, with the key and URL written in when given", () => {
    expect(KOGNO_HOOK_SH).toBe(readFileSync(path.join(root, "scripts/claude/kogno-context.sh"), "utf8"))
    const s = kognoHookScript({ key: "ms_abc", url: "https://kogno.app" })
    expect(s).toContain('KEY="ms_abc"')
    expect(s).toContain('URL="https://kogno.app"')
    expect(s).not.toContain('KEY="$KOGNO_API_KEY"')
  })
})
