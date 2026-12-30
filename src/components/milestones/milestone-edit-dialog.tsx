"use client"

import { useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  CATEGORY_LABEL, EVIDENCE_TYPES, KIND_LABEL, MILESTONE_CATEGORIES, MILESTONE_KINDS, formatMilestoneDate, parseFuzzyDate, type MilestoneCategory,
} from "@/lib/milestones"
import { EVIDENCE_LABEL, localToday, type MilestoneItem } from "./milestone-types"

const selectCls = "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-base outline-none focus-visible:border-ring md:text-sm"

/** Editing one milestone (the quick add covers creating). The date takes "Mar 2024", "2024", "15/03/2024"… */
export function MilestoneEditDialog({ milestone, onClose, onSaved, categories = MILESTONE_CATEGORIES }: {
  milestone: MilestoneItem | null; onClose: () => void; onSaved: (msg: string) => void; categories?: readonly MilestoneCategory[]
}) {
  const [title, setTitle] = useState("")
  const [date, setDate] = useState("")
  const [category, setCategory] = useState("OTHER")
  const [kind, setKind] = useState("SINGLE")
  const [dose, setDose] = useState("")
  const [details, setDetails] = useState("")
  const [evType, setEvType] = useState("")
  const [evRef, setEvRef] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  useEffect(() => {
    if (!milestone) return
    setTitle(milestone.title)
    setDate(formatMilestoneDate(milestone.date, milestone.datePrecision))
    setCategory(milestone.category)
    setKind(milestone.kind)
    setDose(milestone.dose ?? "")
    setDetails(milestone.details ?? "")
    setEvType(milestone.evidence?.type ?? "")
    setEvRef(milestone.evidence?.ref ?? "")
    setError(null)
  }, [milestone])

  const parsedDate = date.trim() ? parseFuzzyDate(date, localToday()) : null

  const save = async () => {
    if (!milestone || savingRef.current) return
    if (!parsedDate) {
      setError("Write the date as 2024-03-15, Mar 2024 or 2024.")
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      const res = await fetch(`/api/milestones/${milestone.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, date, category, kind, dose: dose || null, details: details || null, today: localToday(),
          evidence: evRef.trim() ? { type: evType || undefined, ref: evRef.trim() } : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Couldn't save.")
        return
      }
      onSaved(data.confirmation ?? "Milestone updated.")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!milestone} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit milestone</DialogTitle>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <div className="grid gap-1">
            <Label htmlFor="ms-title">Title</Label>
            <Input id="ms-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="ms-date">Date</Label>
              <Input id="ms-date" value={date} onChange={(e) => setDate(e.target.value)} placeholder="Mar 2024" />
              <span className="text-[11px] text-[var(--ink-muted)]">{parsedDate ? formatMilestoneDate(parsedDate.date, parsedDate.precision, "long") : "Not a date yet"}</span>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="ms-dose">Dose</Label>
              <Input id="ms-dose" value={dose} onChange={(e) => setDose(e.target.value)} placeholder="10 mg" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="ms-cat">Area</Label>
              <select id="ms-cat" className={selectCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="ms-kind">Kind</Label>
              <select id="ms-kind" className={selectCls} value={kind} onChange={(e) => setKind(e.target.value)}>
                {MILESTONE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="ms-details">Details</Label>
            <textarea id="ms-details" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} className="w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none focus-visible:border-ring md:text-sm" />
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <div className="grid gap-1">
              <Label htmlFor="ms-evtype">Evidence</Label>
              <select id="ms-evtype" className={selectCls} value={evType} onChange={(e) => setEvType(e.target.value)}>
                <option value="">Link</option>
                {EVIDENCE_TYPES.map((t) => <option key={t} value={t}>{EVIDENCE_LABEL[t]}</option>)}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="ms-evref" className="invisible">Reference</Label>
              <Input id="ms-evref" value={evRef} onChange={(e) => setEvRef(e.target.value)} placeholder="Drive link, note id or Gmail message id" />
            </div>
          </div>
          {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving || !title.trim()}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
