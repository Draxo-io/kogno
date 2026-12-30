"use client"

import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, GitMerge, Check, ExternalLink, Loader2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { PersonAvatar } from "./people-list"
import type { PersonWithRelations } from "@/types/person"

interface DuplicatePair {
  a: PersonWithRelations & { _count: { notes: number; projects: number; tasks: number } }
  b: PersonWithRelations & { _count: { notes: number; projects: number; tasks: number } }
  reason: string
  score: number
  obvious: boolean
  suggestedWinnerId: string
}

async function mergePair(winnerId: string, loserId: string): Promise<boolean> {
  const res = await fetch(`/api/people/${winnerId}/merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ loserId }),
  })
  return res.ok
}

function ScoreBadge({ score, reason }: { score: number; reason: string }) {
  const pct = Math.round(score * 100)
  const variant =
    pct === 100 ? "destructive"
    : pct >= 90  ? "default"
    : "secondary"
  return (
    <Badge variant={variant} className="text-xs font-mono gap-1 shrink-0">
      {pct}% · {reason}
    </Badge>
  )
}

function PersonCard({
  person,
  isWinner,
  onSelect,
  disabled,
}: {
  person: DuplicatePair["a"]
  isWinner: boolean
  onSelect: () => void
  disabled: boolean
}) {
  const router = useRouter()
  const noteCount = person._count?.notes ?? 0
  const projectCount = person._count?.projects ?? 0
  const taskCount = person._count?.tasks ?? 0

  return (
    <div
      className={`min-w-0 rounded-lg border p-4 cursor-pointer transition-all ${
        isWinner
          ? "border-primary bg-primary/5 ring-1 ring-primary"
          : "border-border hover:border-primary/40"
      } ${disabled ? "opacity-50 pointer-events-none" : ""}`}
      onClick={onSelect}
    >
      <div className="flex items-start gap-3">
        <PersonAvatar person={person} size="md" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-medium text-sm break-words">{person.name}</p>
            {isWinner && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                <Check className="w-2.5 h-2.5" /> keep
              </span>
            )}
          </div>
          {person.email && (
            <p className="text-xs text-muted-foreground mt-0.5 break-all">{person.email}</p>
          )}
          {person.phone && (
            <p className="text-xs text-muted-foreground mt-0.5 break-words">{person.phone}</p>
          )}
          {(person.company || person.title) && (
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 break-words">
              {[person.title, person.company].filter(Boolean).join(" · ")}
            </p>
          )}
          <div className="flex gap-2 mt-2 flex-wrap">
            {taskCount > 0 && (
              <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                {taskCount} task{taskCount !== 1 ? "s" : ""}
              </span>
            )}
            {noteCount > 0 && (
              <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                {noteCount} note{noteCount !== 1 ? "s" : ""}
              </span>
            )}
            {projectCount > 0 && (
              <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                {projectCount} project{projectCount !== 1 ? "s" : ""}
              </span>
            )}
            {noteCount === 0 && projectCount === 0 && taskCount === 0 && (
              <span className="text-[10px] text-muted-foreground">no links</span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); router.push(`/people/${person.id}`) }}
          className="text-muted-foreground hover:text-foreground transition-colors shrink-0 mt-0.5"
          title="Open profile"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}

function DuplicatePairRow({
  pair,
  onMerged,
}: {
  pair: DuplicatePair
  onMerged: (loserId: string) => void
}) {
  // The suggested record (most links, then has email, then oldest) starts
  // selected; one click on the other card flips it.
  const [winnerId, setWinnerId] = useState<string | null>(pair.suggestedWinnerId ?? null)
  const [merging, setMerging] = useState(false)
  const [done, setDone] = useState(false)

  const handleMerge = async () => {
    if (!winnerId) return
    const loserId = winnerId === pair.a.id ? pair.b.id : pair.a.id
    setMerging(true)
    const ok = await mergePair(winnerId, loserId)
    setMerging(false)
    if (ok) {
      setDone(true)
      onMerged(loserId)
    }
  }

  if (done) return null

  return (
    <div className="rounded-xl border bg-card p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ScoreBadge score={pair.score} reason={pair.reason} />
          {pair.obvious && (
            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0">obvious</span>
          )}
        </div>
        <p className="text-xs text-muted-foreground shrink-0">
          {winnerId ? "suggestion selected · click the other to switch" : "pick which one to keep"}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch">
        <PersonCard
          person={pair.a}
          isWinner={winnerId === pair.a.id}
          onSelect={() => setWinnerId(pair.a.id)}
          disabled={merging}
        />
        <div className="flex items-center justify-center shrink-0 text-muted-foreground text-xs font-mono select-none">
          vs
        </div>
        <PersonCard
          person={pair.b}
          isWinner={winnerId === pair.b.id}
          onSelect={() => setWinnerId(pair.b.id)}
          disabled={merging}
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="text-xs text-muted-foreground"
          onClick={() => setDone(true)}
        >
          Ignore
        </Button>
        <Button
          size="sm"
          className="gap-1.5"
          disabled={!winnerId || merging}
          onClick={handleMerge}
        >
          {merging ? (
            <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Merging…</>
          ) : (
            <><GitMerge className="w-3.5 h-3.5" /> Merge</>
          )}
        </Button>
      </div>
    </div>
  )
}

export function DuplicatesPeoplePage() {
  const router = useRouter()
  const [pairs, setPairs] = useState<DuplicatePair[]>([])
  const [loading, setLoading] = useState(true)

  const fetchDuplicates = useCallback(async () => {
    setLoading(true)
    const res = await fetch("/api/people/duplicates")
    if (res.ok) setPairs(await res.json())
    setLoading(false)
  }, [])

  useEffect(() => { fetchDuplicates() }, [fetchDuplicates])

  const handleMerged = (loserId: string) => {
    setPairs((prev) => prev.filter((p) => p.a.id !== loserId && p.b.id !== loserId))
  }

  // Obvious pairs (same email/phone and a matching name) can go in one batch,
  // after the user has seen the list. A person already merged away in this
  // batch is skipped, so chains (A~B, B~C) never merge into an archived record.
  const obvious = pairs.filter((p) => p.obvious)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkRunning, setBulkRunning] = useState(false)
  const [bulkDone, setBulkDone] = useState<number | null>(null)
  const runBulk = async () => {
    setBulkRunning(true)
    const gone = new Set<string>()
    let merged = 0
    for (const p of obvious) {
      const winner = p.suggestedWinnerId
      const loser = winner === p.a.id ? p.b.id : p.a.id
      if (gone.has(winner) || gone.has(loser)) continue
      if (await mergePair(winner, loser)) { gone.add(loser); merged++ }
    }
    setBulkRunning(false)
    setBulkOpen(false)
    setBulkDone(merged)
    fetchDuplicates()
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center gap-3 px-8 pt-5 pb-4 flex-shrink-0 border-b">
        <Button variant="ghost" size="sm" onClick={() => router.push("/people")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <h1 className="text-[18px] font-semibold tracking-tight">Duplicate contacts</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Confirm which one to keep: the other one&apos;s tasks, notes and projects move to it and the other is archived.
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-8 py-6">
        {loading ? (
          <div className="flex items-center justify-center h-40 gap-2 text-muted-foreground text-sm">
            <Loader2 className="w-4 h-4 animate-spin" /> Detecting duplicates…
          </div>
        ) : pairs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 gap-3 text-center">
            <Users className="w-10 h-10 text-zinc-300" />
            <div>
              <p className="text-[14px] font-medium text-zinc-600">No duplicates found</p>
              <p className="text-[13px] text-muted-foreground mt-0.5">
                All contacts look unique.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => router.push("/people")} className="mt-1">
              ← Back to people
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4 max-w-4xl">
            {bulkDone !== null && (
              <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                {bulkDone} pair{bulkDone !== 1 ? "s" : ""} merged.
              </p>
            )}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-sm text-muted-foreground">
                {pairs.length} pair{pairs.length !== 1 ? "s" : ""} found.
                Obvious ones come first.
              </p>
              {obvious.length > 0 && (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setBulkOpen((v) => !v)}>
                  <GitMerge className="w-3.5 h-3.5" /> Merge all obvious ({obvious.length})
                </Button>
              )}
            </div>
            {bulkOpen && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 flex flex-col gap-3">
                <p className="text-sm font-medium">{obvious.length} pairs will be merged, keeping the contact in bold:</p>
                <ul className="text-sm space-y-1 max-h-64 overflow-y-auto">
                  {obvious.map((p) => {
                    const keep = p.suggestedWinnerId === p.a.id ? p.a : p.b
                    const drop = keep.id === p.a.id ? p.b : p.a
                    return (
                      <li key={`${p.a.id}-${p.b.id}`} className="text-muted-foreground">
                        <span className="font-semibold text-foreground">{keep.name}</span> ← {drop.name}
                        <span className="text-xs"> · {p.reason}</span>
                      </li>
                    )
                  })}
                </ul>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setBulkOpen(false)} disabled={bulkRunning}>Cancel</Button>
                  <Button size="sm" className="gap-1.5" onClick={runBulk} disabled={bulkRunning}>
                    {bulkRunning ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Merging…</> : <>Confirm merge</>}
                  </Button>
                </div>
              </div>
            )}
            {pairs.map((pair) => (
              <DuplicatePairRow
                key={`${pair.a.id}-${pair.b.id}`}
                pair={pair}
                onMerged={handleMerged}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
