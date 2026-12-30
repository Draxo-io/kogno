"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** L13 — Settings → Account: type the account's email to request the deletion. */
export function DeleteAccount({ email, graceDays }: { email: string; graceDays: number }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase() && email !== ""

  const submit = async () => {
    setBusy(true)
    setError(null)
    const res = await fetch("/api/account/deletion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmEmail: typed }) }).catch(() => null)
    // A full load, so the layout renders the pending-deletion screen.
    if (res?.ok) { window.location.assign("/today"); return }
    const d = await res?.json().catch(() => ({}))
    setError(d?.error ?? "Couldn't request the deletion. Try again.")
    setBusy(false)
  }

  if (!open) {
    return <Button size="sm" variant="outline" className="text-[var(--danger)]" onClick={() => setOpen(true)}>Delete account…</Button>
  }
  return (
    <div className="w-full space-y-2" data-testid="delete-account-confirm">
      <p className="text-xs text-muted-foreground">
        {graceDays > 0
          ? `Access stops now, Claude included, and everything is deleted for good in ${graceDays} days. You can cancel until then.`
          : "Access stops now, Claude included, and everything is deleted for good on the next cleanup run."}{" "}
        Type <strong className="text-foreground">{email}</strong> to confirm.
      </p>
      <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={email} aria-label="Type your email to confirm" autoComplete="off" />
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => { setOpen(false); setTyped(""); setError(null) }}>Keep my account</Button>
        <Button size="sm" className="bg-[var(--danger)] text-white hover:opacity-90" disabled={!matches || busy} onClick={submit}>{busy ? "Deleting…" : "Delete my account"}</Button>
      </div>
      {error && <p role="status" className="text-xs text-[var(--danger)]">{error}</p>}
    </div>
  )
}
