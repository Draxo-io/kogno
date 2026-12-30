// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}))

import { BottomNav } from "../bottom-nav"
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog"
import { QuickCapture } from "../quick-capture"

// ── Phone viewport ──────────────────────────────────────────────────────────
function setViewport(width: number) {
  window.matchMedia = ((query: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity)
    return {
      matches: width <= max,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList
  }) as typeof window.matchMedia
}

// ── A fake visualViewport the keyboard can shrink ───────────────────────────
type Listener = () => void
let listeners: Map<string, Set<Listener>>
let vv: { height: number; offsetTop: number; addEventListener: (t: string, f: Listener) => void; removeEventListener: (t: string, f: Listener) => void }

function openKeyboard(covered: number) {
  vv.height = 800 - covered
  listeners.get("resize")?.forEach((fn) => fn())
}

beforeEach(() => {
  setViewport(390)
  listeners = new Map()
  vv = {
    height: 800,
    offsetTop: 0,
    addEventListener: (t, f) => {
      if (!listeners.has(t)) listeners.set(t, new Set())
      listeners.get(t)!.add(f)
    },
    removeEventListener: (t, f) => { listeners.get(t)?.delete(f) },
  }
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true, writable: true })
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true, writable: true })
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { fn(0); return 1 })
  vi.stubGlobal("cancelAnimationFrame", () => {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("bottom sheet above the keyboard (MOB-02)", () => {
  function Sheet() {
    return (
      <Dialog open>
        <DialogContent showCloseButton={false} aria-describedby={undefined}>
          <DialogTitle>Quick capture</DialogTitle>
          <textarea aria-label="Body" />
        </DialogContent>
      </Dialog>
    )
  }

  const sheet = () => document.querySelector('[data-slot="dialog-content"]') as HTMLElement

  it("sits at the bottom until the keyboard opens", () => {
    render(<Sheet />)
    expect(sheet().getAttribute("data-variant")).toBe("sheet")
    expect(sheet().style.bottom).toBe("")
    expect(sheet().getAttribute("data-keyboard")).toBe(null)
  })

  it("is lifted by what the keyboard covers, and capped so the field stays visible", () => {
    render(<Sheet />)
    act(() => openKeyboard(370))
    expect(sheet().style.bottom).toBe("370px")
    expect(sheet().style.maxHeight).toBe("calc(100dvh - 370px - 1rem)")
    expect(sheet().getAttribute("data-keyboard")).toBe("open")
  })

  it("drops back down when the keyboard closes", () => {
    render(<Sheet />)
    act(() => openKeyboard(370))
    act(() => openKeyboard(0))
    expect(sheet().style.bottom).toBe("")
    expect(sheet().getAttribute("data-keyboard")).toBe(null)
  })

  it("leaves the centred desktop dialog alone", () => {
    setViewport(1280)
    render(<Sheet />)
    act(() => openKeyboard(370))
    expect(sheet().getAttribute("data-variant")).toBe("dialog")
    expect(sheet().style.bottom).toBe("")
    expect(sheet().style.maxHeight).toBe("")
  })
})

describe("the bottom tab bar yields to the keyboard (MOB-02)", () => {
  it("is hidden while the keyboard is up, and back when it closes", () => {
    render(<BottomNav onSignOut={async () => {}} />)
    const nav = screen.getByRole("navigation", { name: "Main" })
    expect(nav.className).not.toContain("hidden ")
    expect(nav.getAttribute("data-keyboard")).toBe(null)

    act(() => openKeyboard(370))
    expect(nav.getAttribute("data-keyboard")).toBe("open")
    expect(nav.className.split(/\s+/)).toContain("hidden")

    act(() => openKeyboard(0))
    expect(nav.getAttribute("data-keyboard")).toBe(null)
    expect(nav.className.split(/\s+/)).not.toContain("hidden")
  })
})

describe("the quick-capture + (MOB-02)", () => {
  it("gets out of the way while the keyboard is up", () => {
    render(<QuickCapture />)
    expect(screen.queryByLabelText("Quick capture")).not.toBeNull()
    act(() => openKeyboard(370))
    expect(screen.queryByLabelText("Quick capture")).toBeNull()
    act(() => openKeyboard(0))
    expect(screen.queryByLabelText("Quick capture")).not.toBeNull()
  })
})
