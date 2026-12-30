"use client"

import { useState, useEffect } from "react"
import { ProjectMultiSelect } from "@/components/projects/project-multi-select"
import { useRouter } from "next/navigation"
import { ArrowLeft, RefreshCw, Pause, Play, Pencil, Save, X, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog"
import { useRoutine } from "@/hooks/use-routines"
import { useProjects, type ProjectOption } from "@/hooks/use-tasks"
import { cn, normalizeSearch } from "@/lib/utils"
import { formatShortDate } from "@/lib/dates"
import {
  repeatLabel,
  RoutineRecurrenceFields,
  RoutineImportantField,
  defaultRoutineForm,
  type RoutineFormData,
} from "./routines-list"

export function RoutineDetail({ routineId }: { routineId: string }) {
  const router = useRouter()
  const { routine, loading, updateRoutine, archiveRoutine, generateTasks } = useRoutine(routineId)
  const projects = useProjects()

  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [archiveDialog, setArchiveDialog] = useState(false)
  const [form, setForm] = useState<RoutineFormData>(() => defaultRoutineForm(""))
  const [allProjects, setAllProjects] = useState<ProjectOption[]>([])
  useEffect(() => { setAllProjects(projects) }, [projects])

  const startEdit = () => {
    if (!routine) return
    const startStr = routine.startDate.split("T")[0]
    setForm({
      title: routine.title,
      description: routine.description ?? "",
      important: !!routine.important,
      repeatType: (["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(routine.repeatType)
        ? routine.repeatType
        : "DAILY") as RoutineFormData["repeatType"],
      repeatInterval: routine.repeatInterval ?? 1,
      repeatDays: routine.repeatDays ?? [],
      repeatMonthBy: (routine.repeatMonthBy ?? "DAY_OF_MONTH") as "DAY_OF_MONTH" | "DAY_OF_WEEK",
      repeatFrom: routine.repeatFrom === "COMPLETION" ? "COMPLETION" : "SCHEDULE",
      startDate: startStr,
      endDate: routine.endDate ? routine.endDate.split("T")[0] : "",
      projectIds: routine.projects?.map((rp) => rp.projectId) ?? [],
    })
    setEditing(true)
  }

  const handleSave = async () => {
    if (!form.title.trim()) return
    if (form.repeatType === "WEEKLY" && form.repeatDays.length === 0) return
    setSaving(true)
    await updateRoutine({
      title: form.title.trim(),
      description: form.description.trim() || null,
      important: form.important,
      startDate: form.startDate,
      endDate: form.endDate || null,
      repeatType: form.repeatType,
      repeatInterval: form.repeatInterval,
      repeatDays: form.repeatType === "WEEKLY" ? form.repeatDays : [],
      repeatMonthBy: form.repeatType === "MONTHLY" ? form.repeatMonthBy : null,
      repeatFrom: form.repeatFrom,
      projectIds: form.projectIds,
    })
    setSaving(false)
    setEditing(false)
  }

  const handleToggleStatus = () =>
    updateRoutine({ status: routine!.status === "ACTIVE" ? "PAUSED" : "ACTIVE" })

  const handleArchive = async () => {
    setArchiveDialog(false)
    await archiveRoutine()
    router.push("/routines")
  }

  if (loading) return <div className="flex items-center justify-center p-12 text-muted-foreground">Loading...</div>
  if (!routine) return <div className="flex items-center justify-center p-12 text-muted-foreground">Routine not found</div>

  const pendingTasks = routine.tasks.filter((t) => t.status === "NOT_DONE")
  const doneTasks    = routine.tasks.filter((t) => t.status === "DONE")

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 border-b px-4 py-3 md:px-6">
        <Button variant="ghost" size="sm" onClick={() => router.push("/routines")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <h1 className="flex-1 text-lg font-semibold truncate">{routine.title}</h1>
        <div className="flex items-center gap-2 shrink-0">
          {editing ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setEditing(false)} disabled={saving}>
                <X className="mr-1 h-3.5 w-3.5" />Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleSave}
                disabled={saving || !form.title.trim() || (form.repeatType === "WEEKLY" && form.repeatDays.length === 0)}
              >
                <Save className="mr-1 h-3.5 w-3.5" />Save
              </Button>
            </>
          ) : routine.archivedAt ? (
            <Button variant="outline" size="sm" onClick={() => updateRoutine({ status: "ACTIVE" })}>
              Reactivate
            </Button>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={startEdit}>
                <Pencil className="mr-1 h-3.5 w-3.5" />Edit
              </Button>
              <Button variant="outline" size="sm" onClick={generateTasks}>
                <RefreshCw className="mr-1 h-3.5 w-3.5" />Generate Tasks
              </Button>
              <Button variant="outline" size="sm" onClick={handleToggleStatus}>
                {routine.status === "ACTIVE"
                  ? <><Pause className="mr-1 h-3.5 w-3.5" />Pause</>
                  : <><Play  className="mr-1 h-3.5 w-3.5" />Resume</>}
              </Button>
              <Button variant="destructive" size="sm" onClick={() => setArchiveDialog(true)}>Archive</Button>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="mx-auto max-w-2xl p-4 md:p-6 space-y-6">

          {editing ? (
            /* ── EDIT MODE ── */
            <div className="space-y-4 rounded-lg border p-4">
              <div className="space-y-2">
                <Label htmlFor="edit-title">Title</Label>
                <Input
                  id="edit-title"
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  autoFocus
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-desc">Description</Label>
                <textarea
                  id="edit-desc"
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
            </div>
          ) : (
            /* ── VIEW MODE ── */
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <Badge variant={routine.status === "ACTIVE" ? "default" : "secondary"}>
                {routine.status}
              </Badge>
              {!routine.archivedAt && (
                <button type="button" aria-pressed={!!routine.important} onClick={() => updateRoutine({ important: !routine.important })}
                  className={`inline-flex min-h-8 items-center gap-1.5 hover:text-foreground ${routine.important ? "text-foreground" : ""}`}>
                  <Star className="h-4 w-4 text-[var(--star)]" style={{ fill: routine.important ? "currentColor" : "none" }} />
                  {routine.important ? "Important" : "Mark as important"}
                </button>
              )}
              <span>
                {repeatLabel(
                  routine.repeatType,
                  routine.repeatDays,
                  routine.repeatInterval,
                  routine.repeatMonthBy,
                  routine.startDate.split("T")[0],
                  routine.repeatFrom
                )}
              </span>
              <span>Started {formatShortDate(new Date(routine.startDate))}</span>
              {routine.endDate && <span>Ends {formatShortDate(new Date(routine.endDate))}</span>}
              {routine.projects?.map((rp) => <span key={rp.projectId}>{rp.project.name}</span>)}
              {routine.description && <p className="w-full">{routine.description}</p>}
            </div>
          )}

          {/* Pending tasks */}
          <section>
            <h3 className="mb-3 text-sm font-semibold">Pending ({pendingTasks.length})</h3>
            {pendingTasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No pending tasks. Click &quot;Generate Tasks&quot; to create tasks for the next 14 days.
              </p>
            ) : (
              <div className="space-y-1.5">
                {pendingTasks.map((t) => (
                  <div key={t.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                    <div className="h-3.5 w-3.5 shrink-0 rounded-sm border border-muted-foreground/40" />
                    <span className="flex-1">{t.title}</span>
                    {t.dueDate && (
                      <span className="text-xs text-muted-foreground">
                        {formatShortDate(new Date(t.dueDate))}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {doneTasks.length > 0 && (
            <section>
              <h3 className="mb-3 text-sm font-semibold text-muted-foreground">
                Completed ({doneTasks.length})
              </h3>
              <div className="space-y-1.5">
                {doneTasks.map((t) => (
                  <div key={t.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                    <div className="h-3.5 w-3.5 shrink-0 rounded-sm border border-primary bg-primary" />
                    <span className={cn("flex-1 line-through text-muted-foreground")}>{t.title}</span>
                    {t.dueDate && (
                      <span className="text-xs text-muted-foreground">
                        {formatShortDate(new Date(t.dueDate))}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Archive confirmation dialog */}
      <Dialog open={archiveDialog} onOpenChange={setArchiveDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Archive routine</DialogTitle>
            <DialogDescription>
              This will deactivate the routine and remove the{" "}
              {pendingTasks.length > 0
                ? `${pendingTasks.length} pending task${pendingTasks.length !== 1 ? "s" : ""} scheduled for the future`
                : "future tasks scheduled by this routine"}.
              Tasks already completed are kept.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2 justify-end">
            <Button variant="ghost" onClick={() => setArchiveDialog(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleArchive}>
              Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
