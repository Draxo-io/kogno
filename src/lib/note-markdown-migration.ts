/**
 * Planning half of the NOT-20 migration (legacy TipTap JSON → bodyMd), kept
 * free of I/O so it is unit-tested; `scripts/migrate-notes-markdown.ts` does
 * the database reads/writes and file output.
 */

import { convertTiptapJson, hasMarkdown, legacyDoc } from "./note-body"
import { compareConversion } from "./note-markdown-check"

export interface MigrationNoteRow {
  id: string
  workspaceId: string
  title: string
  body: unknown
  bodyMd: string | null
  archived: boolean
}

export type MigrationStatus =
  /** bodyMd already set — never touched. */
  | "already_markdown"
  /** Neither body nor bodyMd has content. */
  | "empty"
  /** Legacy body that converts to nothing visible (e.g. one empty paragraph). */
  | "empty_body"
  /** Converts with every visible word kept. */
  | "migrate"
  /** Converts, but the loss check found missing text or unknown node types. */
  | "lossy"

export interface MigrationEntry {
  id: string
  workspaceId: string
  title: string
  archived: boolean
  status: MigrationStatus
  /** bodyMd is "" (not NULL) while a legacy body exists: possibly cleared by the user. */
  bodyMdEmptyString: boolean
  /** Has bodyMd and a legacy body (NOT-21: some were rewritten just by opening them). */
  bothFormats: boolean
  jsonTextLength: number
  markdownTextLength: number
  markdownLength: number
  missingWords: string[]
  unknownTypes: string[]
  /** The Markdown to write (only for migrate / lossy). */
  markdown?: string
}

export interface MigrationPlan {
  counts: Record<MigrationStatus | "total" | "bothFormats" | "bodyMdEmptyString" | "withUnknownTypes", number>
  entries: MigrationEntry[]
}

function hasLegacyBody(body: unknown): boolean {
  const doc = legacyDoc(body)
  return !!doc && Array.isArray(doc.content) && doc.content.length > 0
}

export function planMigration(rows: MigrationNoteRow[], peopleByWorkspace: Map<string, Set<string>>): MigrationPlan {
  const counts: MigrationPlan["counts"] = {
    total: rows.length,
    already_markdown: 0,
    empty: 0,
    empty_body: 0,
    migrate: 0,
    lossy: 0,
    bothFormats: 0,
    bodyMdEmptyString: 0,
    withUnknownTypes: 0,
  }
  const entries: MigrationEntry[] = []

  for (const row of rows) {
    const legacy = hasLegacyBody(row.body)
    const base = {
      id: row.id,
      workspaceId: row.workspaceId,
      title: row.title,
      archived: row.archived,
      bodyMdEmptyString: row.bodyMd !== null && row.bodyMd.trim() === "" && legacy,
      bothFormats: hasMarkdown(row) && legacy,
      jsonTextLength: 0,
      markdownTextLength: 0,
      markdownLength: 0,
      missingWords: [] as string[],
      unknownTypes: [] as string[],
    }
    if (base.bothFormats) counts.bothFormats++
    if (base.bodyMdEmptyString) counts.bodyMdEmptyString++

    if (hasMarkdown(row)) {
      counts.already_markdown++
      entries.push({ ...base, status: "already_markdown", markdownLength: row.bodyMd!.length })
      continue
    }
    if (!legacy) {
      counts.empty++
      entries.push({ ...base, status: "empty" })
      continue
    }

    const known = peopleByWorkspace.get(row.workspaceId) ?? new Set<string>()
    const { markdown, unknownTypes } = convertTiptapJson(row.body, { knownPersonIds: known })
    const loss = compareConversion(row.body, markdown)
    const entry: MigrationEntry = {
      ...base,
      status: "migrate",
      jsonTextLength: loss.jsonText.length,
      markdownTextLength: loss.markdownText.length,
      markdownLength: markdown.length,
      missingWords: loss.missingWords.slice(0, 50),
      unknownTypes,
      markdown,
    }
    if (unknownTypes.length) counts.withUnknownTypes++

    if (!markdown.trim() && !loss.jsonText) {
      entry.status = "empty_body"
      delete entry.markdown
    } else if (!loss.identical || loss.missingWords.length > 0 || unknownTypes.length > 0) {
      entry.status = "lossy"
    }
    counts[entry.status]++
    entries.push(entry)
  }
  return { counts, entries }
}

function cell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\s+/g, " ").slice(0, 80)
}

export function renderReportMarkdown(plan: MigrationPlan, meta: { mode: string; database: string; generatedAt: string; written?: number }): string {
  const c = plan.counts
  const lines = [
    `# NOT-20 — notes JSON → Markdown (${meta.mode})`,
    "",
    `- Generated: ${meta.generatedAt}`,
    `- Database: ${meta.database}`,
    ...(meta.written !== undefined ? [`- **Written: ${meta.written}**`] : []),
    "",
    "| Status | Notes |",
    "|---|---|",
    `| Total | ${c.total} |`,
    `| Already Markdown (untouched) | ${c.already_markdown} |`,
    `| Empty (nothing to do) | ${c.empty} |`,
    `| Legacy body with no visible text | ${c.empty_body} |`,
    `| **To migrate (lossless)** | ${c.migrate} |`,
    `| **Lossy (review)** | ${c.lossy} |`,
    `| Both formats present (NOT-21) | ${c.bothFormats} |`,
    `| bodyMd = "" with a legacy body (maybe cleared by the user) | ${c.bodyMdEmptyString} |`,
    `| With unknown node/mark types | ${c.withUnknownTypes} |`,
    "",
  ]
  const lossy = plan.entries.filter((e) => e.status === "lossy")
  if (lossy.length) {
    lines.push("## Lossy conversions", "", "| Note | Title | JSON chars | MD chars | Missing words | Unknown types |", "|---|---|---|---|---|---|")
    for (const e of lossy) {
      lines.push(`| ${e.id} | ${cell(e.title)} | ${e.jsonTextLength} | ${e.markdownTextLength} | ${cell(e.missingWords.slice(0, 10).join(" "))} | ${e.unknownTypes.join(", ")} |`)
    }
    lines.push("")
  }
  const cleared = plan.entries.filter((e) => e.bodyMdEmptyString)
  if (cleared.length) {
    lines.push('## bodyMd = "" but a legacy body exists', "", "Migrating these restores the old JSON content. Check them before --apply.", "")
    for (const e of cleared) lines.push(`- ${e.id} — ${cell(e.title)}`)
    lines.push("")
  }
  const migrate = plan.entries.filter((e) => e.status === "migrate")
  if (migrate.length) {
    lines.push("## Lossless conversions", "", "| Note | Title | JSON chars | MD text chars | Markdown length |", "|---|---|---|---|---|")
    for (const e of migrate) lines.push(`| ${e.id} | ${cell(e.title)} | ${e.jsonTextLength} | ${e.markdownTextLength} | ${e.markdownLength} |`)
    lines.push("")
  }
  return lines.join("\n")
}
