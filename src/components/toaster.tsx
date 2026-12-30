"use client"

import { useEffect, useState } from "react"
import { X } from "lucide-react"

/**
 * Short notices with actions ("Note saved · View · Undo"), shown for 6 s.
 * `toast()` can be called from anywhere on the client, also right before a
 * navigation: <Toaster /> lives in the app shell and survives route changes.
 */

export interface ToastAction {
  label: string
  onClick: () => void | Promise<void>
}

export interface ToastInput {
  message: string
  actions?: ToastAction[]
  durationMs?: number
}

interface ToastItem extends ToastInput {
  id: number
}

const EVENT = "kogno:toast"
let seq = 0

export function toast(input: ToastInput) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<ToastItem>(EVENT, { detail: { ...input, id: ++seq } }))
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([])

  useEffect(() => {
    const onToast = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail
      setItems((prev) => [...prev.slice(-2), item])
      setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== item.id)), item.durationMs ?? 6000)
    }
    window.addEventListener(EVENT, onToast)
    return () => window.removeEventListener(EVENT, onToast)
  }, [])

  if (items.length === 0) return null
  return (
    <div className="pointer-events-none fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-4 right-4 z-[60] flex flex-col items-end gap-2 md:bottom-6 md:left-auto md:right-6" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto flex w-full max-w-sm items-center gap-2 rounded-lg border bg-popover px-3 py-2.5 text-[13px] shadow-lg">
          <span className="min-w-0 flex-1 text-foreground">{t.message}</span>
          {t.actions?.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={async () => {
                setItems((prev) => prev.filter((x) => x.id !== t.id))
                await a.onClick()
              }}
              className="shrink-0 rounded-md px-2 py-1 text-[12px] font-semibold text-primary hover:bg-accent"
            >
              {a.label}
            </button>
          ))}
          <button
            type="button"
            aria-label="Close"
            onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
