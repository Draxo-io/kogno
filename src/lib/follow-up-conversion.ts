/**
 * Planning half of the follow-up migration (spec 2.1b, priorizacao fase 2
 * "migração dos Follow-up"): existing tasks that are really someone else's
 * delivery become follow-ups. Kept free of I/O so it is unit-tested;
 * `scripts/convert-followups.ts` reads the database and writes the report.
 *
 * Rule: an open task (not done, not archived, not already a follow-up)
 * whose title starts with "Follow up", "Follow-up", "Followup", "Aguardar"
 * or "Cobrar" and that has exactly one linked person → a follow-up with that
 * person as the assignee. With no person or several, it is only reported.
 */

export interface ConversionTaskRow {
  id: string
  workspaceId: string
  title: string
  status: "DONE" | "NOT_DONE"
  archived: boolean
  assigneePersonId: string | null
  people: { id: string; name: string }[]
}

export type ConversionStatus = "convert" | "no_person" | "several_people"

export interface ConversionEntry {
  id: string
  workspaceId: string
  title: string
  status: ConversionStatus
  /** The person who becomes the assignee ("convert" only). */
  assignee: { id: string; name: string } | null
  people: { id: string; name: string }[]
  /** The title without the prefix, offered with --rename. */
  suggestedTitle: string
}

const PREFIX = /^\s*(?:follow[\s-]?up|aguardar|cobrar)\b[\s:.,;-]*/iu

export function looksLikeFollowUp(title: string): boolean {
  return PREFIX.test(title)
}

/** "Follow up Ana: send the contract" → "send the contract"; the person's name after the prefix is dropped too. */
export function suggestTitle(title: string, personName?: string): string {
  let rest = title.replace(PREFIX, "")
  if (personName) {
    for (const n of [personName, personName.split(/\s+/)[0]]) {
      const re = new RegExp(`^(?:(?:com|with|o|a|do|da|ao|à)\\s+)?${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[\\s:.,;-]*`, "iu")
      if (re.test(rest)) { rest = rest.replace(re, ""); break }
    }
  }
  rest = rest.trim()
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : title.trim()
}

export function planConversion(rows: ConversionTaskRow[]) {
  const entries: ConversionEntry[] = []
  for (const r of rows) {
    if (r.archived || r.status === "DONE" || r.assigneePersonId || !looksLikeFollowUp(r.title)) continue
    const status: ConversionStatus = r.people.length === 1 ? "convert" : r.people.length === 0 ? "no_person" : "several_people"
    const assignee = status === "convert" ? r.people[0] : null
    entries.push({
      id: r.id, workspaceId: r.workspaceId, title: r.title, status, assignee, people: r.people,
      suggestedTitle: suggestTitle(r.title, assignee?.name),
    })
  }
  const counts = {
    candidates: entries.length,
    convert: entries.filter((e) => e.status === "convert").length,
    no_person: entries.filter((e) => e.status === "no_person").length,
    several_people: entries.filter((e) => e.status === "several_people").length,
  }
  return { entries, counts }
}

export function renderConversionReport(
  plan: ReturnType<typeof planConversion>,
  meta: { mode: string; database: string; generatedAt: string; written?: number; rename: boolean },
): string {
  const lines = [
    `# Follow-up conversion — ${meta.mode}`,
    "",
    `- Database: ${meta.database}`,
    `- Generated: ${meta.generatedAt}`,
    `- Candidates: ${plan.counts.candidates} · convert: ${plan.counts.convert} · no person: ${plan.counts.no_person} · several people: ${plan.counts.several_people}`,
    ...(meta.written !== undefined ? [`- Converted: ${meta.written}`] : []),
    `- Titles: ${meta.rename ? "renamed to the suggestion" : "kept (use --rename to apply the suggestion)"}`,
    "",
    "## Will become follow-ups",
    "",
    "| Task | Assignee | Suggested title |",
    "|---|---|---|",
    ...plan.entries.filter((e) => e.status === "convert").map((e) => `| ${e.title.replace(/\|/g, "\\|")} | ${e.assignee!.name} | ${e.suggestedTitle.replace(/\|/g, "\\|")} |`),
    "",
    "## Left as tasks (decide by hand)",
    "",
    "| Task | Why | People |",
    "|---|---|---|",
    ...plan.entries.filter((e) => e.status !== "convert").map((e) => `| ${e.title.replace(/\|/g, "\\|")} | ${e.status === "no_person" ? "no linked person" : "several people"} | ${e.people.map((p) => p.name).join(", ")} |`),
    "",
  ]
  return lines.join("\n")
}
