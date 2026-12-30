/**
 * Tracks (TRK-02): an ordered list of steps with no dates. Focus decides when
 * the work happens; the track keeps the order. Steps are ordinary tasks
 * (trackId, trackOrder, estimateMinutes): only the next open step of an
 * active track shows in Tasks and at the top of its project's focus session.
 * The forecast comes from the project's goal (Goals), shared by the active
 * tracks under that goal. TRK-01's dated steps and morning replan are gone
 *.
 */

import { leafProjectIds } from "./project-leaf"
import { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { commentAuthor } from "@/lib/comment-author"
import { DEFAULT_STEP_MINUTES, forecastFinish, MAX_TRACK_STEPS } from "@/lib/tracks"
import { askedPerWeek } from "./focus"
import { toDateOnly } from "./dates"
import { invalid, notFound } from "./errors"
import { assertOwned } from "@/lib/workspace-guard"
import { workspaceToday } from "./workspace-day"

const STATUSES = ["ACTIVE", "PAUSED", "DONE"] as const
type TrackStatus = (typeof STATUSES)[number]

export interface StepInput { title?: unknown; description?: unknown; estimateMinutes?: unknown }

export interface TrackInput {
  name?: unknown
  shortName?: unknown
  goal?: unknown
  projectId?: string | null
  steps?: unknown
  createdVia?: "APP" | "MCP"
  today?: string | null
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null)
const minutes = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 24 * 60) : null)

function parseSteps(v: unknown): { title: string; description: string | null; estimateMinutes: number | null }[] {
  if (!Array.isArray(v)) return []
  return v.map((raw, i) => {
    const o = (raw && typeof raw === "object" ? raw : { title: raw }) as StepInput
    const title = text(o.title, 300)
    if (!title) throw invalid(`Step ${i + 1} needs a title`)
    return { title, description: text(o.description, 5000), estimateMinutes: minutes(o.estimateMinutes) }
  })
}


async function loadTrack(workspaceId: string, id: string) {
  const track = await prisma.track.findFirst({ where: { id, workspaceId, archivedAt: null } })
  if (!track) throw notFound("Track not found")
  return track
}

/** Open and done steps (not cancelled), in order. */
async function trackSteps(trackId: string) {
  return prisma.task.findMany({
    where: { trackId, archivedAt: null },
    select: { id: true, trackOrder: true, status: true },
    orderBy: [{ trackOrder: "asc" }, { createdAt: "asc" }],
  })
}

/** DONE when no open step is left; back to ACTIVE when one reopens. */
export async function syncTrackStatus(trackId: string | null | undefined) {
  if (!trackId) return
  const track = await prisma.track.findUnique({ where: { id: trackId }, select: { status: true } })
  if (!track) return
  const open = await prisma.task.count({ where: { trackId, archivedAt: null, status: "NOT_DONE" } })
  if (!open && track.status === "ACTIVE") await prisma.track.update({ where: { id: trackId }, data: { status: "DONE" } })
  if (open && track.status === "DONE") await prisma.track.update({ where: { id: trackId }, data: { status: "ACTIVE" } })
}

// ─── Create ────────────────────────────────────────────────

export async function createTrack(workspaceId: string, input: TrackInput) {
  const name = text(input.name, 200)
  if (!name) throw invalid("A track needs a name")
  const steps = parseSteps(input.steps)
  if (!steps.length) throw invalid("A track needs at least one step")
  if (steps.length > MAX_TRACK_STEPS) throw invalid(`A track has at most ${MAX_TRACK_STEPS} steps`)
  const start = toDateOnly(input.today || (await workspaceToday(workspaceId)))!
  const [projectId] = input.projectId ? await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", [input.projectId])) : [null]
  const createdVia = input.createdVia ?? "APP"

  const track = await prisma.$transaction(async (tx) => {
    const t = await tx.track.create({
      data: {
        workspaceId, name, shortName: text(input.shortName, 40), goal: text(input.goal, 2000), projectId,
        startDate: start, weekdays: [], createdVia,
      },
    })
    const tasks = await tx.task.createManyAndReturn({
      data: steps.map((s, i) => ({
        workspaceId, title: s.title, estimateMinutes: s.estimateMinutes,
        trackId: t.id, trackOrder: i + 1, createdVia,
      })),
      select: { id: true, trackOrder: true },
    })
    // TSK-20: a step's description becomes its task's first comment.
    const comments = tasks.flatMap((k) => {
      const d = steps[(k.trackOrder ?? 0) - 1]?.description
      return d ? [{ taskId: k.id, text: d, author: commentAuthor(createdVia) }] : []
    })
    if (comments.length) await tx.taskComment.createMany({ data: comments })
    if (projectId) await tx.taskProject.createMany({ data: tasks.map((k) => ({ taskId: k.id, projectId })) })
    return t
  })
  await logJournalEntry(workspaceId, "CREATED", "TASK", (await trackSteps(track.id))[0].id, {
    title: steps[0].title, action: "track_created", track: name, steps: steps.length,
  })
  return getTrack(workspaceId, track.id)
}

// ─── Read ──────────────────────────────────────────────────

export interface TrackStep {
  order: number
  taskId: string
  title: string
  status: "DONE" | "NOT_DONE"
  estimateMinutes: number | null
}

const goalSelect = { id: true, name: true, focusMinutes: true, focusUnit: true, parentId: true } as const

/**
 * The pace a track gets: its project's goal (or the parent's, which covers its
 * sub-projects), shared evenly by the active tracks under that goal.
 */
async function trackPace(workspaceId: string, projectId: string | null) {
  if (!projectId) return null
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: goalSelect })
  if (!project) return null
  const owner = project.focusMinutes
    ? project
    : project.parentId ? await prisma.project.findFirst({ where: { id: project.parentId, workspaceId, focusMinutes: { not: null } }, select: goalSelect }) : null
  const perWeek = owner ? askedPerWeek(owner.focusMinutes, owner.focusUnit) : null
  if (!owner || !perWeek) return null
  const sharing = await prisma.track.count({
    where: { workspaceId, archivedAt: null, status: "ACTIVE", OR: [{ projectId: owner.id }, { project: { parentId: owner.id } }] },
  })
  return { goalProject: { id: owner.id, name: owner.name }, perWeek: Math.round(perWeek / Math.max(1, sharing)), sharedBy: Math.max(1, sharing) }
}

export async function getTrack(workspaceId: string, id: string, opts: { stepsLimit?: number; stepsOffset?: number; today?: string | null } = {}) {
  const track = await prisma.track.findFirst({
    where: { id, workspaceId, archivedAt: null },
    include: { project: { select: { id: true, name: true, parent: { select: { name: true } } } } },
  })
  if (!track) throw notFound("Track not found")
  const rows = await prisma.task.findMany({
    where: { trackId: id },
    select: { id: true, title: true, status: true, trackOrder: true, estimateMinutes: true, archivedAt: true },
    orderBy: [{ trackOrder: "asc" }, { createdAt: "asc" }],
  })
  const live = rows.filter((r) => !r.archivedAt)
  const steps: TrackStep[] = live.map((r) => ({
    order: r.trackOrder ?? 0,
    taskId: r.id,
    title: r.title,
    status: r.status as "DONE" | "NOT_DONE",
    estimateMinutes: r.estimateMinutes,
  }))
  const done = steps.filter((s) => s.status === "DONE").length
  const open = steps.filter((s) => s.status === "NOT_DONE")
  const next = open[0] ?? null
  const minutesLeft = open.reduce((n, s) => n + (s.estimateMinutes ?? DEFAULT_STEP_MINUTES), 0)
  const today = opts.today || (await workspaceToday(workspaceId))
  const pace = track.status === "ACTIVE" ? await trackPace(workspaceId, track.projectId) : null
  const offset = Math.max(0, opts.stepsOffset ?? 0)
  return {
    track: {
      id: track.id,
      name: track.name,
      shortName: track.shortName,
      goal: track.goal,
      status: track.status as TrackStatus,
      project: track.project ? { id: track.project.id, name: track.project.parent ? `${track.project.parent.name} › ${track.project.name}` : track.project.name } : null,
      pausedAt: track.pausedAt?.toISOString() ?? null,
      createdVia: track.createdVia,
    },
    progress: {
      done,
      cancelled: rows.length - live.length,
      total: steps.length,
      percent: steps.length ? Math.round((done / steps.length) * 100) : 0,
    },
    nextStep: next ? { order: next.order, taskId: next.taskId, title: next.title, estimateMinutes: next.estimateMinutes } : null,
    /** Minutes still to do (steps without an estimate count 30). */
    minutesLeft,
    /** The weekly minutes this track gets from its project's goal; null without a goal. */
    pace,
    /** When it ends at that pace, weekdays only; null without a goal. */
    forecastEnd: open.length ? forecastFinish(minutesLeft, pace?.perWeek ?? null, today) : null,
    steps: opts.stepsLimit !== undefined ? steps.slice(offset, offset + opts.stepsLimit) : steps.slice(offset),
  }
}

/**
 * TRK-02: the open steps that are not up yet — every open step of a track but
 * the first, and all of a paused track — stay out of Tasks. A filter for
 * task lists: `{ id: { notIn } }` when there is something to hide.
 */
export async function hiddenTrackSteps(workspaceId: string): Promise<string[]> {
  const rows = await prisma.task.findMany({
    where: { workspaceId, archivedAt: null, status: "NOT_DONE", trackId: { not: null }, track: { archivedAt: null } },
    select: { id: true, trackId: true, trackOrder: true, createdAt: true, track: { select: { status: true } } },
    orderBy: [{ trackOrder: "asc" }, { createdAt: "asc" }],
  })
  const seen = new Set<string>()
  const hidden: string[] = []
  for (const r of rows) {
    if (r.track?.status === "PAUSED" || seen.has(r.trackId!)) hidden.push(r.id)
    else seen.add(r.trackId!)
  }
  return hidden
}

export async function listTracks(workspaceId: string, opts: { status?: unknown } = {}) {
  const status = opts.status ? String(opts.status).toUpperCase() : null
  if (status && !STATUSES.includes(status as TrackStatus)) throw invalid(`Invalid status: ${status}`)
  const tracks = await prisma.track.findMany({
    where: { workspaceId, archivedAt: null, ...(status ? { status: status as TrackStatus } : { status: { in: ["ACTIVE", "PAUSED"] } }) },
    select: { id: true },
    orderBy: { createdAt: "desc" },
  })
  return Promise.all(tracks.map((t) => getTrack(workspaceId, t.id, { stepsLimit: 0 })))
}

/** By id, or the track whose name or short name contains the text. */
export async function findTrack(workspaceId: string, ref: { id?: string | null; name?: string | null }) {
  if (ref.id) return loadTrack(workspaceId, ref.id)
  const q = ref.name?.trim()
  if (!q) throw invalid("track_id or name is required")
  const found = await prisma.track.findMany({
    where: { workspaceId, archivedAt: null, OR: [{ name: { contains: q, mode: "insensitive" } }, { shortName: { contains: q, mode: "insensitive" } }] },
    orderBy: { createdAt: "desc" },
    take: 2,
  })
  if (!found.length) throw notFound("Track not found")
  return found[0]
}

// ─── Update ────────────────────────────────────────────────

export interface TrackUpdate {
  name?: unknown
  shortName?: unknown
  goal?: unknown
  status?: unknown
  /** New steps: after `afterOrder` (default: at the end). */
  addSteps?: { title?: unknown; description?: unknown; estimateMinutes?: unknown; afterOrder?: unknown }[]
  /** The open steps' task ids in their new order (the done ones stay). */
  reorder?: unknown
  today?: string | null
}

export async function updateTrack(workspaceId: string, id: string, body: TrackUpdate) {
  const track = await loadTrack(workspaceId, id)
  const today = body.today || (await workspaceToday(workspaceId))
  const changes: string[] = []
  const data: Prisma.TrackUpdateInput = {}
  if (body.name !== undefined) { const n = text(body.name, 200); if (!n) throw invalid("A track needs a name"); data.name = n }
  if (body.shortName !== undefined) data.shortName = text(body.shortName, 40)
  if (body.goal !== undefined) data.goal = text(body.goal, 2000)
  if (Object.keys(data).length) await prisma.track.update({ where: { id }, data })

  if (body.reorder !== undefined) {
    const ids = Array.isArray(body.reorder) ? body.reorder.filter((x): x is string => typeof x === "string") : []
    const open = (await trackSteps(id)).filter((s) => s.status !== "DONE")
    if (ids.length !== open.length || !open.every((s) => ids.includes(s.id))) {
      throw invalid("reorder must list every open step of the track exactly once")
    }
    const slots = open.map((s) => s.trackOrder ?? 0) // already in order
    await prisma.$transaction(ids.map((taskId, i) => prisma.task.update({ where: { id: taskId }, data: { trackOrder: slots[i] } })))
    changes.push("New order")
  }

  if (body.addSteps?.length) {
    const added = parseSteps(body.addSteps)
    const [projectLink] = track.projectId ? [{ projects: { create: [{ projectId: track.projectId }] } }] : [{}]
    for (let i = 0; i < added.length; i++) {
      const s = added[i]
      const steps = await trackSteps(id)
      if (steps.length >= MAX_TRACK_STEPS) throw invalid(`A track has at most ${MAX_TRACK_STEPS} steps`)
      const after = typeof body.addSteps[i].afterOrder === "number" ? (body.addSteps[i].afterOrder as number) : Infinity
      const following = steps.filter((x) => (x.trackOrder ?? 0) > after)
      const order = following.length ? following[0].trackOrder ?? 0 : (steps.at(-1)?.trackOrder ?? 0) + 1
      await prisma.$transaction([
        ...following.map((x) => prisma.task.update({ where: { id: x.id }, data: { trackOrder: (x.trackOrder ?? 0) + 1 } })),
        prisma.task.create({
          data: {
            workspaceId, title: s.title, estimateMinutes: s.estimateMinutes,
            trackId: id, trackOrder: order, createdVia: track.createdVia, ...projectLink,
            ...(s.description && { comments: { create: { text: s.description, author: commentAuthor(track.createdVia) } } }),
          },
        }),
      ])
    }
    changes.push(`${added.length} step${added.length === 1 ? "" : "s"} added`)
    await syncTrackStatus(id)
  }

  if (body.status !== undefined) {
    const status = String(body.status).toUpperCase()
    if (!STATUSES.includes(status as TrackStatus)) throw invalid(`Invalid status: ${String(body.status)}`)
    if (status === "PAUSED" && track.status !== "PAUSED") {
      await prisma.track.update({ where: { id }, data: { status: "PAUSED", pausedAt: new Date() } })
      changes.push(`Paused on ${today}`)
    } else if (status === "ACTIVE" && track.status !== "ACTIVE") {
      await prisma.track.update({ where: { id }, data: { status: "ACTIVE", pausedAt: null } })
      await syncTrackStatus(id)
      changes.push(`Resumed on ${today}`)
    } else if (status === "DONE") {
      await prisma.track.update({ where: { id }, data: { status: "DONE", pausedAt: null } })
      changes.push("Marked as done")
    }
  }
  return { ...(await getTrack(workspaceId, id)), changes }
}

export async function archiveTrack(workspaceId: string, id: string) {
  await loadTrack(workspaceId, id)
  // The steps stay as ordinary tasks; only the track goes.
  return prisma.track.update({ where: { id }, data: { archivedAt: new Date() } })
}
