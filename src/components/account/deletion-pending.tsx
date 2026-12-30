"use client"

import { useState } from "react"
import { Button, buttonVariants } from "@/components/ui/button"

/**
 * L13 — the only screen of an account whose deletion was requested: when it
 * will be purged, the export, cancel, and sign out.
 */
export function DeletionPending({ purgeAt, onSignOut }: { purgeAt: string; onSignOut: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const day = new Date(purgeAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })

  const cancel = async () => {
    setBusy(true)
    setError(null)
    const res = await fetch("/api/account/deletion", { method: "DELETE" }).catch(() => null)
    if (res?.ok) window.location.assign("/settings#account")
    else { setError("Couldn't cancel. Try again."); setBusy(false) }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4" data-testid="deletion-pending">
      <h1 className="text-xl font-semibold tracking-tight">Your account is scheduled for deletion</h1>
      <p className="text-sm text-muted-foreground">
        Everything in it will be deleted for good on <strong className="text-foreground">{day}</strong>. Until then nothing can use it, Claude included. Download your data now if you want a copy.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href="/api/export" download className={buttonVariants({ variant: "outline" })}>Download my data</a>
        <Button onClick={cancel} disabled={busy}>{busy ? "Cancelling…" : "Cancel deletion"}</Button>
        <Button variant="ghost" onClick={() => onSignOut()}>Sign out</Button>
      </div>
      {error && <p role="status" className="text-xs text-[var(--danger)]">{error}</p>}
      <p className="text-xs text-muted-foreground">If you cancel, connect Claude again from Settings: its access was removed when you asked for the deletion.</p>
    </main>
  )
}
