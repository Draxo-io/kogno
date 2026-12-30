"use client"

/**
 * UNI-09: the one "New project" dialog. Creating a project (or a group) has a
 * required step "Where do the files live?":
 *   - Create new folder (default) — named after the project, inside the
 *     group's Drive folder (picked once in the Google Picker when Kogno may
 *     not write there yet), or in My Drive for a top-level project;
 *   - Choose an existing folder — the Google Picker;
 *   - No folder — explicitly.
 * Kogno links the folder to the project and writes `.kogno.json` into it.
 *
 * Inline "Create project “X”" buttons (task / note pickers) call
 * `openNewProjectDialog({ name, parentId })`; the dialog is mounted once in
 * the app shell (<NewProjectDialogHost />) and resolves with the project.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { FolderPlus, FolderSearch, FolderX, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { startGoogleConsent } from "@/app/actions/google-consent"
import { pickDriveFolders } from "@/lib/drive-picker"
import { projectOptionsResource, useProjects } from "@/hooks/use-projects"
import { toast } from "@/components/toaster"
import { cn } from "@/lib/utils"

export type FolderMode = "new" | "existing" | "none"

export interface CreatedProject {
  id: string
  name: string
  slug: string
  parentId: string | null
  folder?: { mode: FolderMode; url?: string; name?: string | null; kognoFile?: string; warning?: string }
  [key: string]: unknown
}

interface Suggestion { folderName: string; inside: string; parentFolderId: string | null; needsParent: boolean }

type Blocker = { kind: "scope" } | { kind: "parent"; message: string } | { kind: "error"; message: string } | null

export function NewProjectDialog({
  open, onClose, initialName = "", initialParentId = null, kind = "project",
}: {
  open: boolean
  onClose: (project: CreatedProject | null) => void
  initialName?: string
  initialParentId?: string | null
  kind?: "project" | "group"
}) {
  const projects = useProjects()
  const groups = projects.filter((p) => !p.parentId)
  const [name, setName] = useState(initialName)
  const [parentId, setParentId] = useState<string>(initialParentId ?? "")
  const [mode, setMode] = useState<FolderMode>("new")
  const [existing, setExisting] = useState<{ id: string; name: string; url: string } | null>(null)
  const [parentFolder, setParentFolder] = useState<{ id: string; name: string } | null>(null)
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [blocker, setBlocker] = useState<Blocker>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setName(initialName)
    setParentId(initialParentId ?? "")
    setMode("new")
    setExisting(null)
    setParentFolder(null)
    setBlocker(null)
  }, [open, initialName, initialParentId])

  const groupId = kind === "group" ? "" : parentId
  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      const q = new URLSearchParams({ name: name.trim() || "Project", ...(groupId && { parentId: groupId }) })
      fetch(`/api/projects/folder-suggestion?${q}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setSuggestion(d))
        .catch(() => {})
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [open, name, groupId])

  const pick = async (title: string) => {
    try {
      const [f] = await pickDriveFolders({ multiple: false, title })
      return f ?? null
    } catch {
      setBlocker({ kind: "scope" })
      return null
    }
  }

  const chooseExisting = async () => {
    const f = await pick("Choose the project's folder")
    if (f) { setExisting(f); setMode("existing"); setBlocker(null) }
  }

  const chooseParent = async () => {
    const f = await pick("Where should the new folder go?")
    if (f) { setParentFolder({ id: f.id, name: f.name }); setBlocker(null) }
    return f
  }

  const submit = useCallback(async (override?: { parentFolderId: string }) => {
    if (!name.trim() || savingRef.current) return
    if (mode === "existing" && !existing) { setBlocker({ kind: "error", message: "Pick the folder in Google Drive first." }); return }
    savingRef.current = true
    setSaving(true)
    setBlocker(null)
    try {
      const parentFolderId = override?.parentFolderId ?? parentFolder?.id ?? null
      const folder =
        mode === "none" ? { mode: "none" }
          : mode === "existing" ? { mode: "existing", folderId: existing!.id, url: existing!.url, name: existing!.name, picked: true }
            : { mode: "new", ...(parentFolderId && { parentFolderId }) }
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), ...(groupId && { parentId: groupId }), folder }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (data.code === "scope_missing") setBlocker({ kind: "scope" })
        else if (data.code === "not_accessible") setBlocker({ kind: "parent", message: data.error ?? "Kogno can't create the folder there yet." })
        else setBlocker({ kind: "error", message: data.error ?? `Couldn't create the project (${res.status}).` })
        return
      }
      projectOptionsResource.invalidate()
      if (data.folder?.warning) toast({ message: data.folder.warning, durationMs: 9000 })
      onClose(data as CreatedProject)
    } catch {
      setBlocker({ kind: "error", message: "Couldn't create the project. Check your connection and try again." })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [name, mode, existing, parentFolder, groupId, onClose])

  const connectDrive = async () => {
    const r = await startGoogleConsent("drive", window.location.pathname + window.location.search)
    if ("url" in r) window.location.assign(r.url)
  }

  const where = parentFolder ? parentFolder.name : suggestion?.inside ?? "…"
  const needsParent = mode === "new" && !parentFolder && !!suggestion?.needsParent
  const title = kind === "group" ? "New group" : "New project"

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !saving) onClose(null) }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {kind === "group" ? "A group holds related projects (its sub-projects)." : "Every project starts linked to where its files live."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-project-name">Name</Label>
            <Input id="new-project-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "group" ? "Group name..." : "Project name..."} autoFocus />
          </div>
          {kind === "project" && groups.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="new-project-group">Group (optional)</Label>
              <select
                id="new-project-group"
                value={parentId}
                onChange={(e) => { setParentId(e.target.value); setParentFolder(null) }}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="">None (top-level project)</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
          )}

          <fieldset className="space-y-2" aria-label="Where do the files live?">
            <legend className="text-sm font-medium">Where do the files live?</legend>
            <FolderOption
              checked={mode === "new"} onSelect={() => setMode("new")} icon={FolderPlus}
              title="Create new folder" testId="folder-new"
              detail={<>“{suggestion?.folderName ?? (name.trim() || "Project")}” inside <span className="font-medium">{where}</span>{mode === "new" && <> · <button type="button" className="text-primary hover:underline" onClick={chooseParent}>Change…</button></>}</>}
            />
            <FolderOption
              checked={mode === "existing"} onSelect={chooseExisting} icon={FolderSearch}
              title="Choose an existing folder" testId="folder-existing"
              detail={existing ? <>Picked: <span className="font-medium">{existing.name}</span></> : "Pick it in Google Drive"}
            />
            <FolderOption
              checked={mode === "none"} onSelect={() => setMode("none")} icon={FolderX}
              title="No folder" testId="folder-none"
              detail="For loose tasks. You can link a folder later."
            />
          </fieldset>

          {needsParent && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              The group has no Drive folder yet. Kogno will ask you to pick where to create this one (the group keeps it).
            </p>
          )}
          {blocker?.kind === "scope" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              <span className="flex-1">Kogno needs permission to create folders in your Google Drive.</span>
              <Button type="button" size="sm" variant="outline" className="h-6 text-xs" onClick={connectDrive}>Connect Google Drive</Button>
            </div>
          )}
          {blocker?.kind === "parent" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              <span className="flex-1">{blocker.message}</span>
              <Button type="button" size="sm" variant="outline" className="h-6 text-xs" onClick={async () => { const f = await chooseParent(); if (f) submit({ parentFolderId: f.id }) }}>
                Pick the folder
              </Button>
            </div>
          )}
          {blocker?.kind === "error" && <p className="text-xs text-destructive" role="alert">{blocker.message}</p>}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onClose(null)} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || saving}>
              {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Create
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FolderOption({ checked, onSelect, icon: Icon, title, detail, testId }: {
  checked: boolean; onSelect: () => void; icon: typeof FolderPlus; title: string; detail: React.ReactNode; testId: string
}) {
  return (
    <div
      role="radio"
      aria-checked={checked}
      tabIndex={0}
      data-testid={testId}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); onSelect() } }}
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-sm transition-colors",
        checked ? "border-[var(--brand)] bg-[var(--brand)]/5" : "hover:bg-accent/50",
      )}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", checked ? "text-[var(--brand)]" : "text-muted-foreground")} />
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  )
}

// ─── Host: one dialog for every inline "Create project" ───────────

const OPEN_EVENT = "kogno:new-project"
type OpenRequest = { name?: string; parentId?: string | null; kind?: "project" | "group"; resolve: (p: CreatedProject | null) => void }

/** Opens the New project dialog (mounted in the app shell); resolves with the project, or null when cancelled. */
export function openNewProjectDialog(opts: { name?: string; parentId?: string | null; kind?: "project" | "group" } = {}): Promise<CreatedProject | null> {
  if (typeof window === "undefined") return Promise.resolve(null)
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent<OpenRequest>(OPEN_EVENT, { detail: { ...opts, resolve } }))
  })
}

export function NewProjectDialogHost() {
  const [req, setReq] = useState<OpenRequest | null>(null)
  useEffect(() => {
    const onOpen = (e: Event) => {
      const next = (e as CustomEvent<OpenRequest>).detail
      setReq((prev) => { prev?.resolve(null); return next })
    }
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])
  return (
    <NewProjectDialog
      open={!!req}
      initialName={req?.name ?? ""}
      initialParentId={req?.parentId ?? null}
      kind={req?.kind ?? "project"}
      onClose={(p) => { req?.resolve(p); setReq(null) }}
    />
  )
}
