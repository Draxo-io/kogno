"use client"

import type { FocusBlockView, FocusMode, FocusUnit, ProjectFocusView } from "@/server/services/focus"
import type { FocusTask } from "@/lib/focus-tasks"
import type { NotTodayUndo } from "@/server/services/focus-tasks"
import { localDayString } from "@/lib/follow-ups"
import { announceTasksChanged } from "@/lib/tasks-changed"

export type { FocusTask, NotTodayUndo, FocusBlockView, FocusMode, FocusUnit, ProjectFocusView }

/** TDY-02: the day's tasks done in the block (urgent first) and how many of its project are overdue. */
export type DayBlock = FocusBlockView & { todayTasks: FocusTask[]; overdue: { count: number; urgent: boolean } }

export interface FocusDay {
  day: string
  blocks: DayBlock[]
  focus: ProjectFocusView[]
  reviewsDue: { project: { id: string; name: string }; every: FocusUnit }[]
  /** FOC-04: false until this week has at least one quota. */
  weekPlanned?: boolean
}

/** FOC-04: the week's focus plan. */
export interface WeekPlan {
  week: string
  today: string
  days: string[]
  rows: {
    project: { id: string; name: string }
    goal: { minutes: number; unit: FocusUnit; mode: FocusMode } | null
    asked: number | null
    /** extra: FOC-05, the day's share of the hours bank (minutes to make up; negative when ahead). done: "Done for today". */
    quotas: Record<string, { id: string; minutes: number; worked: number; done: boolean; extra: number }>
    planned: number
    /** FOC-05, Hours to meet: minutes owed in the period (negative: ahead) and its last day. */
    bank: { balance: number; until: string } | null
  }[]
  previousWeekPlanned: boolean
}

export interface FocusOverview {
  today: string
  focus: ProjectFocusView[]
  outOfFocus: { id: string; name: string; openTasks: number; postponed: number; lastActivity: string | null }[]
}

export interface FocusSettings {
  focusMinutes: number | null
  focusUnit: string | null
  reviewEvery: string | null
  focusMode: string | null
}

export const FOCUS_CHANGED = "kogno:focus-changed"
const changed = () => window.dispatchEvent(new Event(FOCUS_CHANGED))

export const UNITS: { value: FocusUnit; label: string; per: string }[] = [
  { value: "DAY", label: "day", per: "today" },
  { value: "WEEK", label: "week", per: "this week" },
  { value: "MONTH", label: "month", per: "this month" },
  { value: "BIMESTER", label: "2 months", per: "these 2 months" },
  { value: "QUARTER", label: "quarter", per: "this quarter" },
  { value: "SEMESTER", label: "semester", per: "this semester" },
  { value: "YEAR", label: "year", per: "this year" },
]
/** FOC-05: the two kinds of goal. */
export const MODES: { value: FocusMode; label: string; hint: string }[] = [
  { value: "HOURS", label: "Hours to meet", hint: "What a day misses moves to the days left in the period; extra time counts." },
  { value: "RESERVED", label: "Reserved time", hint: "Time set aside: when the day's work is done, so is the day. A missed day leaves no debt." },
]
export const modeLabel = (m: string | null | undefined) => MODES.find((x) => x.value === m)?.label ?? MODES[0].label

export const unitLabel = (u: string | null | undefined) => UNITS.find((x) => x.value === u)?.label ?? "week"
export const unitPer = (u: string | null | undefined) => UNITS.find((x) => x.value === u)?.per ?? "this week"

async function json<T>(r: Response | null, fallback: string): Promise<T> {
  if (!r?.ok) throw new Error((await r?.json().catch(() => ({})))?.error ?? fallback)
  return r.json()
}

export async function loadFocusDay(day = localDayString()): Promise<FocusDay | null> {
  const r = await fetch(`/api/focus?day=${day}`).catch(() => null)
  const d = r?.ok ? await r.json().catch(() => null) : null
  return d && Array.isArray(d.blocks) && Array.isArray(d.focus) && Array.isArray(d.reviewsDue) ? d : null
}

export async function loadFocusOverview(): Promise<FocusOverview | null> {
  const r = await fetch(`/api/focus/overview?today=${localDayString()}`).catch(() => null)
  const d = r?.ok ? await r.json().catch(() => null) : null
  return d && Array.isArray(d.focus) ? d : null
}

export async function loadProjectFocus(projectId: string): Promise<{ focus: ProjectFocusView | null; coveredBy: { id: string; name: string } | null; settings: FocusSettings } | null> {
  const r = await fetch(`/api/projects/${encodeURIComponent(projectId)}/focus?today=${localDayString()}`).catch(() => null)
  return r?.ok ? r.json() : null
}

/** Saves a project's goal (null minutes clears it). */
export async function saveProjectFocus(projectId: string, s: Partial<FocusSettings>) {
  await json(await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s),
  }).catch(() => null), "Couldn't save the goal")
  changed()
}

export async function createBlock(body: { projectId: string; day?: string; startTime?: string | null; minutes?: number; kind?: "FOCUS" | "REVIEW" }): Promise<FocusBlockView> {
  const r = await fetch("/api/focus", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ day: localDayString(), ...body }) }).catch(() => null)
  const b = await json<FocusBlockView>(r, "Couldn't create the block")
  changed()
  return b
}

/** `quiet`: don't announce the change yet (the caller does it when its own step is over). */
export async function blockAction(id: string, body: Record<string, unknown>, opts: { quiet?: boolean } = {}): Promise<FocusBlockView> {
  const r = await fetch(`/api/focus/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
  const b = await json<FocusBlockView>(r, "Couldn't update the block")
  if (!opts.quiet) changed()
  if (body.action === "end") announceTasksChanged()
  return b
}

export async function deleteBlock(id: string) {
  await json(await fetch(`/api/focus/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null), "Couldn't remove the block")
  changed()
}

export interface NotTodayResult { to: string; moved: number; urgent: number; undo: NotTodayUndo }

async function postNotToday<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const r = await fetch("/api/focus/not-today", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
  const res = await json<T>(r, fallback)
  changed()
  announceTasksChanged()
  return res
}
/** TDY-02: the focus and its tasks that can wait go to the project's next day. */
export const notToday = (id: string) => postNotToday<NotTodayResult>({ id }, "Couldn't move the focus")
export const undoNotToday = (undo: NotTodayUndo) => postNotToday<{ day: string }>({ undo }, "Couldn't undo it")

/** Seconds worked, counting the run in progress. */
export function liveSeconds(b: Pick<FocusBlockView, "workedSeconds" | "runningSince">, now = Date.now()) {
  return b.workedSeconds + (b.runningSince ? Math.max(0, Math.floor((now - new Date(b.runningSince).getTime()) / 1000)) : 0)
}

export const fmtMinutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}` : `${m} min`)
/** A running timer, shown in whole minutes only: seconds ticking by add pressure, not information. */
export const fmtClock = (s: number) => fmtMinutes(Math.floor(s / 60))

export async function loadWeekPlan(week?: string): Promise<WeekPlan | null> {
  const r = await fetch(`/api/focus/week?today=${localDayString()}${week ? `&week=${week}` : ""}`).catch(() => null)
  const d = r?.ok ? await r.json().catch(() => null) : null
  return d && Array.isArray(d.days) && Array.isArray(d.rows) ? d : null
}

/** One day's quota for a project (0 removes it). */
export async function setQuota(projectId: string, day: string, minutes: number) {
  await json(await fetch("/api/focus/week", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, day, minutes }),
  }).catch(() => null), "Couldn't save the quota")
  changed()
}

/** FOC-05: corrects the minutes worked on a project on one day. */
export async function setWorked(projectId: string, day: string, worked: number) {
  await json(await fetch("/api/focus/week", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, day, worked }),
  }).catch(() => null), "Couldn't save the time")
  changed()
}

export async function copyPreviousWeek(week: string): Promise<{ copied: number }> {
  const res = await json<{ copied: number }>(await fetch("/api/focus/week/copy", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ week }),
  }).catch(() => null), "Couldn't copy last week")
  changed()
  return res
}

/** Quota choices in the week grid (minutes; 0 = none). */
export const QUOTA_CHOICES = [0, 15, 30, 45, 60, 90, 120, 150, 180, 240]

export type ActiveBlock = FocusBlockView & { currentTask: { id: string; title: string } | null }

/** The block for the floating pill: running, or paused today; null when none. */
export async function loadActiveBlock(): Promise<ActiveBlock | null> {
  const r = await fetch(`/api/focus/active?today=${localDayString()}`).catch(() => null)
  const d = r?.ok ? await r.json().catch(() => null) : null
  return d?.block && typeof d.block.id === "string" ? d.block : null
}
