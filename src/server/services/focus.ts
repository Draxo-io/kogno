/**
 * Goals and Focus (FOC-04, 11/12/2026; was FOC-03).
 *
 * - A **goal** is how much a project gets: minutes per day, week, month,
 *   bimester, quarter, semester or year (`Project.focusMinutes/focusUnit`),
 *   with an optional review. A goal on a parent covers its sub-projects'
 *   tasks; each block counts only for its own project.
 * - **Focus** is the week's plan: a daily quota per project (a FocusBlock of
 *   kind FOCUS, no start time), made from scratch each week ("copy last week"
 *   helps). A quota is done any time that day: timer or minutes by hand. What
 *   is not done does not roll over; it only shows on the goal's bar.
 * During a block the project page is the workspace, its tasks the queue.
 * A task of the project due or scheduled on a quota's day is done in it
 * (Today shows it there). Ending a block writes a note on the project.
 * Projects with open tasks and no goal (nor their parent) are "out of focus".
 * The old weekly slot fields on Project are no longer used (cleared by
 * 20261211000001_goals_focus).
 */

import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { addDaysTo } from "@/lib/follow-ups"
import { createNote } from "./notes"
import { dateOnlyString, toDateOnly } from "./dates"
import { invalid, notFound } from "./errors"
import { workspaceToday } from "./workspace-day"
import { focusRowTasks } from "./focus-tasks"
import { ANSWER_GRACE_MINUTES, askAfterMinutes, hoursBank, type BankDay } from "@/lib/focus-bank"

export const FOCUS_UNITS = ["DAY", "WEEK", "MONTH", "BIMESTER", "QUARTER", "SEMESTER", "YEAR"] as const
export type FocusUnit = (typeof FOCUS_UNITS)[number]
const KINDS = ["FOCUS", "REVIEW"] as const
const WEEKDAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const
/** Weeks in one unit, to compare a goal with a week's plan. */
/** Weeks in each unit. A goal per day counts the 5 weekdays only: weekends are margin (11/12/2026). */
const WEEKS_PER: Record<FocusUnit, number> = { DAY: 1 / 5, WEEK: 1, MONTH: 52 / 12, BIMESTER: 52 / 6, QUARTER: 13, SEMESTER: 26, YEAR: 52 }

export const isUnit = (v: unknown): v is FocusUnit => FOCUS_UNITS.includes(v as FocusUnit)

/**
 * FOC-05, the goal's kind. RESERVED ("Reserved time", e.g. Jurídico): the
 * time is set aside; finishing the day's work early meets the day ("Done for
 * today") and a missed day leaves no debt. HOURS ("Hours to meet", e.g. a
 * study goal; the default): what a day misses moves to the quota days left in
 * the period (lib/focus-bank.ts).
 */
export const FOCUS_MODES = ["RESERVED", "HOURS"] as const
export type FocusMode = (typeof FOCUS_MODES)[number]
export const focusModeOf = (v: unknown): FocusMode => (v === "RESERVED" ? "RESERVED" : "HOURS")

/** [first, last] day of the period of `unit` that holds `day` (weeks run Monday–Sunday). */
export function periodRange(day: string, unit: FocusUnit): [string, string] {
  if (unit === "DAY") return [day, day]
  if (unit === "WEEK") {
    const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
    const start = addDaysTo(day, -dow)
    return [start, addDaysTo(start, 6)]
  }
  const [y, m] = day.split("-").map(Number)
  if (unit === "YEAR") return [`${y}-01-01`, `${y}-12-31`]
  const size = { MONTH: 1, BIMESTER: 2, QUARTER: 3, SEMESTER: 6 }[unit]
  const first = Math.floor((m - 1) / size) * size + 1
  const last = first + size - 1
  const lastDay = new Date(Date.UTC(y, last, 0)).getUTCDate()
  return [`${y}-${String(first).padStart(2, "0")}-01`, `${y}-${String(last).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`]
}

/** The minutes a week a goal asks for, at its pace. */
export function askedPerWeek(minutes: number | null, unit: string | null): number | null {
  if (!minutes || !isUnit(unit)) return null
  return Math.round(minutes / WEEKS_PER[unit])
}

/** Seconds worked in a block, counting the run in progress. */
export function liveSeconds(b: { workedSeconds: number; runningSince: Date | null }, now: Date = new Date()): number {
  return b.workedSeconds + (b.runningSince ? Math.max(0, Math.floor((now.getTime() - b.runningSince.getTime()) / 1000)) : 0)
}

/** Weekday names or numbers → sorted 0–6. */
export function parseWeekdays(v: unknown): number[] {
  if (!Array.isArray(v)) return []
  const out = new Set<number>()
  for (const x of v) {
    if (typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 6) out.add(x)
    else if (typeof x === "string") {
      const i = WEEKDAY_NAMES.indexOf(x.trim().toLowerCase().slice(0, 3) as (typeof WEEKDAY_NAMES)[number])
      if (i >= 0) out.add(i)
    }
  }
  return [...out].sort((a, b) => a - b)
}

const clean = {
  time: (v: unknown) => (typeof v === "string" && /^\d{2}:\d{2}$/.test(v) ? v : null),
  minutes: (v: unknown) => (typeof v === "number" && v > 0 ? Math.min(Math.round(v), 100 * 60) : null),
}

/** The goal fields a project PATCH may set (null / 0 clears the goal). */
export function parseFocusSettings(b: { focusMinutes?: unknown; focusUnit?: unknown; reviewEvery?: unknown; focusMode?: unknown }) {
  const out: { focusMinutes?: number | null; focusUnit?: string | null; reviewEvery?: string | null; focusMode?: string | null } = {}
  if (b.focusMinutes !== undefined) out.focusMinutes = clean.minutes(typeof b.focusMinutes === "string" ? Number(b.focusMinutes) : b.focusMinutes)
  if (b.focusUnit !== undefined) out.focusUnit = isUnit(b.focusUnit) ? b.focusUnit : null
  if (b.reviewEvery !== undefined) out.reviewEvery = isUnit(b.reviewEvery) && b.reviewEvery !== "DAY" ? b.reviewEvery : null
  if (b.focusMode !== undefined) out.focusMode = FOCUS_MODES.includes(b.focusMode as FocusMode) ? (b.focusMode as FocusMode) : null
  if (out.focusMinutes && out.focusUnit === undefined) out.focusUnit = "WEEK"
  return out
}

const projectName = (p: { name: string; parent?: { name: string } | null }) => (p.parent ? `${p.parent.name} › ${p.name}` : p.name)

/** Minutes worked in the project's own blocks between two days. */
async function workedMinutes(workspaceId: string, projectId: string, from: string, to: string) {
  const blocks = await prisma.focusBlock.findMany({
    where: { workspaceId, projectId, day: { gte: toDateOnly(from)!, lte: toDateOnly(to)! } },
    select: { workedSeconds: true, runningSince: true },
  })
  return Math.round(blocks.reduce((n, b) => n + liveSeconds(b), 0) / 60)
}

const focusSelect = {
  id: true, name: true, parentId: true, parent: { select: { name: true, focusMinutes: true } },
  focusMinutes: true, focusUnit: true, reviewEvery: true, focusMode: true,
} as const

/** Minutes of FOCUS quotas planned for the project in the week holding `day`. */
async function plannedInWeek(workspaceId: string, projectId: string, day: string) {
  const [from, to] = periodRange(day, "WEEK")
  const agg = await prisma.focusBlock.aggregate({
    where: { workspaceId, projectId, kind: "FOCUS", day: { gte: toDateOnly(from)!, lte: toDateOnly(to)! } },
    _sum: { plannedMinutes: true },
  })
  return agg._sum.plannedMinutes ?? 0
}

/** One project's goal: how much, worked in the current period, and this week's plan against its pace. */
async function focusOf(workspaceId: string, p: { id: string; name: string; parent: { name: string } | null; focusMinutes: number | null; focusUnit: string | null; reviewEvery: string | null; focusMode: string | null }, today: string) {
  const unit: FocusUnit = isUnit(p.focusUnit) ? p.focusUnit : "WEEK"
  const [from, to] = periodRange(today, unit)
  const asked = askedPerWeek(p.focusMinutes, unit) ?? 0
  const planned = await plannedInWeek(workspaceId, p.id, today)
  return {
    project: { id: p.id, name: projectName(p) },
    minutes: p.focusMinutes!,
    unit,
    mode: focusModeOf(p.focusMode),
    worked: await workedMinutes(workspaceId, p.id, from, to),
    period: { from, to },
    reviewEvery: (isUnit(p.reviewEvery) ? p.reviewEvery : null) as FocusUnit | null,
    /** This week's quotas against the minutes a week the goal asks (a goal per day asks the 5 weekdays). */
    week: { planned, asked, short: planned + 1 < asked },
  }
}
export type ProjectFocusView = Awaited<ReturnType<typeof focusOf>>

/** Every project with a target, and the projects out of focus (open tasks, no target here or on the parent). */
export async function listFocus(workspaceId: string, opts: { today?: string | null } = {}) {
  const today = opts.today || (await workspaceToday(workspaceId))
  const rows = await prisma.project.findMany({
    where: { workspaceId, archivedAt: null, focusMinutes: { gt: 0 } },
    select: focusSelect,
    orderBy: { name: "asc" },
  })
  const focus = []
  for (const p of rows) focus.push(await focusOf(workspaceId, p, today))
  return { today, focus, outOfFocus: await outOfFocus(workspaceId) }
}

export async function projectFocus(workspaceId: string, projectId: string, today?: string | null) {
  const p = await prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: focusSelect })
  if (!p) throw notFound()
  const d = today || (await workspaceToday(workspaceId))
  return {
    focus: p.focusMinutes ? await focusOf(workspaceId, p, d) : null,
    // A target on the parent covers this sub-project's tasks.
    coveredBy: !p.focusMinutes && p.parentId && p.parent?.focusMinutes ? { id: p.parentId, name: p.parent.name } : null,
    settings: { focusMinutes: p.focusMinutes, focusUnit: p.focusUnit, reviewEvery: p.reviewEvery, focusMode: p.focusMode },
  }
}

/** Active projects with open tasks, no target and no parent with one. A parent stands for its sub-projects. */
export async function outOfFocus(workspaceId: string) {
  const projects = await prisma.project.findMany({
    where: { workspaceId, archivedAt: null, status: "ACTIVE" },
    select: { id: true, name: true, parentId: true, focusMinutes: true, parent: { select: { name: true } } },
  })
  const byId = new Map(projects.map((p) => [p.id, p]))
  const covered = (p: (typeof projects)[number]) => !!p.focusMinutes || (!!p.parentId && !!byId.get(p.parentId)?.focusMinutes)
  const out = []
  for (const p of projects) {
    if (covered(p)) continue
    // A sub-project is listed under its uncovered parent, unless a sibling made the parent partly covered.
    if (p.parentId && byId.has(p.parentId) && !byId.get(p.parentId)!.focusMinutes) {
      const siblingsCovered = projects.some((q) => q.parentId === p.parentId && q.focusMinutes)
      if (!siblingsCovered) continue
    }
    const ids = [p.id, ...projects.filter((q) => q.parentId === p.id && !q.focusMinutes).map((q) => q.id)]
    const tasks = await prisma.task.findMany({
      where: { workspaceId, archivedAt: null, status: "NOT_DONE", assigneePersonId: null, projects: { some: { projectId: { in: ids } } } },
      select: { updatedAt: true, _count: { select: { postponements: { where: { kind: "POSTPONED" } } } } },
    })
    if (!tasks.length) continue
    out.push({
      id: p.id,
      name: projectName(p),
      openTasks: tasks.length,
      postponed: tasks.reduce((n, t) => n + t._count.postponements, 0),
      lastActivity: dateOnlyString(new Date(Math.max(...tasks.map((t) => t.updatedAt.getTime())))),
    })
  }
  return out.sort((a, b) => b.openTasks - a.openTasks)
}

/** projectId → covered by a target (its own or its parent's), for the projects list's marks. */
export async function focusMarks(workspaceId: string) {
  const rows = await prisma.project.findMany({ where: { workspaceId, archivedAt: null }, select: { id: true, parentId: true, focusMinutes: true } })
  const own = new Set(rows.filter((r) => r.focusMinutes).map((r) => r.id))
  return Object.fromEntries(rows.filter((r) => own.has(r.id) || (r.parentId && own.has(r.parentId))).map((r) => [r.id, own.has(r.id) ? "own" : "parent"]))
}

// ─── Blocks ────────────────────────────────────────────────

const blockSelect = {
  id: true, projectId: true, day: true, startTime: true, plannedMinutes: true, kind: true, status: true,
  runningSince: true, aliveAt: true, workedSeconds: true, currentTaskId: true, sessionNotes: true, noteId: true, endedAt: true,
  project: { select: { id: true, name: true, parent: { select: { name: true } }, focusMinutes: true, focusUnit: true, focusMode: true } },
} as const

type BlockRow = Awaited<ReturnType<typeof loadBlock>>
async function loadBlock(workspaceId: string, id: string) {
  const b = await prisma.focusBlock.findFirst({ where: { id, workspaceId }, select: blockSelect })
  if (!b) throw notFound("Block not found")
  return b
}

/** When a running block asks "still working?": some time after the user was last seen in it. */
const askAtOf = (b: { runningSince: Date | null; aliveAt: Date | null; plannedMinutes: number }) => {
  if (!b.runningSince) return null
  const seen = b.aliveAt && b.aliveAt > b.runningSince ? b.aliveAt : b.runningSince
  return new Date(seen.getTime() + askAfterMinutes(b.plannedMinutes) * 60000)
}

function blockView(b: BlockRow, target?: { mode: FocusMode | null; extra: number }) {
  const goal = b.kind === "FOCUS" && b.project.focusMinutes ? focusModeOf(b.project.focusMode) : null
  const mode = target?.mode ?? goal
  const extra = mode === "HOURS" ? target?.extra ?? 0 : 0
  return {
    id: b.id,
    project: { id: b.project.id, name: projectName(b.project) },
    href: `/projects/${b.projectId}?block=${b.id}`,
    day: dateOnlyString(b.day),
    startTime: b.startTime,
    plannedMinutes: b.plannedMinutes,
    /** FOC-05: the goal's kind (null: no goal, or a review). */
    mode,
    /** FOC-05, Hours to meet: the day's quota plus its share of the period's balance (never below 0). */
    targetMinutes: Math.max(0, b.plannedMinutes + extra),
    extraMinutes: extra,
    /** Forgotten timers: when a running block asks "still working?". */
    askAt: askAtOf(b)?.toISOString() ?? null,
    kind: b.kind as "FOCUS" | "REVIEW",
    status: b.status as "PLANNED" | "ACTIVE" | "DONE",
    running: !!b.runningSince,
    runningSince: b.runningSince?.toISOString() ?? null,
    workedSeconds: b.workedSeconds,
    currentTaskId: b.currentTaskId,
    sessionNotes: b.sessionNotes,
    noteId: b.noteId,
  }
}
export type FocusBlockView = ReturnType<typeof blockView>

/** The block with its share of the goal's hours bank (FOC-05). */
async function viewWithTarget(workspaceId: string, b: BlockRow, today?: string) {
  if (b.kind !== "FOCUS" || !b.project.focusMinutes || focusModeOf(b.project.focusMode) !== "HOURS") return blockView(b)
  const day = dateOnlyString(b.day)!
  const bank = await bankFor(workspaceId, b.projectId, b.project.focusUnit, day, today || (await workspaceToday(workspaceId)))
  return blockView(b, { mode: "HOURS", extra: bank.extra[day] ?? 0 })
}

/**
 * FOC-05: the hours bank of a project's goal over its period (a goal per day
 * or week: the week holding `ref`), from its FOCUS quotas and time worked.
 */
export async function bankFor(workspaceId: string, projectId: string, unit: string | null, ref: string, today: string) {
  const u: FocusUnit = isUnit(unit) && unit !== "DAY" ? unit : "WEEK"
  const [from, to] = periodRange(ref, u)
  const blocks = await prisma.focusBlock.findMany({
    where: { workspaceId, projectId, kind: "FOCUS", day: { gte: toDateOnly(from)!, lte: toDateOnly(to)! } },
    select: { day: true, plannedMinutes: true, workedSeconds: true, runningSince: true },
  })
  const days: Record<string, BankDay> = {}
  for (const b of blocks) {
    const d = dateOnlyString(b.day)!
    const q = (days[d] ??= { minutes: 0, worked: 0 })
    q.minutes += b.plannedMinutes
    q.worked += Math.round(liveSeconds(b) / 60)
  }
  return { from, to, ...hoursBank(days, today) }
}

/**
 * Forgotten timers (FOC-05): a run nobody confirmed for long (see
 * askAfterMinutes) and left unanswered for ANSWER_GRACE_MINUTES more is
 * paused at the moment it asked "still working?". Runs on every read of the
 * running block, so it settles even with the app closed.
 */
export async function settleForgottenRuns(workspaceId: string, now = new Date()) {
  const running = await prisma.focusBlock.findMany({ where: { workspaceId, runningSince: { not: null } } })
  for (const b of running) {
    const askAt = askAtOf(b)!
    if (now.getTime() < askAt.getTime() + ANSWER_GRACE_MINUTES * 60000) continue
    await prisma.focusBlock.update({ where: { id: b.id }, data: { workedSeconds: await stopRun(b, askAt), runningSince: null, aliveAt: null } })
  }
}

export async function getBlock(workspaceId: string, id: string) {
  await settleForgottenRuns(workspaceId)
  return viewWithTarget(workspaceId, await loadBlock(workspaceId, id))
}

/**
 * The block to show in the floating focus pill on every page: the one running
 * (any day), else one paused today. Null when nothing is under way.
 */
export async function activeBlock(workspaceId: string, opts: { today?: string | null } = {}) {
  await settleForgottenRuns(workspaceId)
  const day = opts.today || (await workspaceToday(workspaceId))
  const today = toDateOnly(day)!
  const row =
    (await prisma.focusBlock.findFirst({ where: { workspaceId, runningSince: { not: null } }, select: blockSelect, orderBy: { runningSince: "desc" } })) ??
    (await prisma.focusBlock.findFirst({ where: { workspaceId, status: "ACTIVE", day: today }, select: blockSelect, orderBy: { updatedAt: "desc" } }))
  if (!row) return null
  const task = row.currentTaskId
    ? await prisma.task.findFirst({ where: { id: row.currentTaskId, workspaceId }, select: { id: true, title: true } })
    : null
  return { ...(await viewWithTarget(workspaceId, row, day)), currentTask: task }
}

/**
 * Today's (or `day`'s) blocks — each with its tasks of that day, which are
 * done in it (TDY-02, focus-tasks.ts) — the targets with what
 * was worked in their period, and the reviews due.
 */
export async function focusDay(workspaceId: string, day?: string | null) {
  await settleForgottenRuns(workspaceId)
  const d = day || (await workspaceToday(workspaceId))
  const date = toDateOnly(d)!
  const rows = await prisma.focusBlock.findMany({ where: { workspaceId, day: date }, select: blockSelect, orderBy: [{ startTime: "asc" }, { createdAt: "asc" }] })
  const tasks = await focusRowTasks(workspaceId, rows, d)
  const blocks = []
  for (const b of rows) blocks.push({ ...(await viewWithTarget(workspaceId, b, d)), todayTasks: tasks[b.id].tasks, overdue: tasks[b.id].overdue })
  const { focus } = await listFocus(workspaceId, { today: d })
  const reviewsDue = []
  for (const f of focus) {
    if (!f.reviewEvery) continue
    const [from] = periodRange(d, f.reviewEvery)
    const done = await prisma.focusBlock.count({ where: { workspaceId, projectId: f.project.id, kind: "REVIEW", day: { gte: toDateOnly(from)! } } })
    if (!done) reviewsDue.push({ project: f.project, every: f.reviewEvery })
  }
  const [wFrom, wTo] = periodRange(d, "WEEK")
  const weekPlanned = (await prisma.focusBlock.count({ where: { workspaceId, kind: "FOCUS", day: { gte: toDateOnly(wFrom)!, lte: toDateOnly(wTo)! } } })) > 0
  return { day: d, blocks, focus, reviewsDue, weekPlanned }
}

export interface BlockInput { projectId?: unknown; day?: unknown; startTime?: unknown; minutes?: unknown; kind?: unknown }

export async function createBlock(workspaceId: string, input: BlockInput) {
  const projectId = typeof input.projectId === "string" ? input.projectId : ""
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId, archivedAt: null }, select: { id: true, name: true } })
  if (!project) throw invalid("Pick a project")
  const kind = KINDS.includes(input.kind as (typeof KINDS)[number]) ? (input.kind as (typeof KINDS)[number]) : "FOCUS"
  const day = toDateOnly(input.day || (await workspaceToday(workspaceId)))!
  const minutes = clean.minutes(input.minutes) ?? (kind === "REVIEW" ? 30 : 60)
  const b = await prisma.focusBlock.create({
    data: { workspaceId, projectId, day, startTime: clean.time(input.startTime), plannedMinutes: Math.min(minutes, 8 * 60), kind },
    select: blockSelect,
  })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { title: project.name, action: kind === "REVIEW" ? "review_planned" : "focus_planned", day: dateOnlyString(day), minutes })
  return blockView(b)
}

/** Banks the run in progress and closes the open time entry of the current task. */
async function stopRun(block: { id: string; runningSince: Date | null; workedSeconds: number }, now: Date) {
  const banked = liveSeconds(block, now)
  const open = await prisma.timeEntry.findMany({ where: { blockId: block.id, stoppedAt: null }, select: { id: true, startedAt: true } })
  for (const e of open) {
    const at = now > e.startedAt ? now : e.startedAt
    await prisma.timeEntry.update({ where: { id: e.id }, data: { stoppedAt: at, duration: Math.max(1, Math.round((at.getTime() - e.startedAt.getTime()) / 60000)) } })
  }
  return banked
}

async function openEntry(workspaceId: string, blockId: string, taskId: string | null, now: Date) {
  if (!taskId) return
  const task = await prisma.task.findFirst({ where: { id: taskId, workspaceId }, select: { id: true } })
  if (task) await prisma.timeEntry.create({ data: { workspaceId, taskId, blockId, startedAt: now } })
}

export interface BlockAction { action?: unknown; taskId?: unknown; notes?: unknown; minutes?: unknown; startTime?: unknown; at?: unknown }

/** The most minutes a day can hold (a correction can't go beyond it). */
const MAX_DAY_MINUTES = 16 * 60

/**
 * start · pause (at: "ask" pauses when it asked "still working?") · end ·
 * work_on (taskId|null) · notes · plan (minutes, startTime) · add_minutes
 * (minutes, ± by hand) · set_worked (minutes: the time worked, corrected by
 * hand; stops the run) · alive (the user is still working: the question waits)
 */
export async function actOnBlock(workspaceId: string, id: string, body: BlockAction) {
  await settleForgottenRuns(workspaceId)
  const b = await prisma.focusBlock.findFirst({ where: { id, workspaceId } })
  if (!b) throw notFound("Block not found")
  const now = new Date()
  const action = String(body.action ?? "")
  if (action === "start") {
    if (b.status === "DONE") throw invalid("This block has ended")
    // One block runs at a time: starting this one pauses any other.
    const others = await prisma.focusBlock.findMany({ where: { workspaceId, runningSince: { not: null }, id: { not: id } } })
    for (const o of others) await prisma.focusBlock.update({ where: { id: o.id }, data: { workedSeconds: await stopRun(o, now), runningSince: null, aliveAt: null } })
    if (!b.runningSince) {
      await prisma.focusBlock.update({ where: { id }, data: { status: "ACTIVE", runningSince: now, aliveAt: now } })
      await openEntry(workspaceId, id, b.currentTaskId, now)
    }
  } else if (action === "pause") {
    // "I had stopped": the run ends when it asked "still working?" (never later than now).
    const askAt = body.at === "ask" ? askAtOf(b) : null
    const at = askAt && askAt < now ? askAt : now
    if (b.runningSince) await prisma.focusBlock.update({ where: { id }, data: { workedSeconds: await stopRun(b, at), runningSince: null, aliveAt: null } })
  } else if (action === "alive") {
    if (b.runningSince) await prisma.focusBlock.update({ where: { id }, data: { aliveAt: now } })
  } else if (action === "set_worked") {
    const m = typeof body.minutes === "number" ? Math.round(body.minutes) : Number.NaN
    if (!Number.isFinite(m) || m < 0 || m > MAX_DAY_MINUTES) throw invalid("Give the minutes worked (up to 16 h)")
    if (b.runningSince) await stopRun(b, now)
    await prisma.focusBlock.update({ where: { id }, data: { workedSeconds: m * 60, runningSince: null, aliveAt: null, ...(b.status !== "DONE" && { status: m > 0 ? "ACTIVE" : "PLANNED" }) } })
  } else if (action === "work_on") {
    const taskId = typeof body.taskId === "string" && body.taskId ? body.taskId : null
    if (b.runningSince) {
      const worked = await stopRun(b, now)
      await prisma.focusBlock.update({ where: { id }, data: { workedSeconds: worked, runningSince: now, aliveAt: now, currentTaskId: taskId } })
      await openEntry(workspaceId, id, taskId, now)
    } else {
      await prisma.focusBlock.update({ where: { id }, data: { currentTaskId: taskId } })
    }
  } else if (action === "notes") {
    await prisma.focusBlock.update({ where: { id }, data: { sessionNotes: typeof body.notes === "string" ? body.notes.slice(0, 20000) : null, ...(b.runningSince && { aliveAt: now }) } })
  } else if (action === "plan") {
    const m = clean.minutes(body.minutes)
    await prisma.focusBlock.update({ where: { id }, data: { ...(m && { plannedMinutes: Math.min(m, 8 * 60) }), ...(body.startTime !== undefined && { startTime: clean.time(body.startTime) }) } })
  } else if (action === "add_minutes") {
    // Worked without the timer: +15, +30 (or a negative correction).
    const m = typeof body.minutes === "number" ? Math.round(body.minutes) : Number.NaN
    if (!Number.isFinite(m) || m === 0 || Math.abs(m) > 8 * 60) throw invalid("Give the minutes worked")
    const worked = Math.max(0, b.workedSeconds + m * 60)
    await prisma.focusBlock.update({ where: { id }, data: { workedSeconds: worked, ...(b.status === "PLANNED" && worked > 0 && { status: "ACTIVE" }) } })
  } else if (action === "end") {
    if (b.status === "DONE") return getBlock(workspaceId, id)
    const worked = await stopRun(b, now)
    const noteId = await writeBlockNote(workspaceId, { ...b, workedSeconds: worked })
    await prisma.focusBlock.update({ where: { id }, data: { status: "DONE", workedSeconds: worked, runningSince: null, aliveAt: null, endedAt: now, noteId } })
  } else {
    throw invalid(`Unknown action: ${action}`)
  }
  return getBlock(workspaceId, id)
}

export async function deleteBlock(workspaceId: string, id: string) {
  const b = await prisma.focusBlock.findFirst({ where: { id, workspaceId } })
  if (!b) throw notFound("Block not found")
  if (b.workedSeconds > 0 || b.runningSince) throw invalid("This block has time on it: end it instead")
  await prisma.focusBlock.delete({ where: { id } })
  return { deleted: true }
}

const fmtDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

/** The note an ended block leaves on its project; null when nothing happened in it. */
async function writeBlockNote(workspaceId: string, b: { id: string; projectId: string; day: Date; kind: string; workedSeconds: number; sessionNotes: string | null }) {
  const minutes = Math.round(b.workedSeconds / 60)
  const notes = b.sessionNotes?.trim() ?? ""
  if (minutes < 1 && !notes) return null
  const project = await prisma.project.findUnique({ where: { id: b.projectId }, select: { name: true } })
  const entries = await prisma.timeEntry.findMany({ where: { blockId: b.id }, select: { duration: true, task: { select: { title: true, status: true } } } })
  const perTask = new Map<string, { minutes: number; done: boolean }>()
  for (const e of entries) {
    const t = perTask.get(e.task.title) ?? { minutes: 0, done: e.task.status === "DONE" }
    t.minutes += e.duration ?? 0
    perTask.set(e.task.title, t)
  }
  const lines = [
    `**${minutes} min** ${b.kind === "REVIEW" ? "of review" : "of focus"}.`,
    ...(perTask.size ? ["", "**Worked on**", ...[...perTask].map(([title, t]) => `- ${t.done ? "✓ " : ""}${title} · ${t.minutes} min`)] : []),
    ...(notes ? ["", notes] : []),
  ]
  const { note } = await createNote(workspaceId, {
    title: `${b.kind === "REVIEW" ? "Review" : "Focus"} · ${project?.name ?? "Project"} · ${fmtDay(b.day)}`,
    bodyMd: lines.join("\n"),
    date: dateOnlyString(b.day),
    projectIds: [b.projectId],
  })
  return note.id
}

// ─── Week plan (Focus) ─────────────────────────────────────

/**
 * The week holding `week` (any day of it; default this week): its 7 days, one
 * row per goal (and per project with quotas but no goal), each day's quota.
 */
export async function weekPlan(workspaceId: string, opts: { week?: string | null; today?: string | null } = {}) {
  await settleForgottenRuns(workspaceId)
  const today = opts.today || (await workspaceToday(workspaceId))
  const [from, to] = periodRange(opts.week || today, "WEEK")
  const days = Array.from({ length: 7 }, (_, i) => addDaysTo(from, i))
  const [goals, blocks, before] = await Promise.all([
    prisma.project.findMany({ where: { workspaceId, archivedAt: null, focusMinutes: { gt: 0 } }, select: focusSelect, orderBy: { name: "asc" } }),
    prisma.focusBlock.findMany({
      where: { workspaceId, kind: "FOCUS", day: { gte: toDateOnly(from)!, lte: toDateOnly(to)! } },
      select: { id: true, projectId: true, day: true, plannedMinutes: true, workedSeconds: true, runningSince: true, status: true, project: { select: { id: true, name: true, parent: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.focusBlock.count({ where: { workspaceId, kind: "FOCUS", day: { gte: toDateOnly(addDaysTo(from, -7))!, lt: toDateOnly(from)! } } }),
  ])
  type Quota = { id: string; minutes: number; worked: number; done: boolean; extra: number }
  type Row = {
    project: { id: string; name: string }; goal: { minutes: number; unit: FocusUnit; mode: FocusMode } | null; asked: number | null
    quotas: Record<string, Quota>; planned: number
    /** FOC-05, Hours to meet: minutes still owed in the period (negative: ahead), and when it ends. */
    bank: { balance: number; until: string } | null
  }
  const rows = new Map<string, Row>()
  for (const g of goals) {
    const unit: FocusUnit = isUnit(g.focusUnit) ? g.focusUnit : "WEEK"
    rows.set(g.id, { project: { id: g.id, name: projectName(g) }, goal: { minutes: g.focusMinutes!, unit, mode: focusModeOf(g.focusMode) }, asked: askedPerWeek(g.focusMinutes, unit), quotas: {}, planned: 0, bank: null })
  }
  for (const b of blocks) {
    const row = rows.get(b.projectId) ?? { project: { id: b.project.id, name: projectName(b.project) }, goal: null, asked: null, quotas: {}, planned: 0, bank: null }
    rows.set(b.projectId, row)
    const d = dateOnlyString(b.day)!
    const q = row.quotas[d] ?? { id: b.id, minutes: 0, worked: 0, done: false, extra: 0 }
    q.minutes += b.plannedMinutes
    q.worked += Math.round(liveSeconds(b) / 60)
    q.done ||= b.status === "DONE"
    row.quotas[d] = q
    row.planned += b.plannedMinutes
  }
  // The hours bank runs over the goal's period; the week shows its part of it.
  const ref = today >= from && today <= to ? today : from
  for (const row of rows.values()) {
    if (row.goal?.mode !== "HOURS") continue
    const bank = await bankFor(workspaceId, row.project.id, row.goal.unit, ref, today)
    row.bank = { balance: bank.balance, until: bank.to }
    for (const [d, e] of Object.entries(bank.extra)) if (row.quotas[d]) row.quotas[d].extra = e
  }
  return { week: from, today, days, rows: [...rows.values()], previousWeekPlanned: before > 0 }
}

/** Sets one project's quota for one day (0 removes it). One FOCUS block per project and day. */
export async function setQuota(workspaceId: string, input: { projectId?: unknown; day?: unknown; minutes?: unknown }) {
  const projectId = typeof input.projectId === "string" ? input.projectId : ""
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId, archivedAt: null }, select: { id: true, name: true } })
  if (!project) throw invalid("Pick a project")
  const day = toDateOnly(typeof input.day === "string" ? input.day : null)
  if (!day) throw invalid("Pick a day")
  const minutes = typeof input.minutes === "number" ? Math.max(0, Math.min(Math.round(input.minutes), 8 * 60)) : Number.NaN
  if (!Number.isFinite(minutes)) throw invalid("Give the minutes")
  const existing = await prisma.focusBlock.findMany({ where: { workspaceId, projectId, day, kind: "FOCUS" }, orderBy: { createdAt: "asc" } })
  if (minutes === 0) {
    const used = existing.filter((b) => b.workedSeconds > 0 || b.runningSince)
    if (used.length) throw invalid("Time was already logged on this day: it stays")
    if (existing.length) await prisma.focusBlock.deleteMany({ where: { id: { in: existing.map((b) => b.id) } } })
  } else if (existing.length) {
    await prisma.focusBlock.update({ where: { id: existing[0].id }, data: { plannedMinutes: minutes, startTime: null } })
  } else {
    await prisma.focusBlock.create({ data: { workspaceId, projectId, day, plannedMinutes: minutes } })
  }
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { title: project.name, action: "focus_quota", day: dateOnlyString(day), minutes })
  return { projectId, day: dateOnlyString(day), minutes }
}

/**
 * FOC-05: corrects the time worked on a project on one day (the Focus grid).
 * Stops a run in progress; with several blocks that day the first one holds
 * the total. A day with no quota gets a block of 0 planned minutes.
 */
export async function setWorked(workspaceId: string, input: { projectId?: unknown; day?: unknown; minutes?: unknown }) {
  const projectId = typeof input.projectId === "string" ? input.projectId : ""
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true, name: true } })
  if (!project) throw invalid("Pick a project")
  const day = toDateOnly(typeof input.day === "string" ? input.day : null)
  if (!day) throw invalid("Pick a day")
  const today = await workspaceToday(workspaceId)
  if (dateOnlyString(day)! > today) throw invalid("That day hasn't come yet")
  const minutes = typeof input.minutes === "number" ? Math.round(input.minutes) : Number.NaN
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > MAX_DAY_MINUTES) throw invalid("Give the minutes worked (up to 16 h)")
  const now = new Date()
  const blocks = await prisma.focusBlock.findMany({ where: { workspaceId, projectId, day, kind: "FOCUS" }, orderBy: { createdAt: "asc" } })
  if (!blocks.length) {
    if (minutes > 0) await prisma.focusBlock.create({ data: { workspaceId, projectId, day, plannedMinutes: 0, workedSeconds: minutes * 60, status: "DONE" } })
  } else {
    for (const [i, b] of blocks.entries()) {
      if (b.runningSince) await stopRun(b, now)
      await prisma.focusBlock.update({
        where: { id: b.id },
        data: { workedSeconds: i === 0 ? minutes * 60 : 0, runningSince: null, aliveAt: null, ...(b.status !== "DONE" && { status: i === 0 && minutes > 0 ? "ACTIVE" : "PLANNED" }) },
      })
    }
  }
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { title: project.name, action: "focus_worked", day: dateOnlyString(day), minutes })
  return { projectId, day: dateOnlyString(day), worked: minutes }
}

/** Copies last week's quotas into the week holding `week`, on the same weekdays; days already planned stay. */
export async function copyPreviousWeek(workspaceId: string, opts: { week?: string | null } = {}) {
  const [from] = periodRange(opts.week || (await workspaceToday(workspaceId)), "WEEK")
  const prevFrom = addDaysTo(from, -7)
  const prev = await prisma.focusBlock.findMany({
    where: { workspaceId, kind: "FOCUS", day: { gte: toDateOnly(prevFrom)!, lt: toDateOnly(from)! }, project: { archivedAt: null } },
    select: { projectId: true, day: true, plannedMinutes: true },
  })
  let copied = 0
  const seen = new Set<string>()
  for (const b of prev) {
    const day = toDateOnly(addDaysTo(dateOnlyString(b.day)!, 7))!
    const key = `${b.projectId}|${day.toISOString()}`
    if (seen.has(key)) continue
    seen.add(key)
    const exists = await prisma.focusBlock.count({ where: { workspaceId, projectId: b.projectId, day, kind: "FOCUS" } })
    if (exists) continue
    await prisma.focusBlock.create({ data: { workspaceId, projectId: b.projectId, day, plannedMinutes: b.plannedMinutes } })
    copied++
  }
  return { week: from, copied }
}
