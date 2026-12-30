"use client"

import { useState } from "react"
import { Plus, CheckSquare, Circle, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { TaskDialog } from "@/components/tasks/task-dialog"
import type { TaskWithRelations } from "@/types/task"
import { cn } from "@/lib/utils"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import { toast } from "@/components/toaster"

interface Task {
  id: string
  title: string
  status: "DONE" | "NOT_DONE"
  priority: "HIGH" | "MEDIUM" | "LOW" | "NONE"
}

interface MeetingTasksSectionProps {
  noteId: string
  noteTasks: Task[]
  noteProjects: { projectId: string; project: { id: string; name: string } }[]
  notePeople?: { personId: string; person: { id: string; name: string } }[]
  allProjects: { id: string; name: string }[]
  allPeople?: { id: string; name: string; threeLetterCode: string }[]
  onRefetch: () => void
  disabled?: boolean
}

const priorityColors: Record<string, string> = {
  HIGH: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400",
  MEDIUM: "bg-yellow-100 text-yellow-700 dark:bg-yellow-950 dark:text-yellow-400",
  LOW: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400",
}

export function MeetingTasksSection({
  noteId,
  noteTasks,
  noteProjects,
  notePeople = [],
  allProjects,
  allPeople = [],
  onRefetch,
  disabled = false,
}: MeetingTasksSectionProps) {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskWithRelations | null>(null)
  const [loadingTaskId, setLoadingTaskId] = useState<string | null>(null)

  // Open dialog for new task (pre-fill with note's projects/people)
  const handleNewTask = () => {
    setEditingTask(null)
    setDialogOpen(true)
  }

  // Open dialog for editing existing task (fetch full task data)
  const handleEditTask = async (taskId: string) => {
    setLoadingTaskId(taskId)
    try {
      const res = await fetch(`/api/tasks/${taskId}`)
      if (res.ok) {
        const fullTask: TaskWithRelations = await res.json()
        setEditingTask(fullTask)
        setDialogOpen(true)
      }
    } finally {
      setLoadingTaskId(null)
    }
  }

  // Create (linked to this note, closes only on success), cancel (reason
  // "cancelled") and "worked on it" (with its note).
  const dialogActions = useTaskDialogActions({
    close: () => { setDialogOpen(false); setEditingTask(null) },
    refresh: onRefetch,
    createExtra: { noteId },
  })

  const setStatus = async (taskId: string, status: "DONE" | "NOT_DONE") => {
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }).catch(() => null)
    if (!res?.ok) {
      toast({ message: "Couldn't update the task. Try again." })
      onRefetch()
      return
    }
    onRefetch()
    // TSK-16: completing is immediate (also from the dialog's "What now?"), so
    // it always offers an undo.
    if (status === "DONE") toast({ message: "Completed", actions: [{ label: "Undo", onClick: () => setStatus(taskId, "NOT_DONE") }] })
  }

  const toggleTaskStatus = (e: React.MouseEvent, taskId: string, currentStatus: string) => {
    e.stopPropagation()
    setStatus(taskId, currentStatus === "DONE" ? "NOT_DONE" : "DONE")
  }

  const pendingTasks = noteTasks.filter((t) => t.status !== "DONE")
  const doneTasks = noteTasks.filter((t) => t.status === "DONE")
  const sortedTasks = [...pendingTasks, ...doneTasks]

  return (
    <>
      <Card size="sm" className={cn(disabled && "opacity-60")}>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-1.5">
              <CheckSquare className="h-4 w-4" />
              Note&apos;s Tasks
            </span>
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={handleNewTask} disabled={disabled}>
              <Plus className="h-4 w-4" />
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {disabled ? (
            <p className="text-xs text-muted-foreground py-1 italic">Available after the note is published.</p>
          ) : sortedTasks.length === 0 ? (
            <p className="text-xs text-muted-foreground py-1">No tasks yet.</p>
          ) : (
            <div className="space-y-1">
              {sortedTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => handleEditTask(task.id)}
                  disabled={loadingTaskId === task.id}
                  className="flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm group text-left hover:bg-accent/50 transition-colors"
                >
                  <span
                    role="checkbox"
                    aria-checked={task.status === "DONE"}
                    className="shrink-0"
                    onClick={(e) => toggleTaskStatus(e, task.id, task.status)}
                  >
                    {task.status === "DONE" ? (
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                    ) : (
                      <Circle className="h-4 w-4 text-muted-foreground/40 group-hover:text-muted-foreground" />
                    )}
                  </span>
                  <span className={cn("flex-1 text-sm", task.status === "DONE" && "line-through text-muted-foreground")}>
                    {task.title}
                  </span>
                  {task.priority && task.priority !== "NONE" && (
                    <Badge variant="secondary" className={cn("text-[10px] px-1.5 py-0", priorityColors[task.priority])}>
                      {task.priority}
                    </Badge>
                  )}
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Task dialog — reuses the same dialog from tasks module */}
      <TaskDialog
        open={dialogOpen}
        onClose={() => { setDialogOpen(false); setEditingTask(null) }}
        onSave={dialogActions.onSave}
        onChanged={() => onRefetch()}
        onRemoved={() => onRefetch()}
        onCreated={() => onRefetch()}
        defaultAgreedInNoteId={noteId}
        onCancel={dialogActions.onCancel}
        onToggleStatus={(id, currentStatus) => { setStatus(id, currentStatus === "DONE" ? "NOT_DONE" : "DONE") }}
        onWorkedOn={dialogActions.onWorkedOn}
        task={editingTask}
        projects={allProjects}
        people={allPeople}
        defaultProjectIds={!editingTask ? noteProjects.map((p) => p.projectId) : undefined}
        defaultPersonIds={!editingTask ? notePeople.map((p) => p.personId) : undefined}
      />
    </>
  )
}
