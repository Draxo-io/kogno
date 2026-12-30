"use client"

import { useSyncExternalStore } from "react"

/** Below Tailwind's `md` breakpoint (768px): the phone layout (MOB-01). */
export const MOBILE_QUERY = "(max-width: 767px)"

function subscribe(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {}
  const mql = window.matchMedia(MOBILE_QUERY)
  mql.addEventListener?.("change", onChange)
  return () => mql.removeEventListener?.("change", onChange)
}

function getSnapshot() {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches
}

/**
 * True on screens narrower than 768px. The server (and the first client
 * render) assume desktop, so nothing that is visible on page load should
 * depend on it — use `md:` classes for that; this is for things opened later
 * (dialogs as bottom sheets, the + capture sheet).
 */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
