"use client"

import { useEffect } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"

export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  const isChunkError =
    error.name === "ChunkLoadError" ||
    error.message?.includes("Failed to load chunk") ||
    error.message?.includes("Loading chunk") ||
    error.message?.includes("Loading CSS chunk")

  useEffect(() => {
    // ChunkLoadError means a new deploy happened and the old JS bundle is stale.
    // reset() won't help — the chunk no longer exists on the CDN.
    // A hard reload fetches the new HTML and picks up the updated chunk hashes.
    if (isChunkError) {
      window.location.reload()
      return
    }
    // L14: report it (forwarded to the error tracker when the server has one).
    const body = JSON.stringify({ name: error.name, message: error.message, stack: error.stack, digest: (error as Error & { digest?: string }).digest, path: window.location.pathname })
    fetch("/api/client-errors", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {})
  }, [isChunkError, error])

  if (isChunkError) {
    // Show nothing while the reload is in progress
    return null
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <AlertTriangle className="h-12 w-12 text-destructive" />
      <div>
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="mt-1 text-sm text-muted-foreground">{error.message || "An unexpected error occurred."}</p>
      </div>
      <Button variant="outline" onClick={reset}>
        Try again
      </Button>
    </div>
  )
}
