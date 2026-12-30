"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useRouter } from "next/navigation"
import {
  ArrowLeft,
  Search,
  Eye,
  PenLine,
  Archive,
  Bot,
  FileText,
  CheckSquare,
  FolderOpen,
  Users,
  Repeat,
  Loader2,
  X,
  ChevronDown,
  Undo2,
  ExternalLink,
} from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogPortal, DialogOverlay, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

// ─── Types ────────────────────────────────────────────────

interface AuditEntry {
  id: string
  tool: string
  action: "read" | "write" | "archive"
  params: Record<string, unknown> | null
  resultSummary: string | null
  entityType: string | null
  entityId: string | null
  createdAt: string
  notePreview?: { title: string; bodyMd: string | null }
  /** SET-01: the page of what was touched, and what "Undo" would do. */
  href?: string | null
  undo?: "archive_created" | "restore_archived" | null
  undoneAt?: string | null
}

// ─── Constants ────────────────────────────────────────────

const ACTION_CONFIG = {
  read: { label: "Read", icon: Eye, color: "bg-blue-50 text-blue-700 border-blue-200" },
  write: { label: "Write", icon: PenLine, color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  archive: { label: "Archive", icon: Archive, color: "bg-amber-50 text-amber-700 border-amber-200" },
} as const

const ENTITY_ICONS: Record<string, typeof FileText> = {
  note: FileText,
  task: CheckSquare,
  project: FolderOpen,
  person: Users,
  routine: Repeat,
}

function toolDisplayName(tool: string): string {
  return tool
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatTime(dateStr: string): string {
  const d = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  const diffHrs = Math.floor(diffMs / 3600000)

  if (diffMin < 1) return "Just now"
  if (diffMin < 60) return `${diffMin}m ago`
  if (diffHrs < 24) return `${diffHrs}h ago`

  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)

  if (d.toDateString() === today.toDateString()) return "Today"
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday"
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "long" })
}

function formatParams(params: Record<string, unknown> | null): string {
  if (!params) return ""
  const parts: string[] = []
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue
    const val = typeof v === "string" ? v : JSON.stringify(v)
    parts.push(`${k}: ${val.length > 60 ? val.slice(0, 60) + "…" : val}`)
  }
  return parts.join(" · ")
}

// ─── Note Preview Modal ──────────────────────────────────

function NotePreviewModal({
  open,
  onClose,
  note,
}: {
  open: boolean
  onClose: () => void
  note: { title: string; bodyMd: string | null } | null
}) {
  if (!note) return null

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPortal>
        <DialogOverlay />
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-violet-500" />
              {note.title}
            </DialogTitle>
          </DialogHeader>
          <div className="mt-4 prose prose-sm max-w-none">
            {note.bodyMd ? (
              <pre className="whitespace-pre-wrap font-sans text-sm text-foreground leading-relaxed bg-muted/30 rounded-lg p-4">
                {note.bodyMd}
              </pre>
            ) : (
              <p className="text-muted-foreground italic">No content</p>
            )}
          </div>
        </DialogContent>
      </DialogPortal>
    </Dialog>
  )
}

// ─── Audit Entry Row ─────────────────────────────────────

function AuditRow({ entry, onPreviewNote, onUndo }: { entry: AuditEntry; onPreviewNote: (note: AuditEntry["notePreview"]) => void; onUndo?: (entry: AuditEntry) => Promise<void> }) {
  const [undoing, setUndoing] = useState(false)
  const actionCfg = ACTION_CONFIG[entry.action]
  const ActionIcon = actionCfg.icon
  const EntityIcon = entry.entityType ? ENTITY_ICONS[entry.entityType] ?? Bot : Bot
  const paramsStr = formatParams(entry.params)

  return (
    <div className="flex items-start gap-3 px-4 py-3 hover:bg-muted/30 transition-colors group">
      {/* Action icon */}
      <div className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border", actionCfg.color)}>
        <ActionIcon className="h-3.5 w-3.5" />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-foreground">
            {toolDisplayName(entry.tool)}
          </span>
          {entry.entityType && (
            <Badge variant="outline" className="h-5 text-[10px] gap-1 font-normal">
              <EntityIcon className="h-3 w-3" />
              {entry.entityType}
            </Badge>
          )}
          {entry.resultSummary && (
            <span className="text-xs text-muted-foreground">{entry.resultSummary}</span>
          )}
        </div>
        {paramsStr && (
          <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[500px]">
            {paramsStr}
          </p>
        )}
        {/* Note preview link */}
        {entry.notePreview && (
          <button
            type="button"
            onClick={() => onPreviewNote(entry.notePreview)}
            className="mt-1 flex items-center gap-1.5 text-xs text-violet-600 hover:text-violet-800 hover:underline cursor-pointer"
          >
            <FileText className="h-3 w-3" />
            {entry.notePreview.title}
          </button>
        )}
      </div>

      {/* Open · Undo · time */}
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-[11px] text-muted-foreground mt-0.5">{formatTime(entry.createdAt)}</span>
        <div className="flex items-center gap-1">
          {entry.href && !entry.undoneAt && (
            <Link href={entry.href} className="flex items-center gap-0.5 rounded px-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Open what was touched">
              <ExternalLink className="h-3 w-3" /> Open
            </Link>
          )}
          {entry.undoneAt ? (
            <span className="text-[11px] text-muted-foreground">Undone</span>
          ) : entry.undo && onUndo ? (
            <button
              type="button"
              disabled={undoing}
              onClick={async () => { if (undoing) return; setUndoing(true); try { await onUndo(entry) } finally { setUndoing(false) } }}
              title={entry.undo === "archive_created" ? "Archive what the agent created" : "Restore what the agent archived"}
              className="flex items-center gap-0.5 rounded px-1 text-[11px] text-primary hover:bg-accent disabled:opacity-50"
            >
              {undoing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />} Undo
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

// ─── Main View ───────────────────────────────────────────

type ActivityFilter = "all" | "changes" | "read" | "write" | "archive"

/**
 * What the MCP agents read and wrote. Settings → AI & MCP (SET-01) shows it
 * `embedded`, starting on "Only changes", with Open and Undo on each row. AI
 * costs are not shown (decided: too partial to be useful).
 */
export function AIActivityView({ embedded = false }: { embedded?: boolean } = {}) {
  const router = useRouter()
  const [logs, setLogs] = useState<AuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [filter, setFilter] = useState<ActivityFilter>(embedded ? "changes" : "all")
  const [previewNote, setPreviewNote] = useState<AuditEntry["notePreview"] | null>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  const fetchLogs = useCallback(
    async (cursor?: string) => {
      const params = new URLSearchParams()
      if (filter !== "all") params.set("action", filter)
      params.set("limit", "50")
      if (cursor) params.set("cursor", cursor)

      const res = await fetch(`/api/audit-log?${params}`)
      if (!res.ok) return
      const data = await res.json()
      return data as { logs: AuditEntry[]; nextCursor: string | null }
    },
    [filter]
  )

  // Initial load + filter changes
  useEffect(() => {
    setLoading(true)
    fetchLogs().then((data) => {
      if (data) {
        setLogs(data.logs)
        setNextCursor(data.nextCursor)
      }
      setLoading(false)
    })
  }, [fetchLogs])

  // Infinite scroll
  useEffect(() => {
    if (!sentinelRef.current || !nextCursor) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && nextCursor && !loadingMore) {
          setLoadingMore(true)
          fetchLogs(nextCursor).then((data) => {
            if (data) {
              setLogs((prev) => [...prev, ...data.logs])
              setNextCursor(data.nextCursor)
            }
            setLoadingMore(false)
          })
        }
      },
      { threshold: 0.1 }
    )
    observer.observe(sentinelRef.current)
    return () => observer.disconnect()
  }, [nextCursor, loadingMore, fetchLogs])

  const undo = async (entry: AuditEntry) => {
    const res = await fetch(`/api/audit-log/${entry.id}/undo`, { method: "POST" })
    const data = await res.json().catch(() => ({}))
    if (res.ok) setLogs((prev) => prev.map((l) => (l.id === entry.id ? { ...l, undoneAt: data.undoneAt ?? new Date().toISOString() } : l)))
    else alert(data.error ?? "Could not undo it")
  }

  // Group logs by date
  const grouped = logs.reduce<{ date: string; entries: AuditEntry[] }[]>((acc, entry) => {
    const dateKey = formatDate(entry.createdAt)
    const last = acc[acc.length - 1]
    if (last && last.date === dateKey) {
      last.entries.push(entry)
    } else {
      acc.push({ date: dateKey, entries: [entry] })
    }
    return acc
  }, [])

  // Stats
  const readCount = logs.filter((l) => l.action === "read").length
  const writeCount = logs.filter((l) => l.action === "write").length
  const archiveCount = logs.filter((l) => l.action === "archive").length

  return (
    <div className={embedded ? "flex flex-col rounded-lg border" : "flex h-full flex-col"}>
      {/* Header */}
      <div className={embedded ? "hidden" : "flex items-center gap-3 border-b px-4 py-3 md:px-6"}>
        <Button variant="ghost" size="sm" onClick={() => router.push("/tasks")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-violet-500" />
          <h1 className="text-lg font-semibold">AI Activity</h1>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
        {(["changes", "all", "read", "write", "archive"] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
            className="h-7 text-xs gap-1.5"
          >
            {f === "all" && <Bot className="h-3 w-3" />}
            {f === "read" && <Eye className="h-3 w-3" />}
            {f === "write" && <PenLine className="h-3 w-3" />}
            {f === "archive" && <Archive className="h-3 w-3" />}
            {f === "changes" && <PenLine className="h-3 w-3" />}
            {f === "all" ? "All" : f === "changes" ? "Only changes" : f.charAt(0).toUpperCase() + f.slice(1)}
            {f === "all" && <Badge variant="secondary" className="h-4 text-[10px] px-1">{logs.length}</Badge>}
            {f === "read" && <Badge variant="secondary" className="h-4 text-[10px] px-1">{readCount}</Badge>}
            {f === "write" && <Badge variant="secondary" className="h-4 text-[10px] px-1">{writeCount}</Badge>}
            {f === "archive" && <Badge variant="secondary" className="h-4 text-[10px] px-1">{archiveCount}</Badge>}
          </Button>
        ))}
      </div>

      {/* Content */}
      <div className={embedded ? "max-h-[70vh] overflow-y-auto" : "flex-1 overflow-y-auto"}>
        {loading ? (
          <div className="flex items-center justify-center p-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Loading activity...
          </div>
        ) : logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-muted-foreground gap-2">
            <Bot className="h-8 w-8 opacity-40" />
            <p className="text-sm">No AI activity recorded yet</p>
            <p className="text-xs">Activity will appear here when AI agents interact with your data via MCP.</p>
          </div>
        ) : (
          <div className="divide-y">
            {grouped.map((group) => (
              <div key={group.date}>
                <div className="sticky top-0 z-10 bg-muted/60 backdrop-blur px-4 py-1.5">
                  <span className="text-xs font-medium text-muted-foreground">{group.date}</span>
                </div>
                <div className="divide-y divide-border/50">
                  {group.entries.map((entry) => (
                    <AuditRow
                      key={entry.id}
                      entry={entry}
                      onPreviewNote={setPreviewNote}
                      onUndo={undo}
                    />
                  ))}
                </div>
              </div>
            ))}
            {/* Infinite scroll sentinel */}
            <div ref={sentinelRef} className="h-4" />
            {loadingMore && (
              <div className="flex items-center justify-center py-4 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Loading more...
              </div>
            )}
          </div>
        )}
      </div>

      {/* Note preview modal */}
      <NotePreviewModal
        open={!!previewNote}
        onClose={() => setPreviewNote(null)}
        note={previewNote ?? null}
      />
    </div>
  )
}
