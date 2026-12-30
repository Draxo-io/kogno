"use client"

import { useState, useEffect, useCallback } from "react"
import { ChevronDown, ChevronUp, Circle, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardHeader, CardTitle, CardContent, CardAction } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { TaskDialog } from "@/components/tasks/task-dialog"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import type { TaskWithRelations } from "@/types/task"

interface Task {
  id: string
  title: string
  status: "DONE" | "NOT_DONE"
  priority: "HIGH" | "MEDIUM" | "LOW" | "NONE"
}

interface RelatedTasksSectionProps {
  noteProjects: { projectId: string; project: { id: string; name: string } }[]
  notePeople: { personId: string; person: { id: string; name: string; threeLetterCode: string } }[]
  excludeTaskIds: string[]
  /** Lists the task dialog needs to edit projects and people. */
  allProjects?: { id: string; name: string }[]
  allPeople?: { id: string; name: string; threeLetterCode: string }[]
  onRefetch: () => void
}

const priorityColors: Record<string, string> = {
  HIGH: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400",
  MEDIUM: "bg-yellow-100 text-yellow-700 dark:bg-yellow-950 dark:text-yellow-400",
  LOW: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400",
}

export function RelatedTasksSection({
  noteProjects,
  notePeople,
  excludeTaskIds,
  allProjects = [],
  allPeople = [],
  onRefetch,
}: RelatedTasksSectionProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(false)

  const projectIds = noteProjects.map((p) => p.projectId)
  const personIds = notePeople.map((p) => p.personId)

  const hasLinks = projectIds.length > 0 || personIds.length > 0

  const fetchTasks = useCallback(async () => {
    setLoading(true)
    try {
      // One request for every project and person (open tasks, at most 20).
      const params = new URLSearchParams({
        projectIds: projectIds.join(","),
        personIds: personIds.join(","),
        excludeIds: excludeTaskIds.join(","),
      })
      const res = await fetch(`/api/tasks/related?${params}`).catch(() => null)
      setTasks(res?.ok ? await res.json() : [])
    } finally {
      setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIds.join(","), personIds.join(","), excludeTaskIds.join(",")])

  useEffect(() => {
    if (!hasLinks) return
    fetchTasks()
  }, [fetchTasks, hasLinks])

  // Clicking a task opens the standard task dialog right here, so it can be
  // edited without leaving the minutes being written.
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskWithRelations | null>(null)
  const [loadingTaskId, setLoadingTaskId] = useState<string | null>(null)

  const openTask = async (taskId: string) => {
    setLoadingTaskId(taskId)
    try {
      const res = await fetch(`/api/tasks/${taskId}`)
      if (res.ok) {
        setEditingTask(await res.json())
        setDialogOpen(true)
      }
    } finally {
      setLoadingTaskId(null)
    }
  }

  const closeDialog = () => { setDialogOpen(false); setEditingTask(null) }
  const afterChange = () => { onRefetch(); fetchTasks() }
  const dialogActions = useTaskDialogActions({ close: closeDialog, refresh: afterChange })

  const toggleTaskStatus = async (taskId: string, currentStatus: string) => {
    const newStatus = currentStatus === "DONE" ? "NOT_DONE" : "DONE"
    await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus }),
    })
    onRefetch()
    fetchTasks()
  }

  const excludeSet = new Set(excludeTaskIds)
  const sortedTasks = tasks.filter((t) => !excludeSet.has(t.id))

  // Nothing to relate to yet. This has to come after the hooks: bailing out
  // earlier changed the hook count the moment the note got its first person,
  // which crashed the page with "rendered more hooks than during the previous
  // render".
  if (!hasLinks) return null

  return (
    <Card size="sm" className="border-dashed">
      <CardHeader className="pb-2">
        <CardTitle className="text-xs text-muted-foreground font-medium">
          Related Tasks
        </CardTitle>
        <CardAction>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </Button>
        </CardAction>
      </CardHeader>
      {!collapsed && (
        <CardContent>
          {loading ? (
            <p className="text-xs text-muted-foreground py-1">Loading...</p>
          ) : sortedTasks.length === 0 ? (
            <p className="text-xs text-muted-foreground py-1">No tasks found.</p>
          ) : (
            <div className="max-h-[280px] overflow-y-auto space-y-1">
              {sortedTasks.map((task) => (
                <div
                  key={task.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openTask(task.id)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openTask(task.id) } }}
                  className={cn(
                    "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm group cursor-pointer hover:bg-accent/50",
                    loadingTaskId === task.id && "opacity-60",
                  )}
                >
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleTaskStatus(task.id, task.status) }}
                    className="shrink-0"
                  >
                    {task.status === "DONE" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-muted-foreground" />
                    )}
                  </button>
                  <span className={cn("flex-1 text-xs", task.status === "DONE" && "line-through text-muted-foreground")}>
                    {task.title}
                  </span>
                  {task.priority && task.priority !== "NONE" && (
                    <Badge variant="secondary" className={cn("text-[10px] px-1 py-0", priorityColors[task.priority])}>
                      {task.priority}
                    </Badge>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      )}

      <TaskDialog
        open={dialogOpen}
        onClose={closeDialog}
        onSave={dialogActions.onSave}
        onChanged={afterChange}
        onRemoved={afterChange}
        onCancel={dialogActions.onCancel}
        onToggleStatus={(id, currentStatus) => { toggleTaskStatus(id, currentStatus) }}
        onWorkedOn={dialogActions.onWorkedOn}
        task={editingTask}
        projects={allProjects}
        people={allPeople}
      />
    </Card>
  )
}
