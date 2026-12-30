/**
 * NOT-20 — one-off migration of legacy TipTap JSON note bodies to Markdown.
 *
 *   DATABASE_URL=postgres://… npx tsx scripts/migrate-notes-markdown.ts            # dry run (default)
 *   DATABASE_URL=postgres://… npx tsx scripts/migrate-notes-markdown.ts --apply --confirm <db-name>
 *
 * Options:
 *   --dry-run            (default) convert everything, write the report, change nothing
 *   --apply              write bodyMd for the notes the report lists as lossless
 *   --confirm <db-name>  required with --apply: the database name in DATABASE_URL
 *   --include-lossy      with --apply, also write the notes the loss check flagged
 *   --reembed            with --apply, also set "embeddedAt" = NULL so the embedding
 *                        job re-embeds the migrated text (off by default)
 *   --workspace <id>     only this workspace
 *   --out <dir>          report directory (default backups/notes-markdown-migration,
 *                        gitignored: the report has note titles)
 *
 * Conversion = the note editor's own extensions + tiptap-markdown serializer
 * (src/lib/note-body.ts). --apply only writes notes whose bodyMd is NULL/blank
 * and whose body is non-empty, with one raw UPDATE of "bodyMd" (plus
 * "embeddedAt" with --reembed): `body` is kept as the backup, updatedAt is not
 * touched (Prisma's @updatedAt is client-side) and nothing is journaled.
 *
 * Run it against a restored copy first, then in production right after a
 * fresh dump (see CLAUDE.md, "Database safety").
 */

import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Pool } from "pg"
import { planMigration, renderReportMarkdown, type MigrationNoteRow } from "../src/lib/note-markdown-migration"

interface Args {
  apply: boolean
  confirm: string | null
  includeLossy: boolean
  reembed: boolean
  workspace: string | null
  out: string
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    apply: false,
    confirm: null,
    includeLossy: false,
    reembed: false,
    workspace: null,
    out: "backups/notes-markdown-migration",
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--apply") args.apply = true
    else if (a === "--dry-run") args.apply = false
    else if (a === "--include-lossy") args.includeLossy = true
    else if (a === "--reembed") args.reembed = true
    else if (a === "--confirm") args.confirm = argv[++i] ?? null
    else if (a === "--workspace") args.workspace = argv[++i] ?? null
    else if (a === "--out") args.out = argv[++i] ?? args.out
    else throw new Error(`Unknown option: ${a}`)
  }
  return args
}

function describeDb(url: string): { label: string; name: string } {
  const u = new URL(url)
  const name = decodeURIComponent(u.pathname.replace(/^\//, ""))
  return { label: `${u.hostname}:${u.port || "5432"}/${name}`, name }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set.")
  const db = describeDb(url)
  const mode = args.apply ? "apply" : "dry-run"
  console.log(`[migrate-notes-markdown] mode=${mode} database=${db.label}`)

  if (args.apply && args.confirm !== db.name) {
    throw new Error(`--apply needs --confirm ${db.name} (the database name in DATABASE_URL).`)
  }

  const pool = new Pool({ connectionString: url, max: 2 })
  try {
    const wsFilter = args.workspace ? `WHERE "workspaceId" = $1` : ""
    const wsParams = args.workspace ? [args.workspace] : []
    const notes = await pool.query<MigrationNoteRow>(
      `SELECT id, "workspaceId", title, body, "bodyMd", ("archivedAt" IS NOT NULL) AS archived
         FROM "Note" ${wsFilter}
        ORDER BY "createdAt"`,
      wsParams,
    )
    const people = await pool.query<{ id: string; workspaceId: string }>(
      `SELECT id, "workspaceId" FROM "Person" ${wsFilter}`,
      wsParams,
    )
    const peopleByWorkspace = new Map<string, Set<string>>()
    for (const p of people.rows) {
      const set = peopleByWorkspace.get(p.workspaceId) ?? new Set<string>()
      set.add(p.id)
      peopleByWorkspace.set(p.workspaceId, set)
    }

    const plan = planMigration(notes.rows, peopleByWorkspace)
    console.log("[migrate-notes-markdown] counts", plan.counts)

    let written: number | undefined
    if (args.apply) {
      const targets = plan.entries.filter((e) => e.status === "migrate" || (args.includeLossy && e.status === "lossy"))
      const client = await pool.connect()
      written = 0
      try {
        await client.query("BEGIN")
        for (const e of targets) {
          const res = await client.query(
            `UPDATE "Note"
                SET "bodyMd" = $1${args.reembed ? `, "embeddedAt" = NULL` : ""}
              WHERE id = $2
                AND ("bodyMd" IS NULL OR btrim("bodyMd") = '')
                AND body IS NOT NULL`,
            [e.markdown, e.id],
          )
          written += res.rowCount ?? 0
        }
        await client.query("COMMIT")
      } catch (err) {
        await client.query("ROLLBACK")
        throw err
      } finally {
        client.release()
      }
      console.log(`[migrate-notes-markdown] wrote bodyMd for ${written} of ${targets.length} notes`)
    }

    const generatedAt = new Date().toISOString()
    mkdirSync(args.out, { recursive: true })
    const stamp = generatedAt.replace(/[:.]/g, "-")
    const base = join(args.out, `notes-markdown-${mode}-${stamp}`)
    writeFileSync(
      `${base}.json`,
      JSON.stringify({ generatedAt, mode, database: db.label, written, counts: plan.counts, notes: plan.entries }, null, 2),
    )
    writeFileSync(`${base}.md`, renderReportMarkdown(plan, { mode, database: db.label, generatedAt, written }))
    console.log(`[migrate-notes-markdown] report: ${base}.md / .json`)
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error(`[migrate-notes-markdown] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
