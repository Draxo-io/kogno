"use client"

import { useMemo, useRef, useState } from "react"
import { Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  CATEGORY_LABEL, KIND_LABEL, MILESTONE_CATEGORIES, formatMilestoneDate, parseQuickMilestone, type MilestoneCategory,
} from "@/lib/milestones"
import { CATEGORY_COLOR, localToday } from "./milestone-types"

/**
 * The one-line quick add (TML-01): "Started Metformin 10 mg — Mar 2024".
 * What it understood shows as chips while typing; the area can be changed
 * with one tap. Enter saves. No form.
 */
export function MilestoneQuickAdd({
  onSaved, lineId, placeholder, autoFocus, initialText = "", evidence, projectId, compact, categories = MILESTONE_CATEGORIES,
}: {
  onSaved: (confirmation: string) => void
  /** Adds to this line (a dose change, the end). */
  lineId?: string
  placeholder?: string
  autoFocus?: boolean
  initialText?: string
  evidence?: { type: "NOTE"; ref: string }
  /** Files the milestone under this project (a note's milestones box). */
  projectId?: string
  compact?: boolean
  /** The areas offered (Health is left out when the instance turns it off). */
  categories?: readonly MilestoneCategory[]
}) {
  const [text, setText] = useState(initialText)
  const [category, setCategory] = useState<MilestoneCategory | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savingRef = useRef(false)

  const parsed = useMemo(() => parseQuickMilestone(text, localToday()), [text])
  const shownCategory = category ?? parsed?.category ?? "OTHER"

  const save = async () => {
    if (savingRef.current || !parsed) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/milestones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          today: localToday(),
          ...(category && { category }),
          ...(lineId && { lineId }),
          ...(evidence && { evidence }),
          ...(projectId && { projectId }),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Couldn't save the milestone.")
        return
      }
      setText("")
      setCategory(null)
      onSaved(data.confirmation ?? "Milestone saved.")
    } catch {
      setError("Couldn't save the milestone. Check your connection.")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className={cn("space-y-2", compact ? "" : "rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-3 shadow-[var(--card-shadow)]")}>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input
          aria-label="New milestone"
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder ?? "Started Metformin 10 mg — Mar 2024"}
          className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
        />
        <Button type="submit" size="lg" disabled={!parsed || saving} aria-label="Save milestone">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          <span className="hidden sm:inline">Save</span>
        </Button>
      </form>

      {parsed && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid="quick-add-preview">
          {!lineId && (
            <label className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-white" style={{ background: CATEGORY_COLOR[shownCategory] }}>
              <span className="sr-only">Area</span>
              <select
                aria-label="Area"
                value={shownCategory}
                onChange={(e) => setCategory(e.target.value as MilestoneCategory)}
                className="cursor-pointer appearance-none bg-transparent font-semibold text-white outline-none"
              >
                {categories.map((c) => (
                  <option key={c} value={c} className="text-black">{CATEGORY_LABEL[c]}</option>
                ))}
              </select>
            </label>
          )}
          <Chip>{KIND_LABEL[parsed.kind]}</Chip>
          {parsed.lineTitle && parsed.kind !== "SINGLE" && <Chip>{parsed.lineTitle}</Chip>}
          {parsed.dose && <Chip>{parsed.dose}</Chip>}
          <Chip muted={!parsed.dateFound}>{parsed.dateFound ? formatMilestoneDate(parsed.date, parsed.precision) : "Today"}</Chip>
          {shownCategory === "HEALTH" && <span className="text-[var(--ink-faint)]">Health stays restricted</span>}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
    </div>
  )
}

function Chip({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span className={cn("rounded-full bg-[var(--chip-bg)] px-2 py-0.5 font-medium", muted ? "text-[var(--ink-faint)]" : "text-[var(--ink-soft)]")}>
      {children}
    </span>
  )
}
