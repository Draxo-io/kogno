"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Check, ChevronDown, Search } from "lucide-react"
import { cn, normalizeSearch } from "@/lib/utils"
import type { ProjectOption } from "@/hooks/use-projects"

type Row = { id: string; label: string; full: string; sub: boolean }

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt", { sensitivity: "base" })
const short = (name: string) => name.split(" › ").pop() ?? name

/** Projects A–Z, each followed by its sub-projects A–Z. A parent reads "· whole project". */
export function projectRows(projects: ProjectOption[]): Row[] {
  const rows: Row[] = []
  for (const p of projects.filter((x) => !x.parentId).sort(byName)) {
    const subs = projects.filter((c) => c.parentId === p.id).sort((a, b) => short(a.name).localeCompare(short(b.name), "pt", { sensitivity: "base" }))
    rows.push({ id: p.id, label: subs.length ? `${p.name} · whole project` : p.name, full: p.name, sub: false })
    for (const c of subs) rows.push({ id: c.id, label: short(c.name), full: `${p.name} › ${short(c.name)}`, sub: true })
  }
  return rows
}

/**
 * FOC-03: one project, picked from a list with search. Projects first, each
 * with its sub-projects indented under it; typing filters by "Parent › Child".
 * Used by the Focus editor and "+ Block" on Today (two-screens rule).
 */
export function ProjectSelect({ id, projects, value, onChange, placeholder = "Project…", className }: {
  id?: string; projects: ProjectOption[]; value: string; onChange: (id: string) => void; placeholder?: string; className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const all = useMemo(() => projectRows(projects), [projects])
  const q = normalizeSearch(query.trim())
  // Every word must match, so "jur imi" finds "Jurídico › IMI Casa".
  const words = q.split(/\s+/).filter(Boolean)
  const rows = q ? all.filter((r) => { const hay = normalizeSearch(r.full); return words.every((w) => hay.includes(w)) }) : all
  const selected = all.find((r) => r.id === value)

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", outside)
    return () => document.removeEventListener("mousedown", outside)
  }, [open])
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }) }, [active])

  const openList = () => {
    setQuery("")
    setActive(Math.max(0, all.findIndex((r) => r.id === value)))
    setOpen(true)
  }
  const pick = (r: Row | undefined) => { if (!r) return; onChange(r.id); setOpen(false) }

  return (
    <div ref={box} className={cn("relative min-w-[180px]", className)}>
      <button type="button" id={id} aria-haspopup="listbox" aria-expanded={open} onClick={() => (open ? setOpen(false) : openList())}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-2 text-left">
        <span className={cn("truncate", !selected && "text-muted-foreground")}>{selected ? (selected.sub ? selected.full : selected.label) : placeholder}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-full min-w-[260px] overflow-hidden rounded-lg border bg-popover shadow-lg">
          <div className="relative border-b p-1.5">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input autoFocus aria-label="Search projects" value={query} placeholder="Search projects…"
              onChange={(e) => { setQuery(e.target.value); setActive(0) }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(rows.length - 1, i + 1)) }
                else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
                else if (e.key === "Enter") { e.preventDefault(); pick(rows[active]) }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false) }
              }}
              className="h-8 w-full rounded-md bg-transparent pl-7 pr-2 text-[13px] outline-none" />
          </div>
          <ul ref={list} role="listbox" className="max-h-[300px] overflow-y-auto py-1 text-[13px]">
            {rows.length === 0 && <li className="px-3 py-2 text-muted-foreground">No project matches</li>}
            {rows.map((r, i) => (
              <li key={r.id} role="option" aria-selected={r.id === value} data-index={i}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(r) }}
                className={cn("flex cursor-pointer items-center gap-2 py-1.5 pr-3", r.sub && !q ? "pl-7 text-[var(--ink-soft)]" : "pl-3 font-medium", i === active && "bg-[var(--brand-tint)]")}>
                <span className="flex-1 truncate">{q ? (r.sub ? r.full : r.label) : r.label}</span>
                {r.id === value && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
