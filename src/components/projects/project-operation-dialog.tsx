"use client"

/**
 * UNI-08: Rename · Move to group · Promote · Merge · Split, as operations.
 * 1. the parameters → 2. the plan (Kogno, on your Mac, by hand) → 3. apply
 * (Kogno side, one transaction, with Undo) → 4. the local script to run on
 * the Mac (dry run first, then --apply; it writes its own undo file).
 */

import { useEffect, useRef, useState } from "react"
import { Check, Copy, Download, Loader2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { describeFsStep, type OperationPlan, type ProjectOperationKind } from "@/lib/project-ops"
import { projectOptionsResource, type ProjectOption } from "@/hooks/use-projects"
import { toast } from "@/components/toaster"
import { cn } from "@/lib/utils"

const TITLES: Record<ProjectOperationKind, string> = {
  RENAME: "Rename project",
  MOVE: "Move to group",
  PROMOTE: "Make it a top-level project",
  MERGE: "Merge into another project",
  SPLIT: "Split into a new project",
}

type Step = "form" | "plan" | "done"

export interface OperationTarget {
  id: string
  name: string
  parentId: string | null
  hasChildren: boolean
  tasks: { id: string; title: string }[]
  notes: { id: string; title: string }[]
}

export function ProjectOperationDialog({ kind, project, projects, initialName, onClose, onApplied }: {
  kind: ProjectOperationKind | null
  project: OperationTarget
  projects: ProjectOption[]
  initialName?: string
  onClose: () => void
  /** After the Kogno side applied (or was undone): where to go. */
  onApplied: (r: { projectId: string; undone?: boolean }) => void
}) {
  const open = kind !== null
  const [step, setStep] = useState<Step>("form")
  const [name, setName] = useState("")
  const [groupId, setGroupId] = useState("")
  const [intoId, setIntoId] = useState("")
  const [taskIds, setTaskIds] = useState<string[]>([])
  const [noteIds, setNoteIds] = useState<string[]>([])
  const [plan, setPlan] = useState<OperationPlan | null>(null)
  const [applied, setApplied] = useState<{ operationId: string; projectId: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setStep("form")
    setName(kind === "RENAME" ? initialName ?? project.name : "")
    setGroupId("")
    setIntoId("")
    setTaskIds([])
    setNoteIds([])
    setPlan(null)
    setApplied(null)
    setError(null)
  }, [open, kind, initialName, project.name])

  const params = (): Record<string, unknown> => {
    switch (kind) {
      case "RENAME": return { kind, name }
      case "MOVE": return { kind, groupId }
      case "MERGE": return { kind, intoProjectId: intoId }
      case "SPLIT": return { kind, name, taskIds, noteIds }
      default: return { kind }
    }
  }

  const send = async (body: Record<string, unknown>) => {
    const res = await fetch(`/api/projects/${project.id}/operations`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`)
    return data
  }

  const guarded = async (fn: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong") } finally { busyRef.current = false; setBusy(false) }
  }

  const review = () => guarded(async () => {
    const data = await send({ ...params(), dryRun: true })
    setPlan(data.plan)
    setStep("plan")
  })

  const apply = () => guarded(async () => {
    const data = await send({ ...params(), confirm: true })
    setPlan(data.plan)
    setApplied({ operationId: data.operationId, projectId: data.projectId })
    setStep("done")
    projectOptionsResource.invalidate()
  })

  const undo = () => guarded(async () => {
    if (!applied) return
    const res = await fetch(`/api/projects/operations/${applied.operationId}/undo`, { method: "POST" })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error ?? `Undo failed (${res.status})`)
    projectOptionsResource.invalidate()
    toast({ message: "Undone in Kogno. If you ran the local script, run its --undo too." })
    onApplied({ projectId: project.id, undone: true })
    onClose()
  })

  const finish = () => {
    if (applied) onApplied({ projectId: applied.projectId })
    onClose()
  }

  const groups = projects.filter((p) => !p.parentId && p.id !== project.id && p.id !== project.parentId)
  const mergeTargets = projects.filter((p) => p.id !== project.id && p.parentId !== project.id)
  const formReady =
    kind === "RENAME" ? !!name.trim() && name.trim() !== project.name
      : kind === "MOVE" ? !!groupId
        : kind === "MERGE" ? !!intoId
          : kind === "SPLIT" ? !!name.trim() && taskIds.length + noteIds.length > 0
            : true

  if (!kind) return null
  return (
    <Dialog open={open} onOpenChange={(v) => { if (v || busy) return; if (step === "done") finish(); else onClose() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{TITLES[kind]}</DialogTitle>
          <DialogDescription>
            {step === "form" && "Kogno shows the full plan first. Nothing changes until you apply it."}
            {step === "plan" && "Review what changes. Kogno applies its part now; the files on your Mac are moved by a script you run."}
            {step === "done" && "Applied in Kogno."}
          </DialogDescription>
        </DialogHeader>

        {step === "form" && (
          <div className="space-y-3">
            {(kind === "RENAME" || kind === "SPLIT") && (
              <div className="space-y-1.5">
                <Label htmlFor="op-name">{kind === "RENAME" ? "New name" : "New project's name"}</Label>
                <Input id="op-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
                {kind === "RENAME" && <p className="text-xs text-muted-foreground">The old name stays as an alias; the slug never changes.</p>}
              </div>
            )}
            {kind === "MOVE" && (
              <OptionList label="Group" options={groups} value={groupId} onChange={setGroupId} empty="No other group yet. Create one from Projects → New group." />
            )}
            {kind === "MERGE" && (
              <OptionList label={`Merge “${project.name}” into`} options={mergeTargets} value={intoId} onChange={setIntoId} empty="No other project." />
            )}
            {kind === "PROMOTE" && <p className="text-sm">“{project.name}” leaves its group and becomes a top-level project. Its tasks, notes and people stay linked.</p>}
            {kind === "SPLIT" && (
              <div className="grid max-h-[40vh] gap-3 overflow-y-auto sm:grid-cols-2">
                <PickList title="Tasks to move" items={project.tasks} selected={taskIds} onChange={setTaskIds} />
                <PickList title="Notes to move" items={project.notes} selected={noteIds} onChange={setNoteIds} />
              </div>
            )}
          </div>
        )}

        {(step === "plan" || step === "done") && plan && <PlanView plan={plan} />}

        {step === "done" && applied && plan && plan.fs.length > 0 && <LocalScript operationId={applied.operationId} />}

        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          {step === "form" && (
            <>
              <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button size="sm" onClick={review} disabled={!formReady || busy}>{busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Review plan</Button>
            </>
          )}
          {step === "plan" && (
            <>
              <Button variant="outline" size="sm" onClick={() => setStep("form")} disabled={busy}>Back</Button>
              <Button size="sm" onClick={apply} disabled={busy || plan?.kogno.length === 0}>{busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Apply in Kogno</Button>
            </>
          )}
          {step === "done" && (
            <>
              <Button variant="outline" size="sm" onClick={undo} disabled={busy}><Undo2 className="mr-1 h-3.5 w-3.5" />Undo</Button>
              <Button size="sm" onClick={finish} disabled={busy}><Check className="mr-1 h-3.5 w-3.5" />Done</Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function OptionList({ label, options, value, onChange, empty }: { label: string; options: ProjectOption[]; value: string; onChange: (id: string) => void; empty: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {options.length === 0 && <p className="text-sm text-muted-foreground">{empty}</p>}
      <div className="max-h-[40vh] space-y-1 overflow-y-auto">
        {options.map((o) => (
          <button key={o.id} type="button" onClick={() => onChange(o.id === value ? "" : o.id)}
            className={cn("flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors", value === o.id ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-accent")}>
            {o.name}
            {o.hasChildren && <span className="ml-auto text-[10px] text-muted-foreground">group</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

function PickList({ title, items, selected, onChange }: { title: string; items: { id: string; title: string }[]; selected: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title} ({selected.length})</p>
      {items.length === 0 && <p className="text-xs text-muted-foreground">None.</p>}
      {items.map((it) => (
        <label key={it.id} className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={selected.includes(it.id)}
            onChange={(e) => onChange(e.target.checked ? [...selected, it.id] : selected.filter((id) => id !== it.id))} />
          <span className="min-w-0 break-words">{it.title}</span>
        </label>
      ))}
    </div>
  )
}

export function PlanView({ plan }: { plan: OperationPlan }) {
  return (
    <div className="space-y-3 text-sm" data-testid="operation-plan">
      <PlanSection title="In Kogno" lines={plan.kogno} empty="Nothing changes in Kogno." />
      <PlanSection title="On your Mac (local script)" lines={plan.fs.map(describeFsStep)} empty="Nothing to move on your Mac." mono />
      {plan.manual.length > 0 && <PlanSection title="By hand" lines={plan.manual} />}
      {plan.warnings.length > 0 && <PlanSection title="Notes" lines={plan.warnings} muted />}
    </div>
  )
}

function PlanSection({ title, lines, empty, mono, muted }: { title: string; lines: string[]; empty?: string; mono?: boolean; muted?: boolean }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      {lines.length === 0 ? <p className="text-xs text-muted-foreground">{empty}</p> : (
        <ul className={cn("list-disc space-y-0.5 pl-5", mono && "font-mono text-xs break-all", muted && "text-muted-foreground")}>
          {lines.map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      )}
    </div>
  )
}

function LocalScript({ operationId }: { operationId: string }) {
  const file = `kogno-op-${operationId}.py`
  const commands = `cd ~/Downloads\npython3 ${file}            # dry run: shows and checks every step\npython3 ${file} --apply    # moves the folders, writes an undo file`
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-2 rounded-md border bg-muted/40 p-3" data-testid="operation-script">
      <p className="text-sm font-medium">Now the files on your Mac</p>
      <p className="text-xs text-muted-foreground">
        Kogno never moves files itself. Download the script and run it in Terminal: it moves the Drive folder (Google Drive for desktop syncs it),
        moves the Claude Code memory to the new path and leaves a link at the old one. Close Claude Code sessions in these folders first.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href={`/api/projects/operations/${operationId}/script`} download={file}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent">
          <Download className="h-3.5 w-3.5" /> Download {file}
        </a>
        <button type="button" onClick={() => { navigator.clipboard.writeText(commands); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs hover:bg-accent">
          {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />} Copy commands
        </button>
      </div>
      <pre className="overflow-x-auto rounded bg-background p-2 text-[11px] leading-relaxed">{commands}</pre>
    </div>
  )
}
