"use client"

import { useRef, useState } from "react"
import {
  Box, ExternalLink, Folder, FolderGit2, Globe, Laptop, Link2, Loader2, Mail, MessageCircle, Plus, Server, Table2, X, Copy, Check,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { pickDriveFolders } from "@/lib/drive-picker"
import { detectResourceType, RESOURCE_META, RESOURCE_TYPES, resourceHref, type ResourceType } from "@/lib/project-resources"
import type { ProjectResourceRow } from "@/types/project"
import { cn } from "@/lib/utils"

type Result = Promise<{ ok: boolean; error?: string }>

const ICONS: Record<ResourceType, typeof Folder> = {
  DRIVE_FOLDER: Folder,
  CLOUD_FOLDER: Folder,
  GIT_REPO: FolderGit2,
  LOCAL_FOLDER: Laptop,
  URL: Globe,
  INFRA_SERVICE: Server,
  GRIST_DOC: Table2,
  GMAIL_LABEL: Mail,
  WHATSAPP_GROUP: MessageCircle,
}

/** "Google Drive" / "OneDrive" / the type's name, for the second line of a row. */
export function resourceKind(r: Pick<ProjectResourceRow, "type" | "url">): string {
  if (r.type === "DRIVE_FOLDER") return "Google Drive"
  if (r.type === "CLOUD_FOLDER") {
    const u = r.url ?? ""
    if (/onedrive|sharepoint|1drv/.test(u)) return "OneDrive"
    if (/dropbox/.test(u)) return "Dropbox"
    return "Cloud folder"
  }
  return RESOURCE_META[r.type].label
}

/** The row's title: its name (the folder's real name), never a bare URL when a name exists. */
export function resourceTitle(r: Pick<ProjectResourceRow, "type" | "label" | "url" | "value">): string {
  if (r.label) return r.label
  if (r.value) return r.value
  if (r.type === "DRIVE_FOLDER") return "Drive folder"
  try { return new URL(r.url ?? "").hostname } catch { return r.url ?? "Link" }
}

/**
 * PRJ-02 / UNI-02: "Folders & links". Drive folders (Google Picker) are the
 * default; any other folder or link can be pasted, its type guessed from the
 * link. Each row shows the name, ↗ opens it, ✕ removes it from Kogno.
 */
export function ProjectResourcesSection({ resources, readOnly, onAdd, onRemove }: {
  resources: ProjectResourceRow[]
  readOnly?: boolean
  onAdd: (data: { type?: string; url?: string; value?: string; label?: string; externalId?: string; pickedWithPicker?: boolean }) => Result
  onRemove: (id: string) => Result
}) {
  const folders = resources.filter((r) => RESOURCE_META[r.type].folder)
  const links = resources.filter((r) => !RESOURCE_META[r.type].folder)
  const [adding, setAdding] = useState(false)
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const addFromDrive = async () => {
    setPicking(true)
    setError(null)
    try {
      const picked = await pickDriveFolders()
      for (const f of picked) {
        const r = await onAdd({ type: "DRIVE_FOLDER", url: f.url, externalId: f.id, label: f.name, pickedWithPicker: true })
        if (!r.ok) { setError(r.error ?? "Could not add the folder"); break }
      }
    } catch (e) {
      setError(e instanceof Error && e.message === "no_token"
        ? "Google isn't connected. Connect Google Drive in Settings, or paste the folder link."
        : "Could not open Google Drive. Paste the folder link instead.")
    } finally {
      setPicking(false)
    }
  }

  return (
    <section data-testid="project-resources">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Folder className="h-4 w-4" />
          Folders &amp; links
        </h3>
        {!readOnly && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={addFromDrive} disabled={picking}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50">
              {picking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Drive folder
            </button>
            <button type="button" onClick={() => setAdding((v) => !v)}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              <Link2 className="h-3.5 w-3.5" /> Link
            </button>
          </div>
        )}
      </div>

      {adding && <AddResourceForm onCancel={() => setAdding(false)} onAdd={async (d) => { const r = await onAdd(d); if (r.ok) setAdding(false); return r }} />}

      {resources.length === 0 ? (
        !adding && <p className="text-xs text-muted-foreground">No folders or links yet.</p>
      ) : (
        <div className="space-y-3">
          {folders.length > 0 && <ResourceList rows={folders} readOnly={readOnly} onRemove={onRemove} onError={setError} />}
          {links.length > 0 && <ResourceList rows={links} readOnly={readOnly} onRemove={onRemove} onError={setError} />}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{error}</p>}
    </section>
  )
}

function ResourceList({ rows, readOnly, onRemove, onError }: { rows: ProjectResourceRow[]; readOnly?: boolean; onRemove: (id: string) => Result; onError: (e: string | null) => void }) {
  const removing = useRef<Set<string>>(new Set())
  const [copied, setCopied] = useState<string | null>(null)
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {rows.map((r) => {
        const Icon = ICONS[r.type] ?? Box
        const href = resourceHref(r)
        return (
          <li key={r.id} data-testid="project-resource" className="flex items-center gap-3 px-3 py-2">
            <Icon className={cn("h-4 w-4 shrink-0", r.type === "DRIVE_FOLDER" ? "text-[#1a73e8]" : "text-muted-foreground")} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{resourceTitle(r)}</div>
              <div className="truncate text-xs text-muted-foreground">
                {resourceKind(r)}{r.value && r.label && r.value !== r.label ? ` · ${r.value}` : ""}
              </div>
            </div>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${resourceTitle(r)}`} title="Open"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : r.value ? (
              <button type="button" aria-label={`Copy ${r.value}`} title="Copy"
                onClick={() => { navigator.clipboard?.writeText(r.value!).catch(() => {}); setCopied(r.id); setTimeout(() => setCopied(null), 1200) }}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                {copied === r.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            ) : null}
            {!readOnly && (
              <button type="button" aria-label={`Remove ${resourceTitle(r)}`} title="Remove from the project"
                onClick={async () => {
                  if (removing.current.has(r.id)) return
                  removing.current.add(r.id)
                  try { const res = await onRemove(r.id); onError(res.ok ? null : res.error ?? "Could not remove it") } finally { removing.current.delete(r.id) }
                }}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-[var(--danger)]">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function AddResourceForm({ onAdd, onCancel }: { onAdd: (d: { type?: string; url?: string; value?: string; label?: string }) => Result; onCancel: () => void }) {
  const [link, setLink] = useState("")
  const [label, setLabel] = useState("")
  const [type, setType] = useState<ResourceType | "">("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const guessed = link.trim() ? detectResourceType(link) : null
  const effective = (type || guessed || "URL") as ResourceType
  const isLink = /^https?:\/\//i.test(link.trim()) || /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(link.trim())

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!link.trim() || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const r = await onAdd({ type: effective, ...(isLink ? { url: link.trim() } : { value: link.trim() }), ...(label.trim() && { label: label.trim() }) })
      setError(r.ok ? null : r.error ?? "Could not add it")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="mb-3 space-y-2 rounded-lg border bg-muted/30 p-3" data-testid="add-resource-form">
      <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onCancel() }}
        placeholder={RESOURCE_META[effective].placeholder}
        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring" />
      <div className="flex flex-col gap-2 sm:flex-row">
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as ResourceType | "")}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm sm:w-56">
          <option value="">{guessed ? `${RESOURCE_META[guessed].label} (detected)` : "Type: detect from the link"}</option>
          {RESOURCE_TYPES.map((t) => <option key={t} value={t}>{RESOURCE_META[t].label}</option>)}
        </select>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name (optional)"
          className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring" />
      </div>
      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" disabled={!link.trim() || saving}>
          {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Add
        </Button>
      </div>
    </form>
  )
}
