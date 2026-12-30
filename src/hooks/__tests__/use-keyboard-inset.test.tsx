// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"

import { MIN_KEYBOARD_INSET, keyboardInset, scrollFieldIntoView, useKeyboardInset } from "../use-keyboard-inset"

// ── A fake window.visualViewport we can shrink like a keyboard ──────────────
type Listener = () => void

function installViewport(innerHeight = 800) {
  const listeners = new Map<string, Set<Listener>>()
  const vv = {
    height: innerHeight,
    offsetTop: 0,
    addEventListener: (type: string, fn: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn)
    },
  }
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true, writable: true })
  Object.defineProperty(window, "innerHeight", { value: innerHeight, configurable: true, writable: true })
  return {
    vv,
    listeners,
    /** The keyboard opens (or closes, with height back to the full viewport). */
    resizeTo(height: number, offsetTop = 0) {
      vv.height = height
      vv.offsetTop = offsetTop
      listeners.get("resize")?.forEach((fn) => fn())
    },
    scroll(offsetTop: number) {
      vv.offsetTop = offsetTop
      listeners.get("scroll")?.forEach((fn) => fn())
    },
    counts() {
      return { resize: listeners.get("resize")?.size ?? 0, scroll: listeners.get("scroll")?.size ?? 0 }
    },
  }
}

function removeViewport() {
  Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true, writable: true })
}

/** rAF runs straight away: the hook throttles through it. */
beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    fn(0)
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", () => {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function Probe() {
  const inset = useKeyboardInset()
  return <span data-testid="inset">{inset}</span>
}

const shown = () => screen.getByTestId("inset").textContent

describe("keyboardInset (MOB-02)", () => {
  it("is 0 without a visualViewport (desktop, old browsers)", () => {
    expect(keyboardInset(null, 800)).toBe(0)
    expect(keyboardInset(undefined, 800)).toBe(0)
  })

  it("is what the keyboard covers at the bottom of the layout viewport", () => {
    expect(keyboardInset({ height: 430, offsetTop: 0 }, 800)).toBe(370)
  })

  it("counts the visual viewport's scroll offset too", () => {
    // iOS scrolls the visual viewport up when a field is near the bottom.
    expect(keyboardInset({ height: 430, offsetTop: 40 }, 800)).toBe(330)
  })

  it("ignores a shrink too small to be a keyboard (browser chrome)", () => {
    expect(keyboardInset({ height: 800 - (MIN_KEYBOARD_INSET - 1), offsetTop: 0 }, 800)).toBe(0)
    expect(keyboardInset({ height: 800, offsetTop: 0 }, 800)).toBe(0)
  })

  it("never goes negative when the visual viewport is taller", () => {
    expect(keyboardInset({ height: 900, offsetTop: 0 }, 800)).toBe(0)
  })
})

describe("useKeyboardInset (MOB-02)", () => {
  it("reports 0 while no keyboard is up, then the covered height", () => {
    const vp = installViewport(800)
    render(<Probe />)
    expect(shown()).toBe("0")

    act(() => vp.resizeTo(430))
    expect(shown()).toBe("370")

    // Keyboard dismissed.
    act(() => vp.resizeTo(800))
    expect(shown()).toBe("0")
  })

  it("follows the visual viewport's scroll as well as its resize", () => {
    const vp = installViewport(800)
    render(<Probe />)
    act(() => vp.resizeTo(430))
    act(() => vp.scroll(30))
    expect(shown()).toBe("340")
  })

  it("is a no-op when visualViewport is missing", () => {
    removeViewport()
    expect(() => render(<Probe />)).not.toThrow()
    expect(shown()).toBe("0")
  })

  it("removes both listeners on unmount", () => {
    const vp = installViewport(800)
    const view = render(<Probe />)
    expect(vp.counts()).toEqual({ resize: 1, scroll: 1 })
    view.unmount()
    expect(vp.counts()).toEqual({ resize: 0, scroll: 0 })
  })
})

describe("scrollFieldIntoView", () => {
  it("centres the field after the keyboard has animated in", () => {
    vi.useFakeTimers()
    const scrollIntoView = vi.fn()
    scrollFieldIntoView({ scrollIntoView } as unknown as Element, 200)
    expect(scrollIntoView).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" })
  })

  it("does nothing without an element", () => {
    expect(() => scrollFieldIntoView(null)).not.toThrow()
  })
})
