"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { startGoogleConsent } from "@/app/actions/google-consent"

/**
 * NOT-01/NOT-02: in the "To Review" group, a discreet "Meet imported 6 min
 * ago · Import now" (the cron imports every 15 min), and when the last
 * import failed a banner with "Reconnect Google". Only with Google linked.
 */

interface Status {
  connected: boolean
  hasGoogle: boolean
  lastRunAt: string | null
  lastSuccessAt: string | null
  error: string | null
  errorCode: string | null
}

export function minutesAgoLabel(iso: string | null, now = Date.now()): string {
  if (!iso) return "not imported yet"
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  if (min < 1) return "imported just now"
  if (min < 60) return `imported ${min} min ago`
  const h = Math.round(min / 60)
  return h < 24 ? `imported ${h} h ago` : `imported ${Math.round(h / 24)} d ago`
}

export function MeetImportStatus({ onImported }: { onImported: () => void }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [running, setRunning] = useState(false)
  const runningRef = useRef(false)

  const load = useCallback(async () => {
    const res = await fetch("/api/meetings/status").catch(() => null)
    if (res?.ok) setStatus(await res.json())
  }, [])
  useEffect(() => { load() }, [load])

  const importNow = async () => {
    if (runningRef.current) return
    runningRef.current = true
    setRunning(true)
    try {
      await fetch("/api/meetings/sync", { method: "POST" })
      onImported()
    } finally {
      runningRef.current = false
      setRunning(false)
      load()
    }
  }

  const reconnect = async () => {
    const result = await startGoogleConsent("drive", window.location.pathname)
    if ("url" in result) window.location.assign(result.url)
  }

  if (!status?.hasGoogle) return null
  const failed = !!status.error && (!status.lastSuccessAt || !status.lastRunAt || status.lastRunAt > status.lastSuccessAt || !status.connected)

  if (failed) {
    return (
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200" data-testid="meet-import-error">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1">
          The Google Meet import failed{status.lastRunAt ? ` (${minutesAgoLabel(status.lastRunAt).replace("imported ", "")})` : ""}.
          <span className="block truncate text-xs opacity-80">{status.error}</span>
        </span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={reconnect}>Reconnect Google</Button>
        <button type="button" onClick={importNow} disabled={running} className="text-xs underline-offset-2 hover:underline">
          {running ? "Importing…" : "Try again"}
        </button>
      </div>
    )
  }

  return (
    <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="meet-import-status">
      Meet {minutesAgoLabel(status.lastSuccessAt)} ·
      <button type="button" onClick={importNow} disabled={running} className="inline-flex items-center gap-1 font-medium text-foreground/80 underline-offset-2 hover:underline">
        {running ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Import now
      </button>
    </p>
  )
}
