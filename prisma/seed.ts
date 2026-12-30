/**
 * prisma/seed.ts
 * Demo data for a fresh self-hosted instance: `npx prisma db seed`
 * (or `npx tsx prisma/seed.ts`). Entirely fictional, all rows source "human".
 *
 *   SEED_EMAIL=you@example.com npx prisma db seed
 *   SEED_NAME="Your Name"   optional display name when the user row is created
 *   SEED_FORCE=1            seed even if the workspace already has content
 *
 * Without SEED_EMAIL it exits. With a SEED_EMAIL that has no user yet, it
 * creates the User + Workspace the way the sign-in hook does (src/lib/auth.ts:
 * one workspace per user). Sign in with that address afterwards, by email link
 * or with Google, and you land in the seeded workspace. The address must pass
 * ALLOWED_EMAILS if that is set.
 *
 * It only writes rows; it never reads or migrates anything else. Run the
 * migrations first (`npx prisma migrate deploy`).
 */
import "dotenv/config"
import { PrismaClient } from "../src/generated/prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import { baseSlug } from "../src/lib/project-slug"

const DAY_MS = 86_400_000

/** Midnight UTC of today shifted by `days`. */
function day(today: Date, days: number): Date {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()))
  return new Date(d.getTime() + days * DAY_MS)
}

/** Midnight UTC, `years` and `months` back from today. */
function ago(today: Date, years: number, months = 0): Date {
  return new Date(Date.UTC(today.getUTCFullYear() - years, today.getUTCMonth() - months, 1))
}

const FICTIONAL_NAMES = ["Ana Costa", "Bruno Reis", "Chen Wei", "Maria Silva", "Daniel Park"] as const

/** The demo content as plain data (no ids, no database). Dates are relative to `today`. */
export function demoData(today: Date = new Date()) {
  const projects = [
    { key: "launch", name: "Acme Website Relaunch", description: "Redesign and relaunch of the Acme marketing site.", parent: null, favorite: true, goalHours: 6 },
    { key: "launch-copy", name: "Launch Copy", description: "Messaging and copy for the relaunch.", parent: "launch", favorite: false },
    { key: "ops", name: "Globex Onboarding", description: "Get the Globex account set up and running.", parent: null, favorite: false, goalHours: 4 },
    { key: "home", name: "Home Renovation", description: "Kitchen refit, one room at a time.", parent: null, favorite: false, goalHours: 2 },
  ]

  const people = [
    { key: "ana", name: "Ana Costa", email: "ana.costa@acme.example", company: "Acme", title: "Head of Marketing", projects: [["launch", "CLIENT"]] },
    { key: "bruno", name: "Bruno Reis", email: "bruno.reis@acme.example", company: "Acme", title: "Designer", projects: [["launch", "PARTNER"], ["launch-copy", "PARTNER"]] },
    { key: "chen", name: "Chen Wei", email: "chen.wei@globex.example", company: "Globex", title: "Operations Lead", projects: [["ops", "CLIENT"]] },
    { key: "maria", name: "Maria Silva", email: "maria.silva@initech.example", company: "Initech", title: "Contractor", projects: [["home", "SUPPLIER"]] },
    { key: "daniel", name: "Daniel Park", email: "daniel.park@globex.example", company: "Globex", title: "Accountant", projects: [["ops", "ACCOUNTANT"]] },
  ] as const

  const tasks = [
    { title: "Review homepage wireframes", project: "launch", due: -2, status: "NOT_DONE", priority: "HIGH", person: "bruno", note: "Acme relaunch sync" },
    { title: "Send copy draft to Ana", project: "launch-copy", due: 0, status: "NOT_DONE", priority: "MEDIUM", person: "ana" },
    { title: "Send Chen the access list", project: "ops", due: 0, status: "NOT_DONE", priority: "NONE", person: "chen" },
    { title: "Draft the launch email", project: "launch-copy", due: 1, status: "NOT_DONE", priority: "NONE" },
    { title: "Measure the kitchen wall", project: "home", due: 1, status: "NOT_DONE", priority: "NONE" },
    { title: "Pick analytics tool for the new site", project: "launch", due: 5, status: "NOT_DONE", priority: "LOW" },
    { title: "Book usability test sessions", project: "launch", due: 9, status: "NOT_DONE", priority: "NONE" },
    { title: "Collect brand assets from Acme", project: "launch", due: -6, status: "DONE", priority: "MEDIUM", person: "ana" },
    { title: "Kick-off call with Globex", project: "ops", due: -4, status: "DONE", priority: "HIGH", person: "chen" },
    { title: "Share onboarding checklist with Chen", project: "ops", due: 2, status: "NOT_DONE", priority: "HIGH", person: "chen" },
    { title: "Ask Daniel for the invoicing details", project: "ops", due: 7, status: "NOT_DONE", priority: "MEDIUM", person: "daniel" },
    { title: "Choose kitchen tiles", project: "home", due: 14, status: "NOT_DONE", priority: "NONE" },
    { title: "Get a second quote from Maria", project: "home", due: -1, status: "NOT_DONE", priority: "MEDIUM", person: "maria" },
    // Agreed in the meeting going on today.
    { title: "Send Ana two headline options", project: "launch", due: 2, status: "NOT_DONE", priority: "NONE", person: "ana", note: "Acme homepage review" },
    { title: "Ask legal about the customer logos", project: "launch", due: 3, status: "NOT_DONE", priority: "NONE", note: "Acme homepage review" },
  ] as const

  const notes = [
    {
      title: "Relaunch goals",
      projects: ["launch"],
      people: ["ana"],
      bodyMd: "# Relaunch goals\n\n- Faster pages: under 2 s on mobile\n- One clear call to action per page\n- Case studies up front\n\n## Out of scope\n\nThe blog migration waits for phase 2.",
    },
    {
      title: "Homepage copy ideas",
      projects: ["launch-copy"],
      people: ["bruno"],
      bodyMd: "# Homepage copy ideas\n\n> Lead with what the customer gets, not what we do.\n\n1. Short headline, one line\n2. Three proof points\n3. A single button: **Book a call**",
    },
    {
      title: "Globex onboarding plan",
      projects: ["ops"],
      people: ["chen", "daniel"],
      bodyMd: "# Globex onboarding plan\n\n## Week 1\n\n- [x] Kick-off call\n- [ ] Access to their tools\n- [ ] Invoicing details\n\n## Week 2\n\nFirst deliverable review with Chen.",
    },
    {
      title: "Kitchen refit: decisions so far",
      projects: ["home"],
      people: ["maria"],
      bodyMd: "# Kitchen refit: decisions so far\n\n- Keep the layout, replace cabinets and worktop\n- Budget ceiling agreed with the family\n- Maria quotes labour only; we buy the materials\n\n**Open:** tiles and lighting.",
    },
    {
      title: "How I plan my week",
      projects: [],
      people: [],
      bodyMd: "# How I plan my week\n\n1. Monday: pick the three things that matter\n2. Daily: star one commitment on Today\n3. Friday: review, postpone what is stale\n\nKeep it small. A short list gets done.",
    },
    {
      title: "Books to read",
      projects: [],
      people: [],
      bodyMd: "# Books to read\n\n- *Deep Work*\n- *The Mom Test*\n- *Four Thousand Weeks*",
    },
  ]

  // Two past meetings and the one going on today, its agenda half filled in.
  const meetings = [
    {
      title: "Acme relaunch kick-off",
      dayOffset: -10,
      time: "10:00",
      projects: ["launch"],
      people: ["ana", "bruno"],
      bodyMd: "**Scope**\n\n- New homepage, pricing page and case studies\n- The blog waits for phase 2\n\n**Who does what**\n\n- Ana approves the copy, Bruno the design",
    },
    {
      title: "Acme relaunch sync",
      dayOffset: -3,
      time: "10:00",
      projects: ["launch"],
      people: ["ana", "bruno"],
      bodyMd: "**Decisions**\n\n- Launch date stays at the end of next month\n- Bruno owns the wireframes, Ana the copy sign-off\n\n**Next steps**\n\n- Bruno: wireframes by Friday\n- Ana: confirm the case studies",
    },
    {
      title: "Acme homepage review",
      dayOffset: 0,
      time: "10:00",
      projects: ["launch"],
      people: ["ana", "bruno"],
      bodyMd: "1. Wireframes: what is still open?\n   - Ana likes version B, with the form higher up\n2. Headline\n   - Too long on mobile. Two shorter options by Friday\n3. Customer logos\n   - Legal has to approve them first\n4. Usability tests: who do we invite?\n5. Launch date",
    },
  ]

  const agenda = {
    title: "Globex weekly check-in",
    dayOffset: 2,
    time: "15:00",
    projects: ["ops"],
    people: ["chen"],
    bodyMd: "1. Onboarding checklist status\n2. Access to their tools\n3. Invoicing details\n4. Date for the first deliverable review",
  }

  // An agenda started before anyone booked the meeting.
  const undatedAgenda = {
    title: "Kitchen quote with Maria",
    projects: ["home"],
    people: ["maria"],
    bodyMd: "1. What the labour price includes\n2. Can she start in spring?\n3. Who orders the worktop",
  }

  const routines = [
    { title: "Weekly review", repeatType: "WEEKLY", repeatDays: [5], priority: "MEDIUM", description: "Look back at the week, plan the next one.", projects: [] as string[] },
    { title: "Check the Acme analytics", repeatType: "MONTHLY", repeatDays: [] as number[], priority: "LOW", description: "Traffic and conversions after the relaunch.", projects: ["launch"] },
  ] as const

  // Weekly plan: minutes per project and day, counted from today; `worked` in minutes.
  const focus = [
    { project: "launch", day: 0, minutes: 90, worked: 35 },
    { project: "ops", day: 0, minutes: 60, worked: 0 },
    { project: "launch", day: 1, minutes: 90, worked: 0 },
    { project: "home", day: 1, minutes: 30, worked: 0 },
    { project: "ops", day: 2, minutes: 60, worked: 0 },
  ]

  const track = {
    name: "Learn the new analytics tool",
    shortName: "Analytics",
    goal: "Read the relaunch numbers without help",
    project: "launch",
    steps: ["Watch the intro course", "Set up a test site", "Build the first funnel", "Share a weekly report"],
  }

  const comments = [
    { task: "Send copy draft to Ana", text: "Ana wants the short version first.", author: "me" },
    { task: "Send copy draft to Ana", text: "Draft saved in the note Homepage copy ideas.", author: "claude" },
  ]

  // No HEALTH milestones in demo data.
  const milestones = [
    { category: "WORK", kind: "START", date: ago(today, 3), precision: "MONTH", title: "Joined Acme", line: "Job at Acme" },
    { category: "WORK", kind: "CHANGE", date: ago(today, 1, 2), precision: "MONTH", title: "Promoted to team lead", line: "Job at Acme" },
    { category: "HOME", kind: "SINGLE", date: ago(today, 2), precision: "YEAR", title: "Moved to a new apartment", line: null },
    { category: "FAMILY", kind: "SINGLE", date: ago(today, 1, 5), precision: "DAY", title: "Family trip to the coast", line: null },
  ] as const

  return { projects, people, tasks, notes, meetings, agenda, undatedAgenda, routines, milestones, focus, track, comments }
}

function threeLetterBase(name: string): string {
  const cleaned = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z]/g, "").toUpperCase()
  return cleaned.length >= 3 ? cleaned.slice(0, 3) : cleaned.padEnd(3, "X")
}

async function main() {
  const email = process.env.SEED_EMAIL?.trim().toLowerCase()
  if (!email) {
    console.error("SEED_EMAIL is required: the address you will sign in with.\n  SEED_EMAIL=you@example.com npx prisma db seed")
    process.exit(1)
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set.")
    process.exit(1)
  }
  const force = process.env.SEED_FORCE === "1"

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
  try {
    const today = new Date()
    const data = demoData(today)

    // The user and workspace, as the sign-in hook creates them.
    const user = await prisma.user.upsert({
      where: { email },
      create: { email, name: process.env.SEED_NAME?.trim() || null },
      update: {},
    })
    const workspace = await prisma.workspace.upsert({
      where: { userId: user.id },
      create: { userId: user.id },
      update: {},
    })
    const ws = workspace.id

    const [pc, tc, nc] = await Promise.all([
      prisma.project.count({ where: { workspaceId: ws } }),
      prisma.task.count({ where: { workspaceId: ws } }),
      prisma.note.count({ where: { workspaceId: ws } }),
    ])
    if (pc + tc + nc > 0 && !force) {
      console.error(`Workspace of ${email} already has ${pc} projects, ${tc} tasks, ${nc} notes. Set SEED_FORCE=1 to seed anyway.`)
      process.exit(1)
    }

    const existingSlugs = new Set((await prisma.project.findMany({ where: { workspaceId: ws }, select: { slug: true } })).map((p) => p.slug))
    const existingCodes = new Set((await prisma.person.findMany({ where: { workspaceId: ws }, select: { threeLetterCode: true } })).map((p) => p.threeLetterCode))
    const journal: { workspaceId: string; date: Date; eventType: "CREATED"; entityType: "TASK" | "NOTE" | "PROJECT" | "ROUTINE" | "PERSON" | "MILESTONE"; entityId: string; metadata: { origin: string } }[] = []
    const log = (entityType: (typeof journal)[number]["entityType"], entityId: string) =>
      journal.push({ workspaceId: ws, date: new Date(), eventType: "CREATED", entityType, entityId, metadata: { origin: "seed" } })

    // Projects (parents first, so a sub-project gets "group/name").
    const projectId = new Map<string, string>()
    const slugOf = new Map<string, string>()
    for (const p of data.projects) {
      let slug = baseSlug(p.name, p.parent ? slugOf.get(p.parent) : null)
      for (let n = 2; existingSlugs.has(slug); n++) slug = `${baseSlug(p.name, p.parent ? slugOf.get(p.parent) : null)}-${n}`
      existingSlugs.add(slug)
      slugOf.set(p.key, slug)
      const row = await prisma.project.create({
        data: { workspaceId: ws, name: p.name, slug, description: p.description, isFavorite: p.favorite, ...("goalHours" in p && p.goalHours ? { focusMinutes: p.goalHours * 60, focusUnit: "WEEK", focusMode: "HOURS" } : {}), parentId: p.parent ? projectId.get(p.parent) : null },
      })
      projectId.set(p.key, row.id)
      log("PROJECT", row.id)
    }

    // People, linked to projects.
    const personId = new Map<string, string>()
    for (const p of data.people) {
      let code = threeLetterBase(p.name)
      for (let i = 1; existingCodes.has(code); i++) code = code.slice(0, 2) + i
      existingCodes.add(code)
      const row = await prisma.person.create({
        data: {
          workspaceId: ws, name: p.name, email: p.email, company: p.company, title: p.title, threeLetterCode: code,
          projects: { create: p.projects.map(([k, role]) => ({ projectId: projectId.get(k)!, role })) },
        },
      })
      personId.set(p.key, row.id)
      log("PERSON", row.id)
    }

    // Tasks.
    const taskId = new Map<string, string>()
    for (const t of data.tasks) {
      const done = t.status === "DONE"
      const due = day(today, t.due)
      const row = await prisma.task.create({
        data: {
          workspaceId: ws, title: t.title, status: t.status, priority: t.priority, source: "human",
          progress: done ? 100 : 0, dueDate: due, completedAt: done ? due : null,
          projects: { create: [{ projectId: projectId.get(t.project)! }] },
          ...("person" in t && t.person ? { people: { create: [{ personId: personId.get(t.person)! }] } } : {}),
        },
      })
      taskId.set(t.title, row.id)
      log("TASK", row.id)
    }
    for (const [i, c] of data.comments.entries()) {
      await prisma.taskComment.create({ data: { taskId: taskId.get(c.task)!, text: c.text, author: c.author, createdAt: new Date(today.getTime() - (data.comments.length - i) * 3_600_000) } })
    }

    // The week's focus plan and a track, first step done.
    await prisma.focusBlock.createMany({
      data: data.focus.map((f) => ({ workspaceId: ws, projectId: projectId.get(f.project)!, day: day(today, f.day), plannedMinutes: f.minutes, workedSeconds: f.worked * 60 })),
    })
    const track = await prisma.track.create({
      data: { workspaceId: ws, name: data.track.name, shortName: data.track.shortName, goal: data.track.goal, projectId: projectId.get(data.track.project)!, startDate: day(today, -7), weekdays: [] },
    })
    for (const [i, title] of data.track.steps.entries()) {
      const done = i === 0
      const row = await prisma.task.create({
        data: {
          workspaceId: ws, title, source: "human", trackId: track.id, trackOrder: i + 1, status: done ? "DONE" : "NOT_DONE",
          progress: done ? 100 : 0, completedAt: done ? day(today, -2) : null,
          projects: { create: [{ projectId: projectId.get(data.track.project)! }] },
        },
      })
      log("TASK", row.id)
    }

    // Notes, meetings (saved, with the tasks agreed in them) and agendas (drafts, dated or not).
    const noteInputs = [
      ...data.notes.map((n) => ({ ...n, isDraft: false, date: null as Date | null, time: null as string | null })),
      ...data.meetings.map((m) => ({ ...m, isDraft: false, date: day(today, m.dayOffset) as Date | null, time: m.time as string | null })),
      { ...data.agenda, isDraft: true, date: day(today, data.agenda.dayOffset), time: data.agenda.time },
      { ...data.undatedAgenda, isDraft: true, date: null, time: null },
    ]
    for (const n of noteInputs) {
      const meeting = n.date !== null
      const row = await prisma.note.create({
        data: {
          workspaceId: ws, title: n.title, bodyMd: n.bodyMd, source: "human", isDraft: n.isDraft,
          date: n.date, time: n.time, ...(meeting && { locationType: "VIDEO_CALL" as const }),
          projects: { create: n.projects.map((k) => ({ projectId: projectId.get(k)! })) },
          people: { create: n.people.map((k) => ({ personId: personId.get(k)! })) },
          tasks: { connect: data.tasks.filter((t) => "note" in t && t.note === n.title).map((t) => ({ id: taskId.get(t.title)! })) },
        },
      })
      log("NOTE", row.id)
    }

    // Routines.
    for (const r of data.routines) {
      const row = await prisma.routine.create({
        data: {
          workspaceId: ws, title: r.title, description: r.description, priority: r.priority,
          repeatType: r.repeatType, repeatDays: [...r.repeatDays], startDate: day(today, -14),
          projects: { create: r.projects.map((k) => ({ projectId: projectId.get(k)! })) },
        },
      })
      log("ROUTINE", row.id)
    }

    // Milestones, with a line for the job.
    const lineId = new Map<string, string>()
    for (const m of data.milestones) {
      if (m.line && !lineId.has(m.line)) {
        const line = await prisma.milestoneLine.create({ data: { workspaceId: ws, category: m.category, kind: "OTHER", title: m.line } })
        lineId.set(m.line, line.id)
      }
      const row = await prisma.milestone.create({
        data: {
          workspaceId: ws, category: m.category, kind: m.kind, date: m.date, datePrecision: m.precision, title: m.title,
          lineId: m.line ? lineId.get(m.line) : null,
        },
      })
      log("MILESTONE", row.id)
    }

    await prisma.journalEntry.createMany({ data: journal })

    console.log(`Seeded demo data for ${email} (${data.projects.length} projects, ${data.tasks.length} tasks, ${noteInputs.length} notes, ${data.people.length} people).`)
  } finally {
    await prisma.$disconnect()
  }
}

// Run only as a script, so tests can import demoData.
if (process.argv[1] && /seed\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}

export { FICTIONAL_NAMES }
