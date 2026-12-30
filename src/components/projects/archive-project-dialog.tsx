"use client"

/**
 * UNI-07: archiving a project asks what to do with what hangs off it, so
 * nothing keeps pointing at dead things. Nothing happens unless it is ticked:
 *   - open tasks: keep them, mark them done, or move them to another project;
 *   - Drive folders: Kogno moves to "_Archive" only folders it may write in;
 *     the others are listed for the user to archive in Drive;
 *   - infra services and links: a checklist to shut down by hand.
 */

import { useEffect, useRef, useState } from "react"
import { ExternalLink, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { ArchiveChecklist, OpenTaskAction } from "@/lib/archive-checklist"
import { projectOptionsResource, type ProjectOption } from "@/hooks/use-projects"
import { toast } from "@/components/toaster"

type Checklist = ArchiveChecklist & { projectName: string }

export function ArchiveProjectDialog({ projectId, open, projects, onClose, onArchived }: {
  projectId: string
  open: boolean
  projects: ProjectOption[]
  onClose: () => void
  onArchived: () => void
}) {
  const [list, setList] = useState<Checklist | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tasks, setTasks] = useState<OpenTaskAction>("keep")
  const [moveTo, setMoveTo] = useState("")
  const [folders, setFolders] = useState<string[]>([])
  const [ack, setAck] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    if (!open) return
    let alive = true
    setList(null)
    setLoadError(null)
    setTasks("keep")
    setMoveTo("")
    setFolders([])
    setAck([])
    setError(null)
    fetch(`/api/projects/${projectId}/archive`)
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`))))
      .then((d) => { if (alive) setList(d) })
      .catch((e) => { if (alive) setLoadError(e.message) })
    return () => { alive = false }
  }, [open, projectId])

  const submit = async () => {
    if (busyRef.current || !list) return
    if (tasks === "move" && !moveTo) { setError("Choose the project the open tasks move to."); return }
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${projectId}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tasks, ...(tasks === "move" && { moveToProjectId: moveTo }), archiveFolderResourceIds: folders }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? `Couldn't archive (${res.status})`); return }
      projectOptionsResource.invalidate()
      const failed = (data.drive ?? []).filter((d: { moved: boolean }) => !d.moved)
      toast({ message: failed.length ? `Archived. ${failed.length} Drive folder(s) must be archived in Drive by hand.` : `Archived “${list.projectName}”.`, durationMs: 8000 })
      onArchived()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const targets = projects.filter((p) => p.id !== projectId)
  const toggle = (arr: string[], id: string, on: boolean) => (on ? [...arr, id] : arr.filter((x) => x !== id))

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !busy) onClose() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Archive “{list?.projectName ?? "project"}”?</DialogTitle>
          <DialogDescription>
            It leaves your lists; you can unarchive it from Projects → Archived. Tick what else should happen — nothing else changes.
          </DialogDescription>
        </DialogHeader>

        {!list && !loadError && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking what hangs off it…</div>}
        {loadError && <p className="text-sm text-destructive">{loadError}</p>}

        {list && (
          <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm" data-testid="archive-checklist">
            <section className="space-y-1.5">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Open tasks ({list.openTasks.length})</p>
              {list.openTasks.length === 0 ? <p className="text-xs text-muted-foreground">None.</p> : (
                <>
                  <ul className="max-h-28 list-disc overflow-y-auto pl-5 text-xs">
                    {list.openTasks.slice(0, 30).map((t) => <li key={t.id}>{t.title}{t.alsoInOtherProjects && <span className="text-muted-foreground"> · also in another project</span>}</li>)}
                  </ul>
                  <div role="radiogroup" className="flex flex-wrap gap-3 pt-1">
                    {([["keep", "Keep them open"], ["complete", "Mark them done"], ["move", "Move to…"]] as const).map(([v, l]) => (
                      <label key={v} className="flex cursor-pointer items-center gap-1.5">
                        <input type="radio" name="archive-tasks" checked={tasks === v} onChange={() => setTasks(v)} /> {l}
                      </label>
                    ))}
                  </div>
                  {tasks === "move" && (
                    <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move open tasks to"
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm">
                      <option value="">Choose a project…</option>
                      {targets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  )}
                </>
              )}
            </section>

            {list.subProjects > 0 && (
              <p className="text-xs text-muted-foreground">{list.subProjects} sub-project(s) stay active — archive them separately if they are done too.</p>
            )}

            <section className="space-y-1.5">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Drive folders ({list.driveFolders.length})</p>
              {list.driveFolders.length === 0 && <p className="text-xs text-muted-foreground">None linked.</p>}
              {list.driveFolders.map((f) => (
                <div key={f.resourceId} className="flex items-start gap-2">
                  {f.canMove ? (
                    <label className="flex cursor-pointer items-start gap-2">
                      <input type="checkbox" className="mt-0.5" checked={folders.includes(f.resourceId)} onChange={(e) => setFolders(toggle(folders, f.resourceId, e.target.checked))} />
                      <span>Move <span className="font-medium">{f.label}</span> to “_Archive” next to it</span>
                    </label>
                  ) : (
                    <span className="text-xs">
                      <span className="font-medium">{f.label}</span> — archive it in Drive yourself (Kogno may only move folders it created or you picked in Kogno).
                    </span>
                  )}
                  {f.url && <a href={f.url} target="_blank" rel="noreferrer" className="ml-auto shrink-0 text-muted-foreground hover:text-foreground" aria-label={`Open ${f.label}`}><ExternalLink className="h-3.5 w-3.5" /></a>}
                </div>
              ))}
            </section>

            {list.infra.length > 0 && (
              <section className="space-y-1.5">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Services and links to shut down by hand</p>
                {list.infra.map((r) => (
                  <label key={r.resourceId} className="flex cursor-pointer items-start gap-2">
                    <input type="checkbox" className="mt-0.5" checked={ack.includes(r.resourceId)} onChange={(e) => setAck(toggle(ack, r.resourceId, e.target.checked))} />
                    <span>{r.label}{r.url && <span className="text-xs text-muted-foreground"> · {r.url}</span>}</span>
                  </label>
                ))}
                <p className="text-xs text-muted-foreground">Kogno doesn&apos;t stop anything: tick these as a reminder; stop the services and remove DNS records yourself (and log it in the infra audit log).</p>
              </section>
            )}

            {list.others.length > 0 && (
              <p className="text-xs text-muted-foreground">Other links stay as they are: {list.others.map((o) => o.label).join(", ")}.</p>
            )}
          </div>
        )}

        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" size="sm" onClick={submit} disabled={busy || !list}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Archive
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
