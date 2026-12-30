"use client"

import { useState } from "react"
import Link from "next/link"
import {
  CalendarCheck,
  CheckSquare,
  FileText,
  FolderOpen,
  Users,
  Repeat,
  Route,
  Target,
  Timer,
  Milestone,
  Settings,
  Download,
  LogOut,
  MoreHorizontal,
  ChevronRight,
} from "lucide-react"
import { BottomNavLink } from "./nav-link"
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog"
import { cn } from "@/lib/utils"
import { useKeyboardInset } from "@/hooks/use-keyboard-inset"

// MOB-01 (spec 3.2b, mockups/telemovel.html) + HOME-01: Today · Tasks ·
// Notes · People · More (five slots). Projects and everything else the
// sidebar offers live in "More".
const icon = "h-[18px] w-[18px]"
export const BOTTOM_NAV_ITEMS = [
  { href: "/today", icon: <CalendarCheck className={icon} />, label: "Today" },
  { href: "/tasks", icon: <CheckSquare className={icon} />, label: "Tasks" },
  { href: "/notes", icon: <FileText className={icon} />, label: "Notes" },
  { href: "/people", icon: <Users className={icon} />, label: "People" },
]

const moreRow =
  "flex w-full items-center gap-3 border-b border-[var(--shell-line)] px-1 py-3 text-left text-[14px] text-[var(--ink)] last:border-b-0"

export function BottomNav({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const [moreOpen, setMoreOpen] = useState(false)
  // MOB-02: with the keyboard up the nav would sit on top of the composer
  // that was lifted above it.
  const keyboardOpen = useKeyboardInset() > 0
  const [signingOut, setSigningOut] = useState(false)
  const close = () => setMoreOpen(false)

  return (
    <>
      <nav
        aria-label="Main"
        data-keyboard={keyboardOpen ? "open" : undefined}
        className={cn("fixed bottom-0 left-0 right-0 z-50 flex border-t border-[var(--shell-line)] bg-[var(--shell-nav)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden", keyboardOpen && "hidden")}
      >
        {BOTTOM_NAV_ITEMS.map((item) => (
          <div key={item.href} className="flex-1">
            <BottomNavLink {...item} />
          </div>
        ))}
        <div className="flex-1">
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={cn(
              "flex w-full flex-col items-center gap-1 py-2 text-[10px] font-medium transition-colors duration-150",
              moreOpen ? "text-[var(--brand)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]",
            )}
          >
            <MoreHorizontal className={icon} />
            <span>More</span>
          </button>
        </div>
      </nav>

      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent showCloseButton={false} className="gap-0" aria-describedby={undefined}>
          <DialogTitle className="sr-only">More</DialogTitle>
          <nav aria-label="More" className="flex flex-col">
            <Link href="/projects" onClick={close} className={moreRow}>
              <FolderOpen className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Projects</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            <Link href="/routines" onClick={close} className={moreRow}>
              <Repeat className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Routines</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            <Link href="/tracks" onClick={close} className={moreRow}>
              <Route className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Tracks</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            <Link href="/goals" onClick={close} className={moreRow}>
              <Target className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Goals</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            <Link href="/focus" onClick={close} className={moreRow}>
              <Timer className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Focus</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            <Link href="/milestones" onClick={close} className={moreRow}>
              <Milestone className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Milestones</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            {/* SET-01: one Settings page, with sections */}
            <Link href="/settings" onClick={close} className={moreRow}>
              <Settings className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Settings</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </Link>
            <a href="/api/export" onClick={close} className={moreRow}>
              <Download className="h-4 w-4 text-[var(--ink-muted)]" />
              <span className="flex-1">Export</span>
              <ChevronRight className="h-4 w-4 text-[var(--ink-faint)]" />
            </a>
            <button
              type="button"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true)
                try { await onSignOut() } finally { setSigningOut(false) }
              }}
              className={cn(moreRow, "text-[var(--danger)] disabled:opacity-60")}
            >
              <LogOut className="h-4 w-4" />
              <span className="flex-1">{signingOut ? "Signing out…" : "Sign out"}</span>
            </button>
          </nav>
        </DialogContent>
      </Dialog>
    </>
  )
}
