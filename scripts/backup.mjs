/**
 * Manual backup script — exports all workspace data to JSON.
 * Run: node scripts/backup.mjs
 */
import pg from "pg"
import { writeFileSync, mkdirSync } from "fs"
import { join, dirname } from "path"
import { fileURLToPath } from "url"
import { readFileSync } from "fs"

const __dirname = dirname(fileURLToPath(import.meta.url))

// Load DATABASE_URL from .env
const envPath = join(__dirname, "../.env")
const envContent = readFileSync(envPath, "utf8")
const dbUrlMatch = envContent.match(/DATABASE_URL="([^"]+)"/)
if (!dbUrlMatch) { console.error("DATABASE_URL not found in .env"); process.exit(1) }
const DATABASE_URL = dbUrlMatch[1]

const { Pool } = pg
const pool = new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } })

async function query(sql, params = []) {
  const res = await pool.query(sql, params)
  return res.rows
}

async function backup() {
  console.log("Connecting to database...")

  const workspaces = await query(`SELECT * FROM "Workspace"`)
  console.log(`Found ${workspaces.length} workspace(s)`)

  const allData = []

  for (const workspace of workspaces) {
    const wid = workspace.id

    const [projects, projectPeople, people, tasks, taskProjects, taskPeople,
           notes, noteProjects, notePeople, annotations, routines, journalEntries] = await Promise.all([
      query(`SELECT * FROM "Project" WHERE "workspaceId" = $1`, [wid]),
      query(`SELECT * FROM "ProjectPerson" WHERE "projectId" IN (SELECT id FROM "Project" WHERE "workspaceId" = $1)`, [wid]),
      query(`SELECT * FROM "Person" WHERE "workspaceId" = $1`, [wid]),
      query(`SELECT * FROM "Task" WHERE "workspaceId" = $1`, [wid]),
      query(`SELECT * FROM "TaskProject" WHERE "taskId" IN (SELECT id FROM "Task" WHERE "workspaceId" = $1)`, [wid]),
      query(`SELECT * FROM "TaskPerson" WHERE "taskId" IN (SELECT id FROM "Task" WHERE "workspaceId" = $1)`, [wid]),
      query(`SELECT * FROM "Note" WHERE "workspaceId" = $1`, [wid]),
      query(`SELECT * FROM "NoteProject" WHERE "noteId" IN (SELECT id FROM "Note" WHERE "workspaceId" = $1)`, [wid]),
      query(`SELECT * FROM "NotePerson" WHERE "noteId" IN (SELECT id FROM "Note" WHERE "workspaceId" = $1)`, [wid]),
      query(`SELECT * FROM "NoteAnnotation" WHERE "noteId" IN (SELECT id FROM "Note" WHERE "workspaceId" = $1)`, [wid]),
      query(`SELECT * FROM "Routine" WHERE "workspaceId" = $1`, [wid]),
      query(`SELECT * FROM "JournalEntry" WHERE "workspaceId" = $1`, [wid]),
    ])

    allData.push({
      exportedAt: new Date().toISOString(),
      workspaceId: wid,
      counts: {
        projects: projects.length,
        people: people.length,
        tasks: tasks.length,
        notes: notes.length,
        routines: routines.length,
        annotations: annotations.length,
        journalEntries: journalEntries.length,
      },
      workspace,
      projects,
      projectPeople,
      people,
      tasks,
      taskProjects,
      taskPeople,
      notes,
      noteProjects,
      notePeople,
      annotations,
      routines,
      journalEntries,
    })

    console.log(`\nWorkspace ${wid}:`)
    console.log(`  Projects: ${projects.length}`)
    console.log(`  People: ${people.length}`)
    console.log(`  Tasks: ${tasks.length}`)
    console.log(`  Notes: ${notes.length} (${annotations.length} comments)`)
    console.log(`  Routines: ${routines.length}`)
    console.log(`  Journal entries: ${journalEntries.length}`)
  }

  mkdirSync(join(__dirname, "../backups"), { recursive: true })
  const filename = `backup-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`
  const outPath = join(__dirname, "../backups", filename)
  writeFileSync(outPath, JSON.stringify(allData, null, 2))

  console.log(`\n✓ Backup saved to: backups/${filename}`)
  console.log(`  File size: ${(readFileSync(outPath).length / 1024).toFixed(1)} KB`)
}

backup()
  .catch((e) => { console.error("Backup failed:", e); process.exit(1) })
  .finally(() => pool.end())
