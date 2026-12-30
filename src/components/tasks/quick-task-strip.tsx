"use client"

import { useMemo, useRef, useState } from "react"
import { Loader2, Zap } from "lucide-react"
import { parseQuickTask, type ParsedQuickTask } from "@/lib/quick-task-parser"
import { localDayString } from "@/lib/follow-ups"
import { DictateButton, useDictationInsert } from "@/components/dictation/dictate-button"

/**
 * TSK-04 (option c) + TSK-05: the Quick Task as a full-width strip under the
 * header, several lines allowed. Enter saves, Shift+Enter breaks the line,
 * Esc clears. Dates, #project and @person are read from the text and shown
 * before saving; a text starting with @person creates a follow-up.
 */

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

export function dayChipLabel(day: string, today: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  const diff = Math.round((d.getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000)
  if (diff === 0) return "today"
  if (diff === 1) return "tomorrow"
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()}${d.getUTCFullYear() !== Number(today.slice(0, 4)) ? ` ${d.getUTCFullYear()}` : ""}`
}

/** The preview chips under a quick capture (shared with the mobile + sheet). */
export function ParsePreview({ parsed, today }: { parsed: ParsedQuickTask; today: string }) {
  if (!parsed.date && !parsed.projects.length && !parsed.people.length && !parsed.assignee && !parsed.unmatched.length) return null
  const chip = "inline-flex items-center gap-1 rounded-[6px] bg-[var(--chip-solid)] px-1.5 py-[1px] text-[11.5px] text-[var(--ink-soft)]"
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="parse-preview">
      {parsed.assignee && <span className={`${chip} !bg-[var(--postponed-tint)] text-[var(--ink)]`}>⏳ follow-up · {parsed.assignee.name}</span>}
      {parsed.date && <span className={chip}>📅 {parsed.assignee ? "until " : ""}{dayChipLabel(parsed.date, today)}</span>}
      {parsed.projects.map((p) => <span key={p.id} className={chip}>{p.name}</span>)}
      {parsed.people.map((p) => <span key={p.id} className={chip}>@{p.name}</span>)}
      {parsed.unmatched.map((u) => <span key={u} className={`${chip} !bg-transparent text-[var(--ink-faint)] line-through decoration-dotted`} title="Not found: kept in the title">{u}</span>)}
    </div>
  )
}

/** Body of POST /api/tasks for a parsed quick capture. */
export function quickTaskPayload(parsed: ParsedQuickTask, today: string): Record<string, unknown> {
  const payload: Record<string, unknown> = { title: parsed.title }
  if (parsed.projects.length) payload.projectIds = parsed.projects.map((p) => p.id)
  // UNI-04: no #project typed, but @people → the server routes it from them.
  else if (parsed.people.length || parsed.assignee) payload.routeProject = true
  // No @person: the server seeds the people from the projects.
  if (parsed.people.length) payload.personIds = parsed.people.map((p) => p.id)
  if (parsed.assignee) {
    payload.assigneePersonId = parsed.assignee.id
    payload.personIds = parsed.people.map((p) => p.id)
    payload.today = today
    if (parsed.date) payload.dueDate = parsed.date // their deadline
  } else if (parsed.date) {
    payload.scheduledDate = parsed.date
  }
  return payload
}

export function QuickTaskStrip({ projects, people, onCreate, inputRef }: {
  projects: { id: string; name: string; hasChildren?: boolean }[]
  people: { id: string; name: string }[]
  /** Posts the payload; resolves false when it failed. */
  onCreate: (payload: Record<string, unknown>) => Promise<boolean>
  inputRef?: React.RefObject<HTMLTextAreaElement | null>
}) {
  const [text, setText] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savingRef = useRef(false)
  const today = localDayString()
  const pickable = useMemo(() => projects.filter((p) => !p.hasChildren), [projects])
  const parsed = useMemo(() => parseQuickTask(text, { today, projects: pickable, people }), [text, today, pickable, people])
  const ownRef = useRef<HTMLTextAreaElement>(null)
  const fieldRef = inputRef ?? ownRef
  const dictate = useDictationInsert(fieldRef, text, (v) => { setText(v); setError(null) })

  const submit = async () => {
    if (!parsed.title || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    const ok = await onCreate(quickTaskPayload(parsed, today))
    if (ok) setText("")
    else setError("Couldn't save. Try again.")
    savingRef.current = false
    setSaving(false)
  }

  return (
    <div className="hidden flex-col gap-1.5 border-b border-[var(--shell-line)] px-7 py-2 md:flex" data-testid="quick-task-strip">
      <div className="flex items-start gap-2">
        <Zap className="mt-[7px] h-3.5 w-3.5 shrink-0 text-[var(--ink-faint)]" />
        <textarea
          ref={fieldRef}
          aria-label="Quick task"
          value={text}
          rows={1}
          onChange={(e) => { setText(e.target.value); setError(null) }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit() }
            if (e.key === "Escape") { setText(""); (e.target as HTMLTextAreaElement).blur() }
          }}
          placeholder="Quick task… try “Call Ana tomorrow #Project”, or start with @person for a follow-up · Enter saves, Shift+Enter new line"
          className="field-sizing-content max-h-40 min-h-[30px] flex-1 resize-none rounded-[7px] border border-[var(--shell-line-strong)] bg-transparent px-2.5 py-[5px] text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus:border-[var(--brand)]"
        />
        <DictateButton onText={dictate} className="mt-[1px]" label="Dictate a task" />
        {saving && <Loader2 className="mt-[7px] h-3.5 w-3.5 animate-spin text-[var(--ink-faint)]" />}
      </div>
      {text.trim() && (
        <div className="flex items-center gap-2 pl-[22px]">
          <ParsePreview parsed={parsed} today={today} />
          {error && <span role="alert" className="text-[11.5px] text-[var(--danger)]">{error}</span>}
        </div>
      )}
    </div>
  )
}
