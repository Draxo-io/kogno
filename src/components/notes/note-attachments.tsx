"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ExternalLink, FileSpreadsheet, FileText, Loader2, Paperclip, Plus, Presentation, Search, X, File as FileIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { startGoogleConsent } from "@/app/actions/google-consent"
import { attachmentKind, attachmentLabel, parseDriveLink } from "@/lib/drive-links"
import { cn } from "@/lib/utils"
import { toast } from "@/components/toaster"

/**
 * NOT-18 — "Documents": Google Drive files attached to the note. "+ Attach
 * from Drive" searches Drive inside Kogno (several at once; before typing,
 * files of the project's other notes and recent ones), or paste a Drive
 * link. Invite attachments arrive on their own. ↗ opens in Drive; ✕ removes
 * the attachment from the note without touching Drive.
 */

export interface AttachmentView {
  id: string
  driveFileId: string
  name: string
  mimeType: string
  webViewLink: string
  modifiedTime: string | null
  sizeBytes: number | null
  source: string
}

interface DriveFile { id: string; name: string; mimeType: string; webViewLink?: string; modifiedTime?: string | null }

const JSON_HEADERS = { "Content-Type": "application/json" }

function KindIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  const kind = attachmentKind(mimeType)
  const Icon = kind === "doc" ? FileText : kind === "sheet" ? FileSpreadsheet : kind === "slides" ? Presentation : FileIcon
  const tone = kind === "doc" ? "text-blue-600" : kind === "sheet" ? "text-emerald-600" : kind === "slides" ? "text-amber-600" : kind === "pdf" ? "text-red-600" : "text-muted-foreground"
  return <Icon className={cn("h-4 w-4 shrink-0", tone, className)} />
}

function ago(iso: string | null | undefined): string {
  if (!iso) return ""
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days <= 0) return "changed today"
  if (days === 1) return "changed yesterday"
  if (days < 30) return `changed ${days} days ago`
  return `changed ${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
}

export function NoteAttachments({ noteId, initial }: { noteId: string; initial?: AttachmentView[] }) {
  const [items, setItems] = useState<AttachmentView[]>(initial ?? [])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [link, setLink] = useState("")
  const [linkError, setLinkError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [needsDrive, setNeedsDrive] = useState(false)

  const reload = useCallback(async () => {
    const res = await fetch(`/api/notes/${noteId}/attachments`)
    if (res.ok) setItems(await res.json())
  }, [noteId])

  useEffect(() => { if (!initial) reload() }, [initial, reload])

  const handleError = async (res: Response) => {
    const data = await res.json().catch(() => ({}))
    if (data.code === "scope_missing" || data.code === "no_token") setNeedsDrive(true)
    return data.error as string | undefined
  }

  const addLink = async () => {
    const value = link.trim()
    if (!value) return
    if (!parseDriveLink(value)) {
      setLinkError("That isn't a Google Drive link")
      return
    }
    setAdding(true)
    setLinkError(null)
    try {
      const res = await fetch(`/api/notes/${noteId}/attachments`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ url: value }) })
      if (!res.ok) {
        setLinkError((await handleError(res)) ?? "Couldn't attach it")
        return
      }
      setLink("")
      reload()
    } finally {
      setAdding(false)
    }
  }

  const remove = async (a: AttachmentView) => {
    setItems((prev) => prev.filter((x) => x.id !== a.id))
    await fetch(`/api/notes/${noteId}/attachments/${a.id}`, { method: "DELETE" })
    toast({
      message: `Removed “${a.name}” from the note`,
      actions: [{ label: "Undo", onClick: async () => {
        await fetch(`/api/notes/${noteId}/attachments`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ driveFileId: a.driveFileId }) })
        reload()
      } }],
    })
  }

  const connectDrive = async () => {
    const result = await startGoogleConsent("drive", window.location.pathname + window.location.search)
    if ("url" in result) window.location.assign(result.url)
  }

  return (
    <section id="section-documents" className="scroll-mt-14 space-y-2" data-testid="note-attachments">
      <div className="flex items-center gap-2">
        <Paperclip className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Documents</h3>
        <Button size="sm" variant="ghost" className="ml-auto h-7 gap-1 text-xs" onClick={() => setPickerOpen(true)}>
          <Plus className="h-3 w-3" /> Attach from Drive
        </Button>
      </div>

      {needsDrive && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <span className="flex-1">Kogno can&apos;t read your Google Drive yet.</span>
          <Button size="sm" variant="outline" className="h-6 text-xs" onClick={connectDrive}>Connect Google Drive</Button>
        </div>
      )}

      {items.length > 0 && (
        <ul className="space-y-1">
          {items.map((a) => (
            <li key={a.id} className="group flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-sm">
              <KindIcon mimeType={a.mimeType} />
              <div className="min-w-0 flex-1">
                <p className="truncate">{a.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {attachmentLabel(a.mimeType)}
                  {a.modifiedTime && ` · ${ago(a.modifiedTime)}`}
                  {a.source === "calendar" && " · from the calendar invite"}
                </p>
              </div>
              <a href={a.webViewLink} target="_blank" rel="noopener noreferrer" title="Open in Drive" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button type="button" title="Remove from the note" onClick={() => remove(a)} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-1.5">
        <Input value={link} onChange={(e) => { setLink(e.target.value); setLinkError(null) }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLink() } }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text")
            if (parseDriveLink(pasted)) setTimeout(() => addLink(), 0)
          }}
          placeholder="…or paste a Google Drive link" className="h-8 text-sm" />
        {link.trim() && (
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={adding} onClick={addLink}>
            {adding ? <Loader2 className="h-3 w-3 animate-spin" /> : "Attach"}
          </Button>
        )}
      </div>
      {linkError && <p className="text-xs text-destructive">{linkError}</p>}

      <DrivePicker
        open={pickerOpen}
        noteId={noteId}
        attachedIds={new Set(items.map((i) => i.driveFileId))}
        onClose={() => setPickerOpen(false)}
        onNeedsDrive={() => { setNeedsDrive(true); setPickerOpen(false) }}
        onAttached={() => { setPickerOpen(false); reload() }}
      />
    </section>
  )
}

function DrivePicker({
  open, noteId, attachedIds, onClose, onAttached, onNeedsDrive,
}: {
  open: boolean
  noteId: string
  attachedIds: Set<string>
  onClose: () => void
  onAttached: () => void
  onNeedsDrive: () => void
}) {
  const [q, setQ] = useState("")
  const [loading, setLoading] = useState(false)
  const [fromProject, setFromProject] = useState<DriveFile[]>([])
  const [files, setFiles] = useState<DriveFile[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setSelected(new Set())
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const res = await fetch(`/api/drive/search?noteId=${encodeURIComponent(noteId)}&q=${encodeURIComponent(q)}`)
        if (res.status === 403) return onNeedsDrive()
        if (!res.ok) return
        const data = await res.json()
        setFromProject(data.fromProject ?? [])
        setFiles(data.files ?? [])
      } finally {
        setLoading(false)
      }
    }, q ? 300 : 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, q, noteId])

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const attach = async () => {
    if (savingRef.current || selected.size === 0) return
    savingRef.current = true
    setSaving(true)
    try {
      const res = await fetch(`/api/notes/${noteId}/attachments`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ driveFileIds: [...selected] }) })
      if (res.ok) onAttached()
      else toast({ message: "Couldn't attach the files." })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const row = (f: DriveFile) => {
    const already = attachedIds.has(f.id)
    return (
      <label key={f.id} className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent", already && "opacity-50")}>
        <input type="checkbox" disabled={already} checked={already || selected.has(f.id)} onChange={() => toggle(f.id)} />
        <KindIcon mimeType={f.mimeType} />
        <span className="min-w-0 flex-1 truncate">{f.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{ago(f.modifiedTime)}</span>
      </label>
    )
  }

  const projectIds = new Set(fromProject.map((f) => f.id))
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Attach from Drive</DialogTitle></DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your Drive…" className="pl-8" />
        </div>
        <div className="max-h-80 space-y-3 overflow-y-auto">
          {loading && <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>}
          {!loading && fromProject.length > 0 && (
            <div>
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">In this project&apos;s notes</p>
              {fromProject.map(row)}
            </div>
          )}
          {!loading && files.length > 0 && (
            <div>
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{q ? "Results" : "Recent"}</p>
              {files.filter((f) => !projectIds.has(f.id)).map(row)}
            </div>
          )}
          {!loading && files.length === 0 && fromProject.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No files found.</p>}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{selected.size} selected</span>
          <Button disabled={saving || selected.size === 0} onClick={attach}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Attach"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
