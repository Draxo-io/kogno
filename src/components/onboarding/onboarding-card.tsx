"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Check, Copy, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { OnboardingStatus, OnboardingStepId } from "@/server/services/onboarding"

/**
 * L12 — "Get started" on Today for a new workspace: connect Claude, write a
 * first note, prepare a first agenda. The steps come from /api/onboarding;
 * the card disappears once all three are done, or for good after "Hide"
 * (remembered in this browser only).
 */

const HIDE_KEY = "kogno.onboarding.hidden"

const COPY: Record<OnboardingStepId, { title: string; hint: string }> = {
  claude: { title: "Connect Claude", hint: "In Claude, open Settings → Connectors → Add custom connector and paste this URL." },
  note: { title: "Write your first note", hint: "Minutes of a meeting, or anything you want Claude to remember." },
  agenda: { title: "Prepare your first agenda", hint: "The points for your next meeting. Claude can add to it later." },
}

function readHidden(): boolean {
  try { return localStorage.getItem(HIDE_KEY) === "1" } catch { return false }
}

export function OnboardingCard({ onNewNote }: { onNewNote: (mode: "note" | "draft") => void }) {
  const [status, setStatus] = useState<OnboardingStatus | null>(null)
  const [hidden, setHidden] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (readHidden()) return
    setHidden(false)
    let alive = true
    fetch("/api/onboarding").then((r) => (r.ok ? r.json() : null)).then((s) => { if (alive && Array.isArray(s?.steps)) setStatus(s) }).catch(() => {})
    return () => { alive = false }
  }, [])

  if (hidden || !status || status.complete) return null

  const hide = () => {
    try { localStorage.setItem(HIDE_KEY, "1") } catch { /* private mode: hidden until reload */ }
    setHidden(true)
  }
  const copy = () => {
    if (!status.connectorUrl) return
    navigator.clipboard?.writeText(status.connectorUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => {})
  }
  const done = status.steps.filter((s) => s.done).length

  return (
    <section className="mb-4 rounded-xl border bg-card p-3 md:p-4" data-testid="onboarding-card" aria-label="Get started">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Get started · {done} of 3</h2>
        <button type="button" onClick={hide} className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent" aria-label="Hide getting started">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <ol className="space-y-2">
        {status.steps.map((s, i) => (
          <li key={s.id} className="flex items-start gap-3" data-testid={`onboarding-step-${s.id}`} data-done={s.done}>
            <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium", s.done && "border-emerald-600 bg-emerald-600 text-white")}>
              {s.done ? <Check className="h-3 w-3" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium", s.done && "text-muted-foreground line-through")}>{COPY[s.id].title}</p>
              {!s.done && (
                <>
                  <p className="text-xs text-muted-foreground">{COPY[s.id].hint}</p>
                  {s.id === "claude" && status.connectorUrl && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <code className="max-w-full truncate rounded border bg-muted/40 px-2 py-1 text-xs">{status.connectorUrl}</code>
                      <Button size="sm" variant="outline" onClick={copy}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy"}</Button>
                      <Link href="/settings#integrations" className="text-xs text-muted-foreground underline underline-offset-2">Claude Code instead</Link>
                    </div>
                  )}
                </>
              )}
            </div>
            {!s.done && s.id !== "claude" && (
              <Button size="sm" variant="outline" onClick={() => onNewNote(s.id === "note" ? "note" : "draft")}>
                {s.id === "note" ? "New note" : "New agenda"}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
