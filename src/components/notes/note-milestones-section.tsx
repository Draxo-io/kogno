"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ChevronDown, ChevronUp, Milestone as MilestoneIcon, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardHeader, CardTitle, CardContent, CardAction } from "@/components/ui/card"
import { toast } from "@/components/toaster"
import { MilestoneQuickAdd } from "@/components/milestones/milestone-quick-add"
import type { MilestoneItem } from "@/components/milestones/milestone-types"
import { CATEGORY_LABEL, formatMilestoneDate } from "@/lib/milestones"

/**
 * Milestones box on a note: the milestones of the note's projects (and any
 * recorded from this note), newest first, with a shortcut to add one. It
 * replaces the "Save as milestone?" guess, which was rarely right. Sits last
 * in the column — the least used of the side boxes.
 */
export function NoteMilestonesSection({
  noteId,
  noteProjects,
}: {
  noteId: string
  noteProjects: { projectId: string; project: { id: string; name: string } }[]
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [adding, setAdding] = useState(false)
  const [items, setItems] = useState<MilestoneItem[] | null>(null)
  const projectIds = noteProjects.map((p) => p.projectId)
  const key = projectIds.join(",")

  const load = useCallback(async () => {
    const params = new URLSearchParams({ noteId, ...(key && { projectIds: key }) })
    try {
      const res = await fetch(`/api/milestones?${params}`)
      const data = res.ok ? await res.json() : null
      setItems(data?.milestones ?? [])
    } catch {
      setItems([])
    }
  }, [noteId, key])

  useEffect(() => { load() }, [load])

  // Newest first; the list API returns oldest first.
  const list = [...(items ?? [])].reverse()
  const shown = list.slice(0, 8)

  return (
    <Card size="sm" className="border-dashed">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <MilestoneIcon className="h-3.5 w-3.5" /> Milestones
          {list.length > 0 && <span className="font-normal">{list.length}</span>}
        </CardTitle>
        <CardAction className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="New milestone" title="New milestone"
            onClick={() => { setCollapsed(false); setAdding((v) => !v) }}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={collapsed ? "Expand" : "Collapse"} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </Button>
        </CardAction>
      </CardHeader>
      {!collapsed && (
        <CardContent className="space-y-2">
          {adding && (
            <MilestoneQuickAdd
              compact
              autoFocus
              placeholder="Launched v2 — Oct 2026"
              evidence={{ type: "NOTE", ref: noteId }}
              projectId={projectIds[0]}
              onSaved={(confirmation) => {
                toast({ message: confirmation })
                setAdding(false)
                load()
              }}
            />
          )}
          {items === null ? (
            <p className="py-1 text-xs text-muted-foreground">Loading...</p>
          ) : shown.length === 0 ? (
            !adding && (
              <p className="py-1 text-xs text-muted-foreground">
                {projectIds.length ? "No milestones for this project yet." : "No milestones from this note."}{" "}
                <button type="button" className="text-primary hover:underline" onClick={() => setAdding(true)}>Add one</button>
              </p>
            )
          ) : (
            <ul className="space-y-1">
              {shown.map((m) => (
                <li key={m.id} className="flex items-baseline gap-2 rounded-md border px-2.5 py-1.5 text-xs">
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{formatMilestoneDate(m.date, m.datePrecision)}</span>
                  <span className="min-w-0 flex-1 truncate" title={m.details ?? m.title}>{m.title}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{CATEGORY_LABEL[m.category]}</span>
                </li>
              ))}
            </ul>
          )}
          {list.length > 0 && (
            <Link href="/milestones" className="block pt-0.5 text-[11px] text-muted-foreground hover:text-foreground">
              {list.length > shown.length ? `See all ${list.length} in Milestones →` : "Open Milestones →"}
            </Link>
          )}
        </CardContent>
      )}
    </Card>
  )
}
