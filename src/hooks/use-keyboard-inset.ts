"use client"

import { useEffect, useState } from "react"

/**
 * MOB-02 — the on-screen keyboard inset.
 *
 * On iOS (Safari and a standalone PWA) the software keyboard does not resize
 * the layout viewport: a bottom-anchored composer stays at `bottom: 0`, which
 * is now *behind* the keyboard. `window.visualViewport` is the only thing that
 * knows how much of the page the keyboard covers, so we measure it and lift
 * the composer by that much.
 *
 * Chrome/Android (and recent Safari) honour `interactive-widget=resizes-content`
 * on the viewport meta (set in `src/app/layout.tsx`); there the layout viewport
 * shrinks on its own and this hook reports 0 — nothing to lift.
 */

/**
 * Below this the shrink is browser chrome (a collapsing address bar, a
 * find-in-page bar), not a keyboard.
 */
export const MIN_KEYBOARD_INSET = 90

type ViewportLike = { height: number; offsetTop: number }

/**
 * How many pixels of the layout viewport the keyboard covers. Pure: the hook
 * and the tests both go through this.
 */
export function keyboardInset(viewport: ViewportLike | null | undefined, innerHeight: number): number {
  if (!viewport) return 0
  const covered = innerHeight - viewport.height - viewport.offsetTop
  if (!Number.isFinite(covered) || covered < MIN_KEYBOARD_INSET) return 0
  return Math.round(covered)
}

/**
 * The keyboard inset in CSS pixels, 0 when no keyboard is up (and always 0
 * where `visualViewport` is missing, so desktop and older browsers keep their
 * current behaviour).
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0)

  useEffect(() => {
    const vv = typeof window === "undefined" ? null : window.visualViewport
    if (!vv) return

    let raf: number | null = null
    let pending = false
    const apply = () => {
      pending = false
      setInset(keyboardInset(vv, window.innerHeight))
    }
    // The keyboard animates in: resize/scroll fire many times per frame.
    const schedule = () => {
      if (pending) return
      pending = true
      raf = requestAnimationFrame(apply)
    }

    apply()
    vv.addEventListener("resize", schedule)
    vv.addEventListener("scroll", schedule)
    return () => {
      if (raf !== null) cancelAnimationFrame(raf)
      vv.removeEventListener("resize", schedule)
      vv.removeEventListener("scroll", schedule)
    }
  }, [])

  return inset
}

/**
 * Scrolls a field that just took focus to the middle of what is still
 * visible. The delay lets the keyboard finish animating in — without it iOS
 * scrolls against the viewport it had *before* the keyboard appeared.
 */
export function scrollFieldIntoView(el: Element | null | undefined, delay = 250): void {
  if (!el || typeof window === "undefined") return
  window.setTimeout(() => {
    el.scrollIntoView?.({ block: "center", behavior: "smooth" })
  }, delay)
}

/** `onFocus` for a bottom-anchored field: brings it above the keyboard. */
export function focusScrollsIntoView(event: { currentTarget: Element }): void {
  scrollFieldIntoView(event.currentTarget)
}
