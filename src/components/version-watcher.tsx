"use client"

import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"

const OWN_BUILD = process.env.NEXT_PUBLIC_BUILD_ID

// A tab left open across a deploy keeps running the old JavaScript, so new
// behaviour only half-applies (old page, new server). Check the server's build
// when the tab comes back into view and every few minutes; if it changed,
// offer a reload — never forced, so nothing being typed is lost.
export function VersionWatcher() {
  const [stale, setStale] = useState(false)

  useEffect(() => {
    if (!OWN_BUILD) return
    let stopped = false
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return
      try {
        const res = await fetch("/api/version", { cache: "no-store" })
        if (!res.ok) return
        const { buildId } = await res.json()
        if (buildId && buildId !== OWN_BUILD) setStale(true)
      } catch { /* offline — try again later */ }
    }
    const id = setInterval(check, 5 * 60_000)
    document.addEventListener("visibilitychange", check)
    window.addEventListener("focus", check)
    return () => {
      stopped = true
      clearInterval(id)
      document.removeEventListener("visibilitychange", check)
      window.removeEventListener("focus", check)
    }
  }, [])

  if (!stale) return null
  return (
    <div className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-1/2 z-[60] md:bottom-4 -translate-x-1/2 flex items-center gap-3 rounded-lg border bg-popover px-4 py-2.5 text-sm shadow-lg">
      <span>A new version of Kogno is available.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
      >
        <RefreshCw className="h-3.5 w-3.5" /> Reload
      </button>
    </div>
  )
}
