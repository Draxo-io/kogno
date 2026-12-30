"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "@/components/toaster"
import { addTaskComment, deleteTaskComment, editTaskComment } from "@/lib/task-api"
import { DictateButton, useDictationInsert } from "@/components/dictation/dictate-button"
import type { TaskComment, TaskWithRelations } from "@/types/task"

/** "9 Dec · 10:42", with the year when it isn't this year. */
export function commentWhen(iso: string): string {
  const d = new Date(iso)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(!sameYear && { year: "numeric" }) })
  return `${day} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
}

const FIELD = "field-sizing-content max-h-[30vh] w-full min-w-0 resize-none overflow-y-auto [overflow-wrap:anywhere] rounded-lg border border-[var(--shell-line)] bg-transparent px-2.5 py-1.5 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus:border-[var(--brand)]"

/**
 * TSK-20: the task's comments, which replaced its description. Each thing
 * added keeps the day and time it was written; newest first, under the box.
 * Enter adds (Shift+Enter: new line). What is typed and not added yet is
 * added when the dialog closes, so nothing is lost. Used by the task dialog
 * and the follow-up dialog (two-screens rule).
 */
export function TaskComments({ task, open, onChanged }: { task: TaskWithRelations; open: boolean; onChanged: (t: TaskWithRelations) => void }) {
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const dictate = useDictationInsert(ref, draft, setDraft)
  const comments = task.comments ?? []

  // Closing the dialog adds what is still in the box.
  const pending = useRef({ draft: "", taskId: task.id })
  pending.current = { draft, taskId: task.id }
  useEffect(() => {
    if (open) return
    const { draft: text, taskId } = pending.current
    if (!text.trim()) return
    setDraft("")
    addTaskComment(taskId, text.trim()).then(onChanged).catch(() => toast({ message: "Couldn't save the comment" }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the dialog closes
  }, [open])

  const add = async () => {
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true)
    try {
      onChanged(await addTaskComment(task.id, text))
      setDraft("")
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't save the comment" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-4 mb-3 grid gap-2" data-testid="task-comments">
      <div className="flex items-start gap-2">
        <div className="relative flex-1">
          <textarea ref={ref} id="task-comment-new" aria-label="Add a comment" rows={1} value={draft} placeholder="Add a comment…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void add() } }}
            className={cn(FIELD, "min-h-[34px] pr-9")} />
          <DictateButton onText={dictate} className="absolute right-1.5 top-1" label="Dictate a comment" />
        </div>
        <button type="button" aria-label="Add comment" onClick={() => void add()} disabled={!draft.trim() || busy}
          className="grid h-[34px] w-9 shrink-0 place-items-center rounded-lg bg-[var(--brand)] text-white disabled:opacity-40">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        </button>
      </div>
      {comments.length > 0 && (
        <ul className="grid max-h-[40vh] gap-2 overflow-y-auto">
          {comments.map((c) => <CommentItem key={c.id} taskId={task.id} comment={c} onChanged={onChanged} />)}
        </ul>
      )}
    </div>
  )
}

function CommentItem({ taskId, comment: c, onChanged }: { taskId: string; comment: TaskComment; onChanged: (t: TaskWithRelations) => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(c.text)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const run = async (fn: () => Promise<TaskWithRelations>) => {
    try { onChanged(await fn()) } catch (e) { toast({ message: e instanceof Error ? e.message : "Couldn't save the comment" }) }
  }
  const saveEdit = async () => {
    setEditing(false)
    if (text.trim() && text.trim() !== c.text) await run(() => editTaskComment(taskId, c.id, text.trim()))
    else setText(c.text)
  }
  const claude = c.author === "claude"
  return (
    <li className="group grid gap-0.5 rounded-lg bg-[var(--shell-topbar)] px-2.5 py-1.5" data-testid="task-comment">
      <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--ink-faint)]">
        <span className="tabular-nums">{commentWhen(c.createdAt)}</span>
        {claude && <span className="rounded bg-[var(--brand-tint)] px-1 text-[10.5px] font-medium text-[var(--brand)]">Claude</span>}
        {c.editedAt && <span>· edited</span>}
        <span className="ml-auto flex gap-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {confirmDelete ? (<>
            <button type="button" onClick={() => run(() => deleteTaskComment(taskId, c.id))} className="text-[var(--danger)] hover:underline">Delete</button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="hover:text-[var(--ink)]">Keep</button>
          </>) : !editing && (<>
            <button type="button" onClick={() => { setText(c.text); setEditing(true) }} className="hover:text-[var(--ink)]">Edit</button>
            <button type="button" onClick={() => setConfirmDelete(true)} className="hover:text-[var(--danger)]">Delete</button>
          </>)}
        </span>
      </span>
      {editing ? (
        <textarea autoFocus aria-label="Edit comment" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void saveEdit()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void saveEdit() }
            if (e.key === "Escape") { e.stopPropagation(); setText(c.text); setEditing(false) }
          }}
          className={cn(FIELD, "bg-[var(--card-bg)]")} />
      ) : (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-[13px] text-[var(--ink)]">{c.text}</p>
      )}
    </li>
  )
}
