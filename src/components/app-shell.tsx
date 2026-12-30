"use client"

import { AppSidebar } from "./app-sidebar"
import { BottomNav } from "./bottom-nav"
import { QuickCapture } from "./quick-capture"
import { CalendarBar } from "./calendar/calendar-bar"
import { Toaster } from "./toaster"
import { NewProjectDialogHost } from "./projects/new-project-dialog"
import { ActiveFocusPill } from "./focus/active-focus-pill"
import { Suspense } from "react"

interface AppShellProps {
  onSignOut: () => Promise<void>
  user: { name?: string; email?: string; image?: string }
  children: React.ReactNode
}

// The shell background comes from --shell-bg (globals.css), which has a dark
// value; it used to be a hard-coded #f7f5f1 that stayed light in dark mode.
export function AppShell({ onSignOut, user, children }: AppShellProps) {
  return (
    <div className="flex h-dvh bg-[var(--shell-bg)] text-[var(--ink)]">
      <AppSidebar onSignOut={onSignOut} user={user} />
      {/* min-w-0: a wide child (Kanban, tables) scrolls inside, never the page */}
      <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--shell-bg)] pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        <Suspense fallback={null}><ActiveFocusPill /></Suspense>
        <CalendarBar />
        {children}
      </main>
      <QuickCapture />
      <BottomNav onSignOut={onSignOut} />
      <Toaster />
      <NewProjectDialogHost />
    </div>
  )
}
