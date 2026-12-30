"use client"

import { McpBadge } from "@/components/ui/mcp-badge"
import { useState, useEffect } from "react"
import { ProjectMultiSelect } from "@/components/projects/project-multi-select"
import { useRouter } from "next/navigation"
import { Plus, Repeat, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { Label } from "@/components/ui/label"
import { useRoutinesList } from "@/hooks/use-routines"
import { useProjects, type ProjectOption } from "@/hooks/use-tasks"
import { cn } from "@/lib/utils"
import { localDayString } from "@/lib/follow-ups"
import { groupRoutinesByProject } from "@/lib/routine-groups"
import { ProjectLabels } from "@/components/tasks/task-card"
import { useProjectLabelMode } from "@/hooks/use-project-label-mode"
import type { RoutineWithRelations } from "@/types/routine"

type ArchiveFilter = "active" | "all" | "archived"

// Day indices: 0=Sun … 6=Sat. Display Mon-first.
export const DAY_ORDER  = [1, 2, 3, 4, 5, 6, 0]
export const DAY_SHORT  = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
export const DAY_LETTER = ["S",   "M",   "T",   "W",   "T",   "F",   "S"]
export const ORDINALS   = ["first", "second", "third", "fourth", "fifth"]

export function nthWeekdayLabel(date: Date): string {
  return ORDINALS[Math.ceil(date.getDate() / 7) - 1] ?? "last"
}

export function repeatLabel(
  repeatType: string,
  repeatDays: number[],
  repeatInterval?: number,
  repeatMonthBy?: string | null,
  startDate?: string,
  repeatFrom?: string | null,
): string {
  const n = Math.max(1, repeatInterval ?? 1)

  // RTN-02 "after I finish": counted from the day the last one was done.
  if (repeatFrom === "COMPLETION") {
    const unit = ({ DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" } as Record<string, string>)[repeatType] ?? "day"
    return `${n} ${unit}${n === 1 ? "" : "s"} after the last one is done`
  }

  switch (repeatType) {
    case "DAILY":
      return n === 1 ? "Every day" : `Every ${n} days`

    case "WEEKLY": {
      const days = repeatDays.length > 0 ? repeatDays : []
      const sorted = [...days].sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b))
      const dayStr = sorted.map(d => DAY_SHORT[d]).join(", ")
      const isWeekdays = JSON.stringify([...days].sort()) === JSON.stringify([1, 2, 3, 4, 5])
      const prefix = n === 1 ? "Every week" : `Every ${n} weeks`
      if (isWeekdays) return n === 1 ? "Every weekday" : `${prefix} (weekdays)`
      if (!dayStr) return prefix
      return `${prefix} on ${dayStr}`
    }

    case "MONTHLY": {
      if (!startDate) return n === 1 ? "Monthly" : `Every ${n} months`
      const dateOnly = startDate.includes("T") ? startDate.split("T")[0] : startDate
      const d = new Date(`${dateOnly}T12:00:00`)
      const prefix = n === 1 ? "Monthly" : `Every ${n} months`
      if (repeatMonthBy === "DAY_OF_WEEK") {
        return `${prefix} on the ${nthWeekdayLabel(d)} ${DAY_SHORT[d.getDay()]}`
      }
      return `${prefix} on day ${d.getDate()}`
    }

    case "YEARLY": {
      if (!startDate) return n === 1 ? "Annually" : `Every ${n} years`
      const dateOnly = startDate.includes("T") ? startDate.split("T")[0] : startDate
      const d = new Date(`${dateOnly}T12:00:00`)
      const month = d.toLocaleDateString("en-US", { month: "long" })
      return n === 1 ? `Annually on ${month} ${d.getDate()}` : `Every ${n} years on ${month} ${d.getDate()}`
    }

    // Legacy
    case "WEEKDAY": return "Every weekday"
    case "CUSTOM": {
      const sorted = [...repeatDays].sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b))
      return sorted.length > 0 ? sorted.map(d => DAY_SHORT[d]).join(", ") : "Custom"
    }
  }
  return repeatType
}

// ─── Shared form state ───────────────────────────────────────────────────────

export type RoutineFormData = {
  title: string
  description: string
  important: boolean
  repeatType: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"
  repeatInterval: number
  repeatDays: number[]
  repeatMonthBy: "DAY_OF_MONTH" | "DAY_OF_WEEK"
  /** RTN-02 */
  repeatFrom: "SCHEDULE" | "COMPLETION"
  startDate: string
  endDate: string
  projectIds: string[]
}

export function defaultRoutineForm(todayStr: string, projectIds: string[] = []): RoutineFormData {
  return {
    title: "",
    description: "",
    important: false,
    repeatType: "DAILY",
    repeatInterval: 1,
    repeatDays: [],
    repeatMonthBy: "DAY_OF_MONTH",
    repeatFrom: "SCHEDULE",
    startDate: todayStr,
    endDate: "",
    projectIds,
  }
}

// ─── Shared "Important" field (TDY-02; replaced the priority) ───────────────

export function RoutineImportantField({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} className="mt-1 accent-primary" />
      <span className="text-sm">Important<span className="block text-xs text-muted-foreground">Its tasks come with a star and stay in sight in today&apos;s focus.</span></span>
    </label>
  )
}

// ─── Shared recurrence fields component ─────────────────────────────────────

export function RoutineRecurrenceFields({
  form,
  setForm,
}: {
  form: RoutineFormData
  setForm: React.Dispatch<React.SetStateAction<RoutineFormData>>
}) {
  const FREQS = [
    { value: "DAILY",   label: "Day" },
    { value: "WEEKLY",  label: "Week" },
    { value: "MONTHLY", label: "Month" },
    { value: "YEARLY",  label: "Year" },
  ] as const

  const unitLabel = (freq: string, n: number) => {
    const map: Record<string, [string, string]> = {
      DAILY:   ["day", "days"],
      WEEKLY:  ["week", "weeks"],
      MONTHLY: ["month", "months"],
      YEARLY:  ["year", "years"],
    }
    return map[freq]?.[n === 1 ? 0 : 1] ?? freq.toLowerCase()
  }

  const startDate = form.startDate ? new Date(`${form.startDate}T12:00:00`) : null
  const monthDayOfMonth = startDate ? startDate.getDate() : "—"
  const monthNthWeekday = startDate
    ? `${nthWeekdayLabel(startDate)} ${DAY_SHORT[startDate.getDay()]}`
    : "—"

  return (
    <div className="space-y-4">
      {/* Frequency selector */}
      <div className="space-y-2">
        <Label>Repeat</Label>
        <div className="flex rounded-md border overflow-hidden text-xs">
          {FREQS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setForm((p) => ({ ...p, repeatType: f.value }))}
              className={cn(
                "flex-1 py-1.5 transition-colors",
                form.repeatType === f.value
                  ? "bg-muted text-foreground font-medium"
                  : "text-muted-foreground hover:bg-muted/50"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Interval */}
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground shrink-0">Every</span>
        <Input
          type="number"
          min={1}
          max={99}
          value={form.repeatInterval}
          onChange={(e) =>
            setForm((p) => ({ ...p, repeatInterval: Math.max(1, parseInt(e.target.value) || 1) }))
          }
          className="h-8 w-16 text-center"
        />
        <span className="text-sm text-muted-foreground shrink-0">
          {unitLabel(form.repeatType, form.repeatInterval)}
        </span>
      </div>

      {/* WEEKLY: day picker */}
      {form.repeatType === "WEEKLY" && (
        <div className="space-y-1.5">
          <Label>On these days</Label>
          <div className="flex gap-1.5">
            {DAY_ORDER.map((day) => (
              <button
                key={day}
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    repeatDays: p.repeatDays.includes(day)
                      ? p.repeatDays.filter((d) => d !== day)
                      : [...p.repeatDays, day],
                  }))
                }
                className={cn(
                  "h-8 w-8 rounded-full text-xs font-medium transition-colors",
                  form.repeatDays.includes(day)
                    ? "bg-primary text-primary-foreground"
                    : "border border-input bg-background hover:bg-muted text-muted-foreground"
                )}
              >
                {DAY_LETTER[day]}
              </button>
            ))}
          </div>
          {form.repeatDays.length === 0 && (
            <p className="text-xs text-amber-600">Select at least one day.</p>
          )}
        </div>
      )}

      {/* MONTHLY: day-of-month vs nth-weekday */}
      {form.repeatType === "MONTHLY" && (
        <div className="space-y-2">
          <Label>On</Label>
          <div className="space-y-1.5">
            {([
              { value: "DAY_OF_MONTH", label: `Day ${monthDayOfMonth} of the month` },
              { value: "DAY_OF_WEEK",  label: `The ${monthNthWeekday} of the month` },
            ] as const).map((opt) => (
              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="repeatMonthBy"
                  value={opt.value}
                  checked={form.repeatMonthBy === opt.value}
                  onChange={() => setForm((p) => ({ ...p, repeatMonthBy: opt.value }))}
                  className="accent-primary"
                />
                <span className="text-sm">{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* RTN-02: fixed dates, or counted from when the last one was done */}
      <div className="space-y-1.5" data-testid="routine-repeat-from">
        <Label>Counts from</Label>
        <div className="space-y-1.5">
          {([
            { value: "SCHEDULE", label: "On fixed dates", hint: "The dates above, whatever happens." },
            { value: "COMPLETION", label: "After I finish", hint: `The next one ${form.repeatInterval} ${unitLabel(form.repeatType, form.repeatInterval)} after the day I tick it off.` },
          ] as const).map((opt) => (
            <label key={opt.value} className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                name="repeatFrom"
                value={opt.value}
                checked={form.repeatFrom === opt.value}
                onChange={() => setForm((p) => ({ ...p, repeatFrom: opt.value }))}
                className="accent-primary mt-1"
              />
              <span className="text-sm">{opt.label}<span className="block text-xs text-muted-foreground">{opt.hint}</span></span>
            </label>
          ))}
        </div>
      </div>
    </div>
  )
}

// ─── List ────────────────────────────────────────────────────────────────────

const statusColors: Record<string, string> = {
  ACTIVE: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  PAUSED: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400",
}

// The user's local day, read when the form opens (not the UTC day, not frozen at load).
const todayStr = () => localDayString()

export function RoutinesList() {
  const router = useRouter()
  const [filter, setFilter] = useState<ArchiveFilter>("active")
  const { routines, loading, createRoutine, unarchiveRoutine } = useRoutinesList(filter)
  const projects = useProjects()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState<RoutineFormData>(() => defaultRoutineForm(todayStr()))
  const [allProjects, setAllProjects] = useState<ProjectOption[]>([])
  useEffect(() => { setAllProjects(projects) }, [projects])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) return
    if (form.repeatType === "WEEKLY" && form.repeatDays.length === 0) return

    const r = await createRoutine({
      title: form.title.trim(),
      description: form.description.trim() || undefined,
      important: form.important,
      startDate: form.startDate,
      endDate: form.endDate || undefined,
      repeatType: form.repeatType,
      repeatInterval: form.repeatInterval,
      repeatDays: form.repeatType === "WEEKLY" ? form.repeatDays : [],
      repeatMonthBy: form.repeatType === "MONTHLY" ? form.repeatMonthBy : undefined,
      repeatFrom: form.repeatFrom,
      projectIds: form.projectIds,
    })

    setDialogOpen(false)
    setForm(defaultRoutineForm(todayStr()))
    if (r) router.push(`/routines/${r.id}`)
  }

  if (loading) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Loading routines...</div>
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3 md:px-6">
        <h1 className="page-title text-[1.75rem] font-medium tracking-tight leading-none">Routines</h1>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border overflow-hidden text-xs">
            {(["active", "all", "archived"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setFilter(opt)}
                className={cn(
                  "px-2.5 py-1 transition-colors",
                  filter === opt ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/50"
                )}
              >
                {opt === "active" ? "Active" : opt === "all" ? "All" : "Deactivated"}
              </button>
            ))}
          </div>
          {filter !== "archived" && (
            <Button size="sm" onClick={() => setDialogOpen(true)} className="shadow-[0_1px_2px_rgba(99,102,241,0.30),_0_4px_12px_rgba(99,102,241,0.20)] hover:shadow-[0_2px_4px_rgba(99,102,241,0.35),_0_6px_16px_rgba(99,102,241,0.25)] hover:-translate-y-px transition-all duration-150">
              <Plus className="mr-1 h-4 w-4" />
              New Routine
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        {routines.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 py-12 text-muted-foreground">
            <Repeat className="h-12 w-12" />
            <p>{filter === "archived" ? "No deactivated routines." : "No routines yet. Create your first routine."}</p>
          </div>
        ) : (
          // ROT-01: one band per project, like the Kanban; "No project" last.
          <div className="space-y-4">
            {groupRoutinesByProject(routines).map((g) => (
              <section
                key={g.id ?? "none"}
                data-testid="routine-group"
                aria-label={g.name}
                className="rounded-[14px] p-2"
                style={{ background: g.id ? "var(--band-bg)" : "transparent", border: g.id ? undefined : "1px dashed var(--shell-line-strong)" }}
              >
                <div className="flex items-baseline justify-between px-2 pb-1.5 pt-0.5 text-[10px] font-bold uppercase tracking-[0.07em]" style={{ color: g.id ? "var(--band-ink)" : "var(--ink-faint)" }}>
                  <span className="truncate">{g.name}</span>
                  <span className="font-semibold tabular-nums tracking-normal">{g.routines.length}</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {g.routines.map((r) => (
                    <RoutineCard key={r.id} routine={r} groupId={g.id} onOpen={() => router.push(`/routines/${r.id}`)} onReactivate={() => unarchiveRoutine(r.id)} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <Dialog
        open={dialogOpen}
        onOpenChange={(v) => { if (!v) { setDialogOpen(false); setForm(defaultRoutineForm(todayStr())) } }}
      >
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Routine</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="routine-title">Title</Label>
              <Input
                id="routine-title"
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="e.g. Daily standup"
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="routine-desc">Description</Label>
              <textarea
                id="routine-desc"
                rows={3}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Optional..."
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-none"
              />
            </div>

            <RoutineImportantField value={form.important} onChange={(important) => setForm((f) => ({ ...f, important }))} />

            <ProjectMultiSelect
              projects={allProjects}
              value={form.projectIds}
              onChange={(projectIds) => setForm((f) => ({ ...f, projectIds }))}
              onProjectCreated={(p) => setAllProjects((prev) => [{ ...p, parentId: null, hasChildren: false, isFavorite: false, personIds: [] }, ...prev])}
            />

            <RoutineRecurrenceFields form={form} setForm={setForm} />

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Date</Label>
                <DateInput
                  value={form.startDate}
                  onChange={(v) => setForm((f) => ({ ...f, startDate: v }))}
                />
              </div>
              <div className="space-y-2">
                <Label>
                  End Date{" "}
                  <span className="text-muted-foreground text-xs font-normal">(optional)</span>
                </Label>
                <DateInput
                  value={form.endDate}
                  min={form.startDate}
                  onChange={(v) => setForm((f) => ({ ...f, endDate: v }))}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  !form.title.trim() ||
                  (form.repeatType === "WEEKLY" && form.repeatDays.length === 0)
                }
              >
                Create
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** A routine in its project band (ROT-01): title, project chip like the Kanban's, recurrence. */
function RoutineCard({ routine: r, groupId, onOpen, onReactivate }: { routine: RoutineWithRelations; groupId: string | null; onOpen: () => void; onReactivate: () => void }) {
  const labelMode = useProjectLabelMode()
  return (
    <Card data-testid="routine-card" className="cursor-pointer gap-0 py-0 transition-colors hover:bg-accent/50" onClick={onOpen}>
      <CardHeader className="px-3 pb-1 pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="min-w-0 truncate text-sm font-medium">{r.important && <Star aria-label="Important" className="mr-1 inline h-3.5 w-3.5 -translate-y-px text-[var(--star)]" style={{ fill: "currentColor" }} />}{r.title} <McpBadge record={r} className="ml-1" /></CardTitle>
          {r.status !== "ARCHIVED" && (
            <Badge variant="secondary" className={`shrink-0 text-[10px] ${statusColors[r.status] || ""}`}>
              {r.status}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="px-3 pb-2.5 pt-0">
        {r.projects.length > 0 && (
          <div className="mb-1 flex min-w-0 flex-wrap gap-1" data-testid="routine-project">
            <ProjectLabels projects={r.projects as unknown as Parameters<typeof ProjectLabels>[0]["projects"]} mode={labelMode} hideParentId={groupId ?? undefined} />
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 gap-3 text-xs text-muted-foreground">
            <span className="truncate">{repeatLabel(r.repeatType, r.repeatDays, r.repeatInterval, r.repeatMonthBy, r.startDate, r.repeatFrom)}</span>
            <span className="shrink-0">{r._count?.tasks ?? 0} tasks</span>
          </div>
          {r.archivedAt && (
            <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={(e) => { e.stopPropagation(); onReactivate() }}>
              Reactivate
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
