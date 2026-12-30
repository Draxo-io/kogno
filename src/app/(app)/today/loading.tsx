"use client"

import { Skeleton } from "@/components/ui/skeleton"

/** Same boxes as Today itself, so nothing jumps when it loads. */
export default function TodayLoading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-4 md:px-7 md:pt-6">
      <div className="mb-4 flex items-baseline gap-3">
        <Skeleton className="h-7 w-20" />
        <Skeleton className="h-4 w-36" />
      </div>
      <div className="grid gap-4 md:grid-cols-[1fr_1.15fr]">
        {[0, 1].map((col) => (
          <div key={col} className="space-y-2 rounded-xl border bg-card p-3 md:p-4">
            <Skeleton className="h-4 w-40" />
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[56px] w-full rounded-lg" />)}
          </div>
        ))}
      </div>
    </div>
  )
}
