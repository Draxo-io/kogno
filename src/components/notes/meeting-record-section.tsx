"use client"

import { Fragment, useMemo, useState, type ReactNode } from "react"
import {
  Video, ExternalLink, ChevronRight, CheckCircle2, Circle, Plus, Loader2, UserPlus, Search, Hourglass, Pencil,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TaskDialog } from "@/components/tasks/task-dialog"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import { cn, normalizeSearch } from "@/lib/utils"
import { classifyStep, type StepSide } from "@/lib/next-steps"
import type {
  MeetingNextStep, MeetingParticipant, MeetingRecordView, NoteWithRelations,
} from "@/types/note"

/**
 * What Google Meet's Gemini wrote about the meeting, shown under the user's
 * own notes: summary, next steps that can become tasks, participants who
 * aren't contacts yet, and the details and transcript on demand.
 */

interface MeetingRecordSectionProps {
  note: NoteWithRelations
  record: MeetingRecordView
  allProjects: { id: string; name: string }[]
  allPeople: { id: string; name: string; threeLetterCode: string }[]
  onRefetch: () => void
}

const JSON_HEADERS = { "Content-Type": "application/json" }

function renderInline(text: string): ReactNode[] {
  const withoutLinks = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  return withoutLinks.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.length > 4 && part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  )
}

/** Gemini's markdown is plain: paragraphs, bullet lists and bold. */
function Prose({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
  return (
    <div className="space-y-2 text-sm leading-relaxed text-foreground/90">
      {blocks.map((block, i) => {
        const lines = block.split("\n")
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {lines.map((l, j) => <li key={j}>{renderInline(l.replace(/^\s*[-*]\s+/, ""))}</li>)}
            </ul>
          )
        }
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(l)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}

interface Turn {
  at: string | null
  speaker: string
  text: string
}

function parseTurns(markdown: string): Turn[] {
  const turns: Turn[] = []
  let at: string | null = null
  for (const line of markdown.split("\n")) {
    const stamp = line.match(/^###\s+\**\s*(\d{2}:\d{2}:\d{2})\s*\**\s*$/)
    if (stamp) {
      at = stamp[1]
      continue
    }
    const turn = line.match(/^\*\*([^*:]{1,60}):\*\*\s*(.*)$/)
    if (turn) {
      turns.push({ at, speaker: turn[1].trim(), text: turn[2].trim() })
      at = null
      continue
    }
    if (line.trim() && !line.startsWith("#") && turns.length > 0) {
      turns[turns.length - 1].text += ` ${line.trim()}`
    }
  }
  return turns
}

function Collapsible({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
        {title}
        {count !== undefined && <span className="font-normal normal-case tracking-normal">({count})</span>}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  )
}

const stepDescription = (step: MeetingNextStep) =>
  [step.text, step.owner && `Owner in the meeting: ${step.owner}`].filter(Boolean).join("\n\n")

export function MeetingRecordSection({ note, record, allProjects, allPeople, onRefetch }: MeetingRecordSectionProps) {
  const [taskDraft, setTaskDraft] = useState<{ title: string; description: string; followUp?: boolean; assigneeId?: string } | null>(null)
  const [creatingAll, setCreatingAll] = useState(false)
  const [addingKey, setAddingKey] = useState<string | null>(null)
  const [participantMessage, setParticipantMessage] = useState<string | null>(null)
  const [query, setQuery] = useState("")

  const steps = record.nextSteps ?? []
  const projectIds = note.projects.map((p) => p.projectId)
  const personIds = note.people.map((p) => p.personId)

  // A step counts as handled once the note has a task (or an agreed
  // follow-up) with the same title.
  const taskTitles = useMemo(
    () => new Set([...note.tasks, ...(note.agreedTasks ?? [])].map((t) => normalizeSearch(t.title.trim()))),
    [note.tasks, note.agreedTasks],
  )
  const isCreated = (step: MeetingNextStep) => taskTitles.has(normalizeSearch(step.title.trim()))

  // Owner = me → a task; owner = someone else → a follow-up (spec 2.1b).
  const sides = useMemo(
    () => steps.map((step) => ({
      step,
      who: classifyStep(step.owner, note.viewer ?? {}, {
        notePeople: note.people.map((p) => ({ id: p.person.id, name: p.person.name })),
        allPeople,
      }),
    })),
    [steps, note.viewer, note.people, allPeople],
  )
  const mine = sides.filter((s) => s.who.side === "me")
  const theirs = sides.filter((s) => s.who.side === "other")
  const pending = sides.filter((s) => !isCreated(s.step) && (s.who.side === "me" || s.who.personId))
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const createFromStep = (step: MeetingNextStep, who: StepSide) =>
    fetch("/api/tasks", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(
        who.side === "other" && who.personId
          ? {
              title: step.title, description: stepDescription(step), projectIds,
              personIds: personIds.filter((id) => id !== who.personId),
              assigneePersonId: who.personId, agreedInNoteId: note.id,
            }
          : {
              title: step.title, description: stepDescription(step), priority: "NONE", dueDate: "", scheduledDate: "",
              projectIds, personIds, noteId: note.id,
            },
      ),
    })

  const createOne = async (step: MeetingNextStep, who: StepSide) => {
    setBusyKey(step.title)
    try {
      await createFromStep(step, who)
      onRefetch()
    } finally {
      setBusyKey(null)
    }
  }

  const createAll = async () => {
    setCreatingAll(true)
    try {
      for (const { step, who } of pending) await createFromStep(step, who)
      onRefetch()
    } finally {
      setCreatingAll(false)
    }
  }

  // Creates the task linked to this note; the dialog closes only on success.
  const taskActions = useTaskDialogActions({ close: () => setTaskDraft(null), refresh: onRefetch, createExtra: { noteId: note.id } })

  const linkedIds = new Set(personIds)
  const linkedEmails = new Set(note.people.map((p) => p.person.email?.toLowerCase()).filter(Boolean))
  const linkedNames = new Set(note.people.map((p) => normalizeSearch(p.person.name)))
  const unlinked = (record.participants ?? []).filter((p) => {
    if (p.personId && linkedIds.has(p.personId)) return false
    if (p.email && linkedEmails.has(p.email.toLowerCase())) return false
    if (p.name && linkedNames.has(normalizeSearch(p.name))) return false
    return true
  })

  const addParticipant = async (participant: MeetingParticipant) => {
    const key = participant.email ?? participant.name ?? ""
    setAddingKey(key)
    setParticipantMessage(null)
    try {
      let personId = participant.personId
      if (!personId) {
        const res = await fetch("/api/people", {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ name: participant.name, email: participant.email }),
        })
        if (res.status === 409) {
          setParticipantMessage(
            `A similar contact to ${participant.name ?? participant.email} already exists — link it from the People field above.`,
          )
          return
        }
        if (!res.ok) {
          setParticipantMessage("Couldn't create the contact.")
          return
        }
        personId = (await res.json()).id as string
      }
      await fetch(`/api/notes/${note.id}`, {
        method: "PATCH",
        headers: JSON_HEADERS,
        body: JSON.stringify({ personIds: [...new Set([...personIds, personId])] }),
      })
      onRefetch()
    } finally {
      setAddingKey(null)
    }
  }

  const turns = useMemo(() => (record.transcript ? parseTurns(record.transcript) : []), [record.transcript])
  const needle = normalizeSearch(query.trim())
  const shownTurns = needle ? turns.filter((t) => normalizeSearch(`${t.speaker} ${t.text}`).includes(needle)) : turns

  return (
    <section className="space-y-4 rounded-lg border border-indigo-200/70 bg-indigo-50/30 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/10">
      <div className="flex flex-wrap items-center gap-2">
        <Video className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
        <h3 className="text-sm font-semibold">From the meeting</h3>
        <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
          Gemini
        </span>
        {record.durationLabel && <span className="text-xs text-muted-foreground">{record.durationLabel}</span>}
        <a
          href={record.docUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          Open in Google Docs <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <div>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Summary</h4>
        {record.summary ? (
          <Prose text={record.summary} />
        ) : (
          <p className="text-sm italic text-muted-foreground">Gemini didn&apos;t produce a summary for this meeting.</p>
        )}
      </div>

      {steps.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Next steps ({steps.length})
            </h4>
            {pending.length > 1 && (
              <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={creatingAll} onClick={createAll}>
                {creatingAll ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Plus className="mr-1 h-3 w-3" />}
                Create all
              </Button>
            )}
          </div>
          {[{ label: "I do", items: mine }, { label: "Others do", items: theirs }].map((group) => group.items.length > 0 && (
            <div key={group.label} className="mb-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{group.label}</p>
              <ul className="space-y-1.5">
                {group.items.map(({ step, who }, i) => {
                  const done = isCreated(step)
                  const other = who.side === "other"
                  return (
                    <li key={i} className="flex items-start gap-2 rounded-md bg-background/70 px-2.5 py-2">
                      {done ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      ) : other ? (
                        <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/50" />
                      ) : (
                        <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/40" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm font-medium", done && "text-muted-foreground line-through")}>
                          {other && <span className="mr-1 text-muted-foreground">{who.name.split(/\s+/)[0]}:</span>}
                          {step.title}
                        </p>
                        {step.text && <p className="text-xs text-muted-foreground">{step.text}</p>}
                        {other && !who.personId && <p className="mt-0.5 text-[11px] text-muted-foreground/80">{who.name} isn&apos;t a contact yet</p>}
                      </div>
                      {!done && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 shrink-0 text-xs"
                          disabled={busyKey === step.title}
                          onClick={() =>
                            other && !who.personId
                              ? setTaskDraft({ title: step.title, description: stepDescription(step), followUp: true })
                              : createOne(step, who)
                          }
                        >
                          {busyKey === step.title ? <Loader2 className="h-3 w-3 animate-spin" /> : other ? "Create follow-up" : "Create task"}
                        </Button>
                      )}
                      {!done && (
                        <button type="button" title="Edit before creating" className="mt-1 rounded p-1 text-muted-foreground hover:bg-accent"
                          onClick={() => setTaskDraft({ title: step.title, description: stepDescription(step), followUp: other, assigneeId: other ? who.personId ?? undefined : undefined })}>
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      {unlinked.length > 0 && (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Not linked to this note
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {unlinked.map((p) => {
              const key = p.email ?? p.name ?? ""
              return (
                <button
                  key={key}
                  type="button"
                  disabled={addingKey === key}
                  onClick={() => addParticipant(p)}
                  className="inline-flex items-center gap-1 rounded-full border bg-background px-2.5 py-1 text-xs transition-colors hover:bg-accent disabled:opacity-60"
                >
                  {addingKey === key ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserPlus className="h-3 w-3" />}
                  {p.name ?? p.email}
                  {p.name && p.email && <span className="text-muted-foreground">· {p.email}</span>}
                  {!p.personId && <span className="text-muted-foreground">(new contact)</span>}
                </button>
              )
            })}
          </div>
          {participantMessage && (
            <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">{participantMessage}</p>
          )}
        </div>
      )}

      {record.details && (
        <Collapsible title="Details">
          <Prose text={record.details} />
        </Collapsible>
      )}

      {turns.length > 0 && (
        <Collapsible title="Transcript" count={turns.length}>
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the transcript…"
              className="h-8 pl-8 text-sm"
            />
          </div>
          <div className="max-h-[480px] space-y-2 overflow-y-auto pr-1">
            {shownTurns.map((t, i) => (
              <p key={i} className="text-sm leading-relaxed">
                {t.at && <span className="mr-2 font-mono text-[11px] text-muted-foreground">{t.at}</span>}
                <span className="font-semibold">{t.speaker}:</span>{" "}
                <span className="text-foreground/90">{t.text}</span>
              </p>
            ))}
            {shownTurns.length === 0 && <p className="text-xs text-muted-foreground">No lines match.</p>}
          </div>
        </Collapsible>
      )}

      <TaskDialog
        open={taskDraft !== null}
        onClose={() => setTaskDraft(null)}
        onSave={taskActions.onSave}
        projects={allProjects}
        people={allPeople}
        defaultProjectIds={projectIds}
        defaultPersonIds={personIds}
        defaultAgreedInNoteId={note.id}
        defaultTitle={taskDraft?.title}
        defaultDescription={taskDraft?.description}
        defaultMode={taskDraft?.followUp ? "followup" : "task"}
        defaultAssigneeId={taskDraft?.assigneeId}
      />
    </section>
  )
}
