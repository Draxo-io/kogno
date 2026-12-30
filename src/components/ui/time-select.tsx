"use client"

import { cn } from "@/lib/utils"

/** Generates time options from 00:00 to 23:45 in 15-minute steps */
export function getTimeOptions(): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = []
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 15, 30, 45]) {
      const hh = String(h).padStart(2, "0")
      const mm = String(m).padStart(2, "0")
      options.push({ value: `${hh}:${mm}`, label: `${hh}:${mm}` })
    }
  }
  return options
}

/** Returns current time rounded down to the nearest 15-minute slot (e.g. 14:23 → "14:15") */
export function getNowTimeRounded(): string {
  const d = new Date()
  const h = d.getHours()
  const m = Math.floor(d.getMinutes() / 15) * 15
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

interface TimeSelectProps {
  value: string
  onChange: (val: string) => void
  className?: string
}

export function TimeSelect({ value, onChange, className }: TimeSelectProps) {
  const base = getTimeOptions()
  // Keep an off-grid value (e.g. a 10:05 calendar event) selectable.
  const options = value && !base.some((o) => o.value === value) ? [...base, { value, label: value }].sort((a, b) => a.value.localeCompare(b.value)) : base

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "flex h-8 w-full rounded-md border border-input bg-background px-2 py-1 text-sm ring-offset-background",
        "focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
    >
      <option value="">--:--</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
