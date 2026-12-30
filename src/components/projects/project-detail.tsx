"use client"

import { McpBadge } from "@/components/ui/mcp-badge"
import { useState, useEffect, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, FileText, FolderOpen, Check, RotateCcw, X, Plus, Star, Repeat, Loader2, MoreHorizontal, Archive, FolderInput, FolderMinus, Copy, Pencil, GitMerge, Scissors } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ProjectPeopleSection } from "./project-people-section"
import { ProjectResourcesSection } from "./project-resources-section"
import { openNewProjectDialog } from "./new-project-dialog"
import { ProjectOperationDialog } from "./project-operation-dialog"
import { ArchiveProjectDialog } from "./archive-project-dialog"
import type { ProjectOperationKind } from "@/lib/project-ops"
import { useProject, useProjects } from "@/hooks/use-projects"
import { usePeople } from "@/hooks/use-people"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RoutineRecurrenceFields, defaultRoutineForm, type RoutineFormData, repeatLabel } from "@/components/routines/routines-list"
import { TaskDialog } from "@/components/tasks/task-dialog"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import { localDayString } from "@/lib/follow-ups"
import { TaskGrid } from "@/components/tasks/task-grid"
import type { TaskWithRelations } from "@/types/task"
import { cn } from "@/lib/utils"
import { FocusSession, ProjectFocusLine } from "@/components/focus/project-focus"

const UNDO_DELAY = 5000
type UndoEntry = { timeoutId: ReturnType<typeof setTimeout>; title: string }

export function ProjectDetail({ projectId }: { projectId: string }) {
  const router = useRouter()
  // FOC-01: ?block=<id> — the page is the workspace of a focus block.
  const focusBlockId = useSearchParams().get("block")
  const [taskFilters, setTaskFilters] = useState({ status: "NOT_DONE", priority: "", projectId: "" })
  // Older done tasks only when the list's Done / All filter is on.
  const {
    project, loading, updateProject, refetch,
    addMember, removeMember, setMemberRole, addResource, removeResource, loadMoreNotes, loadingMoreNotes,
  } = useProject(projectId, { allDone: taskFilters.status !== "NOT_DONE" })
  const allProjectsList = useProjects()
  const allPeopleList = usePeople()
  const [pendingUndo, setPendingUndo] = useState<Map<string, UndoEntry>>(new Map())
  const [archiveOpen, setArchiveOpen] = useState(false)
  // UNI-08: rename / move / promote / merge / split go through a plan.
  const [opKind, setOpKind] = useState<ProjectOperationKind | null>(null)
  const [renameDraft, setRenameDraft] = useState<string | undefined>(undefined)
  const [titleKey, setTitleKey] = useState(0)
  const [slugCopied, setSlugCopied] = useState(false)

  // PRJ-02: Drive folders copied from the old single link show their real name.
  const namesRefreshed = useRef(false)
  useEffect(() => {
    if (!project || namesRefreshed.current) return
    if (!project.resources?.some((r) => r.type === "DRIVE_FOLDER" && !r.label && r.externalId)) return
    namesRefreshed.current = true
    fetch(`/api/projects/${projectId}/resources/refresh-names`, { method: "POST" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.updated) refetch() })
      .catch(() => {})
  }, [project, projectId, refetch])

  const [dialogOpen, setDialogOpen] = useState(false)
  const [routineDialogOpen, setRoutineDialogOpen] = useState(false)
  const todayStr = localDayString()
  const [routineForm, setRoutineForm] = useState<RoutineFormData>(() => defaultRoutineForm(todayStr, [projectId]))
  const [routineCreating, setRoutineCreating] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskWithRelations | null>(null)

  // Task dialog: create (closes only on success), cancel and "worked on it" (with its note).
  const dialogActions = useTaskDialogActions({
    close: () => { setDialogOpen(false); setEditingTask(null) },
    refresh: refetch,
  })

  if (loading) return <ProjectDetailSkeleton />
  if (!project) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Project not found</div>
  }

  // UNI-08: a new name is an operation with a plan (the Drive folder and the
  // Claude Code memory may follow); the field shows the old name until applied.
  const handleTitleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const newName = e.target.value.trim()
    if (newName && newName !== project.name) {
      setRenameDraft(newName)
      setOpKind("RENAME")
    } else if (!newName) {
      e.target.value = project.name
    }
  }

  const closeOperation = () => {
    setOpKind(null)
    setRenameDraft(undefined)
    setTitleKey((k) => k + 1) // the title input shows the current name again
  }

  // UNI-09: a sub-project starts with "Where do the files live?" too.
  const handleNewSubproject = async () => {
    const created = await openNewProjectDialog({ parentId: projectId })
    if (created) router.push(`/projects/${created.id}`)
  }

  // --- Task toggle with undo ---
  const handleToggleStatus = (id: string, title: string) => {
    const timeoutId = setTimeout(async () => {
      await fetch(`/api/tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "DONE" }),
      })
      setPendingUndo((prev) => { const next = new Map(prev); next.delete(id); return next })
      refetch()
    }, UNDO_DELAY)
    setPendingUndo((prev) => new Map(prev).set(id, { timeoutId, title }))
  }

  const handleUndo = (id: string) => {
    const entry = pendingUndo.get(id)
    if (!entry) return
    clearTimeout(entry.timeoutId)
    setPendingUndo((prev) => { const next = new Map(prev); next.delete(id); return next })
  }

  const dismissUndo = (id: string) => {
    const entry = pendingUndo.get(id)
    if (!entry) return
    clearTimeout(entry.timeoutId)
    fetch(`/api/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "DONE" }),
    }).then(() => refetch())
    setPendingUndo((prev) => { const next = new Map(prev); next.delete(id); return next })
  }

  // --- Task edit dialog ---
  const handleEditTask = (task: TaskWithRelations) => {
    setEditingTask(task)
    setDialogOpen(true)
  }

  // Tasks for the grid — exclude pending-undo items
  const gridTasks = project.tasks
    .filter((t) => !pendingUndo.has(t.taskId))
    .map((t) => t.task)

  const handleGridToggleStatus = (id: string, status: "DONE" | "NOT_DONE") => {
    if (status === "DONE") {
      const task = project.tasks.find((t) => t.taskId === id)?.task
      handleToggleStatus(id, task?.title ?? "Task")
    } else {
      fetch(`/api/tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "NOT_DONE" }),
      }).then(() => refetch())
    }
  }
  const handleCreateRoutine = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!routineForm.title.trim()) return
    if (routineForm.repeatType === "WEEKLY" && routineForm.repeatDays.length === 0) return
    setRoutineCreating(true)
    await fetch("/api/routines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: routineForm.title.trim(),
        description: routineForm.description.trim() || undefined,
        important: routineForm.important,
        startDate: routineForm.startDate,
        endDate: routineForm.endDate || undefined,
        repeatType: routineForm.repeatType,
        repeatInterval: routineForm.repeatInterval,
        repeatDays: routineForm.repeatType === "WEEKLY" ? routineForm.repeatDays : [],
        repeatMonthBy: routineForm.repeatType === "MONTHLY" ? routineForm.repeatMonthBy : undefined,
        projectIds: routineForm.projectIds,
      }),
    })
    setRoutineCreating(false)
    setRoutineDialogOpen(false)
    setRoutineForm(defaultRoutineForm(todayStr, [projectId]))
    refetch()
  }

  const children = project.children ?? []
  const isGroup = children.length > 0
  const readOnly = !!project.archivedAt
  // PRJ-10: a parent only groups, so its new tasks start in its "Geral" (the
  // server makes one when missing); the dialog can pick another sub-project.
  const newTaskProjectId = children.find((c) => c.name.trim().toLowerCase() === "geral")?.id ?? projectId
  const openNewTask = () => { setEditingTask(null); setDialogOpen(true) }
  // Parent name for header display (e.g. "Acme › Dev")
  const parentEntry = project.parent ?? (project.parentId ? allProjectsList.find((p) => p.id === project.parentId) ?? null : null)

  const formatNoteDate = (date: string | null, time: string | null) => {
    if (!date) return null
    try {
      const d = typeof date === "string" ? date : String(date)
      const raw = d.includes("T") ? d : d + "T00:00:00"
      const dt = new Date(raw)
      if (isNaN(dt.getTime())) return null
      const day = String(dt.getDate()).padStart(2, "0")
      const month = String(dt.getMonth() + 1).padStart(2, "0")
      const parts = [`${day}/${month}`, time || ""].filter(Boolean)
      return parts.join(" ")
    } catch {
      return null
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-3 md:gap-3 md:px-6">
        <Button variant="ghost" size="sm" aria-label="Back" onClick={() => project.parentId ? router.push(`/projects/${project.parentId}`) : router.push("/projects")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1 min-w-0">
          {/* Breadcrumb: the group's name for a sub-project */}
          {parentEntry && (
            <button
              type="button"
              onClick={() => router.push(`/projects/${project.parentId}`)}
              className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors mb-0.5"
            >
              <FolderOpen className="h-3 w-3" />
              {parentEntry.name}
            </button>
          )}
          <div className="flex items-center gap-1.5 min-w-0">
            {isGroup && <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />}
            <input
              key={`${project.name}-${titleKey}`}
              aria-label="Project name"
              defaultValue={project.name}
              onBlur={handleTitleBlur}
              readOnly={readOnly}
              className="bg-transparent text-lg font-semibold outline-none min-w-0 flex-1 truncate"
            />
            <McpBadge record={project} />
            {/* Star — right after title */}
            {!project.archivedAt && (
              <button
                type="button"
                title={project.isFavorite ? "Remove from favorites" : "Add to favorites"}
                onClick={() => updateProject({ isFavorite: !project.isFavorite })}
                className="shrink-0 rounded p-0.5 transition-colors hover:bg-accent"
              >
                <Star className={cn(
                  "h-4 w-4 transition-colors",
                  project.isFavorite ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30 hover:text-amber-400"
                )} />
              </button>
            )}
          </div>
          {/* UNI-01: the stable identity agents and folders use */}
          {project.slug && (
            <button
              type="button"
              data-testid="project-slug"
              title="Stable ID used by agents and linked folders. It never changes, even if you rename the project."
              onClick={() => { navigator.clipboard?.writeText(project.slug!).catch(() => {}); setSlugCopied(true); setTimeout(() => setSlugCopied(false), 1200) }}
              className="mt-0.5 flex max-w-full items-center gap-1 font-mono text-[11px] text-muted-foreground/80 hover:text-foreground"
            >
              <span className="truncate">{project.slug}</span>
              {slugCopied ? <Check className="h-3 w-3 shrink-0" /> : <Copy className="h-3 w-3 shrink-0 opacity-60" />}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!project.archivedAt && (
            <Button variant="outline" size="sm" data-testid="project-new-task" aria-label="New task" onClick={openNewTask}>
              <Plus className="h-3.5 w-3.5" /> <span className="hidden sm:inline">New task</span>
            </Button>
          )}
          {project.archivedAt && (
            <Button variant="outline" size="sm" onClick={() => updateProject({ status: "ACTIVE" })}>Unarchive</Button>
          )}
          {!project.archivedAt && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More actions" className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground cursor-pointer">
                <MoreHorizontal className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => { setRenameDraft(undefined); setOpKind("RENAME") }} className="gap-2 cursor-pointer">
                  <Pencil className="h-4 w-4" /> Rename…
                </DropdownMenuItem>
                {!isGroup && (
                  <DropdownMenuItem onClick={() => setOpKind("MOVE")} className="gap-2 cursor-pointer">
                    <FolderInput className="h-4 w-4" /> {project.parentId ? "Move to another group…" : "Move to group…"}
                  </DropdownMenuItem>
                )}
                {project.parentId && (
                  <DropdownMenuItem onClick={() => setOpKind("PROMOTE")} className="gap-2 cursor-pointer">
                    <FolderMinus className="h-4 w-4" /> Make top-level project…
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => setOpKind("MERGE")} className="gap-2 cursor-pointer">
                  <GitMerge className="h-4 w-4" /> Merge into…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setOpKind("SPLIT")} className="gap-2 cursor-pointer">
                  <Scissors className="h-4 w-4" /> Split into a new project…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setArchiveOpen(true)} className="gap-2 cursor-pointer text-destructive focus:text-destructive">
                  <Archive className="h-4 w-4" /> Archive project…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="mx-auto max-w-3xl p-4 md:p-6 space-y-6">
          {/* FOC-01: time for this project, and the block in progress */}
          {/* A parent (Acme, Jurídico) counts its sub-projects' blocks and queues their tasks too */}
          {!project.archivedAt && (
            <ProjectFocusLine projectId={project.id} />
          )}
          {focusBlockId && (
            <FocusSession tasks={gridTasks} onComplete={(id) => handleGridToggleStatus(id, "DONE")} onOpenTask={handleEditTask}
              onNewTask={openNewTask} />
          )}

          {/* Description */}
          {!project.archivedAt && (
            <textarea
              defaultValue={(project as typeof project & { description?: string }).description ?? ""}
              onBlur={async (e) => {
                const val = e.target.value.trim()
                const current = (project as typeof project & { description?: string }).description ?? ""
                if (val !== current) await updateProject({ description: val || null })
              }}
              placeholder="Add a project description..."
              rows={2}
              className="w-full resize-none bg-transparent text-sm text-muted-foreground placeholder:text-muted-foreground/40 outline-none focus:text-foreground transition-colors"
            />
          )}
          {project.archivedAt && (project as typeof project & { description?: string }).description && (
            <p className="text-sm text-muted-foreground">{(project as typeof project & { description?: string }).description}</p>
          )}

          {/* Sub-projects */}
          {(!project.parentId) && (
            <section>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <FolderOpen className="h-4 w-4" />
                  Sub-projects
                </h3>
                <button
                  type="button"
                  onClick={handleNewSubproject}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New sub-project
                </button>
              </div>
              {children.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {children.map((c) => (
                    <Badge
                      key={c.id}
                      variant="secondary"
                      className="cursor-pointer text-xs gap-1.5 py-1"
                      onClick={() => router.push(`/projects/${c.id}`)}
                    >
                      <FolderOpen className="h-3 w-3" />
                      {c.name}
                      <span className="text-muted-foreground ml-0.5">
                        {c._count?.tasks ?? 0}t {c._count?.notes ?? 0}n
                      </span>
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No sub-projects yet.</p>
              )}
            </section>
          )}

          {/* PRJ-01: members (editable) and the people seen in the notes */}
          <ProjectPeopleSection
            project={project}
            people={allPeopleList}
            readOnly={readOnly}
            onAdd={(personId) => addMember(personId)}
            onRemove={removeMember}
            onSetRole={setMemberRole}
            onSetDomains={(emailDomains) => updateProject({ emailDomains })}
          />

          {/* PRJ-02 / UNI-02: Drive folders and other links */}
          <ProjectResourcesSection
            resources={project.resources ?? []}
            readOnly={readOnly}
            onAdd={addResource}
            onRemove={removeResource}
          />

          {/* Routines */}
          {(() => {
            const routines = (project as typeof project & { routines?: { id: string; title: string; status: string; repeatType: string; repeatDays: number[]; repeatInterval: number; repeatMonthBy: string | null; startDate: string }[] }).routines ?? []
            return (
              <section>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Repeat className="h-4 w-4" />
                    Routines
                  </h3>
                  {!project.archivedAt && (
                    <button
                      type="button"
                      onClick={() => { setRoutineForm(defaultRoutineForm(todayStr, [projectId])); setRoutineDialogOpen(true) }}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New routine
                    </button>
                  )}
                </div>
                {routines.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No routines yet.</p>
                ) : (
                  <div className="space-y-1">
                    {routines.map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm cursor-pointer hover:bg-accent/50 transition-colors"
                        onClick={() => router.push(`/routines/${r.id}`)}
                      >
                        <Repeat className="h-3.5 w-3.5 shrink-0 text-violet-500" />
                        <span className="flex-1 truncate">{r.title}</span>
                        <span className="text-xs text-muted-foreground shrink-0">
                          {repeatLabel(r.repeatType, r.repeatDays, r.repeatInterval, r.repeatMonthBy, r.startDate)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )
          })()}

          {/* Tasks — full grid view (the focus queue replaces it during a block) */}
          {!focusBlockId && <section>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                Tasks
                {children.length > 0 && (
                  <span className="text-[10px] text-muted-foreground font-normal">(consolidated)</span>
                )}
              </h3>
              {!readOnly && (
                <button
                  type="button"
                  onClick={openNewTask}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New task
                </button>
              )}
            </div>
            <TaskGrid
              tasks={gridTasks}
              onToggleStatus={handleGridToggleStatus}
              onEdit={handleEditTask}
              filters={taskFilters}
              onFilterChange={(key, value) => setTaskFilters((prev) => ({ ...prev, [key]: value }))}
              projects={[]}
            />
          </section>}

          {/* Notes — drafts first, then the most recent, 20 at a time (PRJ-04) */}
          {project.notes.length > 0 && (
            <>
              <Separator />
              <section>
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <FileText className="h-4 w-4" />
                  Notes
                  <span className="text-xs font-normal text-muted-foreground">{project.notesTotal ?? project.notes.length}</span>
                  {children.length > 0 && (
                    <span className="text-[10px] text-muted-foreground font-normal">(consolidated)</span>
                  )}
                </h3>
                <div className="space-y-0.5">
                  {project.notes.map((nn) => {
                    const dateStr = formatNoteDate(nn.note.date, nn.note.time)
                    return (
                      <div
                        key={nn.noteId}
                        className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm cursor-pointer hover:bg-accent/50 transition-colors"
                        onClick={() => router.push(`/notes/${nn.noteId}`)}
                      >
                        {dateStr ? (
                          <span className="text-xs text-muted-foreground font-mono w-[72px] shrink-0 md:w-[90px]">{dateStr}</span>
                        ) : (
                          <span className="w-[72px] shrink-0 md:w-[90px]" />
                        )}
                        <span className="flex-1 truncate">{nn.note.title}</span>
                        {nn.note.isDraft && <Badge variant="secondary" className="text-[10px] shrink-0">Draft</Badge>}
                      </div>
                    )
                  })}
                </div>
                {(project.notesTotal ?? 0) > project.notes.length && (
                  <button
                    type="button"
                    onClick={loadMoreNotes}
                    disabled={loadingMoreNotes}
                    className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-60"
                  >
                    {loadingMoreNotes && <Loader2 className="h-3 w-3 animate-spin" />}
                    Show more ({(project.notesTotal ?? 0) - project.notes.length} more)
                  </button>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {/* UNI-08: reorganising is an operation with a plan and undo */}
      <ProjectOperationDialog
        kind={opKind}
        initialName={renameDraft}
        project={{
          id: project.id, name: project.name, parentId: project.parentId, hasChildren: isGroup,
          tasks: project.tasks.filter((t) => t.task.status !== "DONE").map((t) => ({ id: t.taskId, title: t.task.title })),
          notes: project.notes.map((n) => ({ id: n.noteId, title: n.note.title })),
        }}
        projects={allProjectsList}
        onClose={closeOperation}
        onApplied={({ projectId: landOn }) => {
          if (landOn !== projectId) router.push(`/projects/${landOn}`)
          else refetch()
        }}
      />

      {/* UNI-07: archive with a checklist */}
      <ArchiveProjectDialog
        projectId={projectId}
        open={archiveOpen}
        projects={allProjectsList}
        onClose={() => setArchiveOpen(false)}
        onArchived={() => { setArchiveOpen(false); router.push("/projects") }}
      />

      {/* New Routine dialog */}
      <Dialog open={routineDialogOpen} onOpenChange={(v) => { if (!v) { setRoutineDialogOpen(false); setRoutineForm(defaultRoutineForm(todayStr, [projectId])) } }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Routine</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateRoutine} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="proj-routine-title">Title</Label>
              <Input
                id="proj-routine-title"
                value={routineForm.title}
                onChange={(e) => setRoutineForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="e.g. Weekly review"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="proj-routine-desc">Description</Label>
              <Input
                id="proj-routine-desc"
                value={routineForm.description}
                onChange={(e) => setRoutineForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Optional..."
              />
            </div>
            <RoutineRecurrenceFields form={routineForm} setForm={setRoutineForm} />
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Date</Label>
                <DateInput
                  value={routineForm.startDate}
                  onChange={(v) => setRoutineForm((f) => ({ ...f, startDate: v }))}
                />
              </div>
              <div className="space-y-2">
                <Label>End Date <span className="text-muted-foreground text-xs font-normal">(optional)</span></Label>
                <DateInput
                  value={routineForm.endDate}
                  min={routineForm.startDate}
                  onChange={(v) => setRoutineForm((f) => ({ ...f, endDate: v }))}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRoutineDialogOpen(false)}>Cancel</Button>
              <Button
                type="submit"
                disabled={routineCreating || !routineForm.title.trim() || (routineForm.repeatType === "WEEKLY" && routineForm.repeatDays.length === 0)}
              >
                Create
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Task edit dialog */}
      <TaskDialog
        open={dialogOpen}
        onClose={() => { setDialogOpen(false); setEditingTask(null) }}
        onSave={dialogActions.onSave}
        onChanged={() => refetch()}
        onRemoved={() => refetch()}
        onCreated={() => refetch()}
        onCancel={dialogActions.onCancel}
        onToggleStatus={(id, currentStatus) => {
          const task = project.tasks.find((t) => t.taskId === id)?.task
          handleToggleStatus(id, task?.title ?? "Task")
          if (currentStatus !== "DONE") setDialogOpen(false)
        }}
        onWorkedOn={dialogActions.onWorkedOn}
        task={editingTask}
        projects={allProjectsList}
        people={allPeopleList}
        defaultProjectIds={editingTask ? undefined : [newTaskProjectId]}
      />

      {/* Undo toasts */}
      {pendingUndo.size > 0 && (
        <div className="fixed bottom-20 right-4 z-50 flex flex-col gap-2 md:bottom-6 md:right-6">
          {[...pendingUndo.entries()].map(([id, { title }]) => (
            <div
              key={id}
              className="flex w-[300px] flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-lg"
            >
              <div className="flex items-center gap-2.5 px-3 py-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10">
                  <Check className="h-3 w-3 text-primary" />
                </span>
                <span className="flex-1 truncate text-[13px] font-medium text-foreground" title={title}>
                  {title}
                </span>
                <button
                  onClick={() => handleUndo(id)}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-primary hover:bg-accent transition-colors duration-150"
                >
                  <RotateCcw className="h-3 w-3" />
                  Undo
                </button>
                <button
                  onClick={() => dismissUndo(id)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors duration-150"
                  aria-label="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="h-[2px] w-full bg-muted origin-left" style={{ animation: `shrink-x ${UNDO_DELAY}ms linear forwards` }} />
            </div>
          ))}
        </div>
      )}

    </div>
  )
}


/** PRJ-04: the page's shape while it loads, instead of a blank "Loading…". */
function ProjectDetailSkeleton() {
  return (
    <div className="flex h-full flex-col" data-testid="project-skeleton" aria-busy="true" aria-label="Loading project">
      <div className="flex items-center gap-3 border-b px-4 py-3 md:px-6">
        <Skeleton className="h-8 w-8" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-3 w-28" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl space-y-6 p-4 md:p-6">
        <Skeleton className="h-4 w-2/3" />
        <div className="space-y-2"><Skeleton className="h-4 w-24" /><div className="flex gap-2"><Skeleton className="h-7 w-28 rounded-full" /><Skeleton className="h-7 w-24 rounded-full" /></div></div>
        <div className="space-y-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-12 w-full" /></div>
        <div className="space-y-2"><Skeleton className="h-4 w-20" />{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
      </div>
    </div>
  )
}
