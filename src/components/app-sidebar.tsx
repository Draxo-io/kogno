"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import {
  CalendarCheck, CheckSquare, FileText, FolderOpen, Users, Repeat,
  LogOut, Settings, Clock, Route, Target, Timer,
} from "lucide-react"
import { NavLink } from "./nav-link"
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel,
} from "./ui/dropdown-menu"

interface SidebarUser { name?: string; email?: string; image?: string }

// ─── Nav Items ────────────────────────────────────────────

const navIcon = "h-[15px] w-[15px] shrink-0"
const navItems = [
  { href: "/today",    icon: <CalendarCheck className={navIcon} strokeWidth={1.8} />, label: "Today" },
  { href: "/tasks",    icon: <CheckSquare  className={navIcon} strokeWidth={1.8} />, label: "Tasks" },
  { href: "/notes",    icon: <FileText     className={navIcon} strokeWidth={1.8} />, label: "Notes" },
  { href: "/projects", icon: <FolderOpen   className={navIcon} strokeWidth={1.8} />, label: "Projects" },
  { href: "/people",   icon: <Users        className={navIcon} strokeWidth={1.8} />, label: "People" },
  { href: "/routines", icon: <Repeat       className={navIcon} strokeWidth={1.8} />, label: "Routines" },
  { href: "/tracks",   icon: <Route        className={navIcon} strokeWidth={1.8} />, label: "Tracks" },
  { href: "/goals",    icon: <Target       className={navIcon} strokeWidth={1.8} />, label: "Goals" },
  { href: "/focus",    icon: <Timer        className={navIcon} strokeWidth={1.8} />, label: "Focus" },
  { href: "/milestones", icon: <Clock        className={navIcon} strokeWidth={1.8} />, label: "Milestones" },
]

// ─── User Menu ────────────────────────────────────────────

function UserMenu({ user, onSignOut }: { user: SidebarUser; onSignOut: () => Promise<void> }) {
  const initials = (user.name ?? user.email ?? "U")
    .split(/[\s@]+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("")

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full cursor-pointer items-center gap-[9px] rounded-[7px] px-2 py-[7px] outline-none transition-colors duration-150 hover:bg-[var(--shell-hover)]">
        {user.image ? (
          <img src={user.image} alt={user.name ?? "Avatar"} className="h-7 w-7 shrink-0 rounded-full object-cover" />
        ) : (
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--brand)] to-violet-500 text-[11px] font-semibold text-white">
            {initials}
          </div>
        )}
        <div className="min-w-0 flex-1 text-left">
          <p className="truncate text-[12.5px] font-medium leading-[1.3] text-[var(--ink)]">
            {user.name ?? "User"}
          </p>
          {user.email && (
            <p className="truncate text-[11px] leading-[1.3] text-[var(--ink-faint)]">
              {user.email}
            </p>
          )}
        </div>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" sideOffset={8} align="start" className="w-56">
        <DropdownMenuLabel>
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">{user.name ?? "User"}</span>
            {user.email && <span className="text-xs text-muted-foreground font-normal">{user.email}</span>}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onSignOut()} className="gap-2 text-destructive focus:text-destructive">
          <LogOut className="h-4 w-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ─── Settings Menu ────────────────────────────────────────

function SettingsMenu() {
  // SET-01: one Settings page; Export lives in its "Privacy & data" section.
  return (
    <Link
      href="/settings"
      aria-label="Settings"
      title="Settings"
      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--shell-pressed)] hover:text-foreground"
    >
      <Settings className="h-4 w-4" />
    </Link>
  )
}

// ─── Main Sidebar ─────────────────────────────────────────
// Mockup spec:
//   width: 216px, background: --shell-sidebar, border-right: 1px solid --shell-line
//   sidebar-top padding: 18px 16px 12px
//   wordmark: gap 9px, icon 24px, text 15px/600/-0.01em
//   nav-item: gap 10px, padding 7px 10px, radius 7px, font 13.5px/normal, color --ink-muted
//   nav-item active: bg --brand-tint, color --brand, font-weight 500
//   sidebar-bottom: border-top --shell-line, padding 12px 14px

export function AppSidebar({ onSignOut, user }: {
  onSignOut: () => Promise<void>; user: SidebarUser
}) {
  const pathname = usePathname()
  const [reviewCount, setReviewCount] = useState(0)

  // Meetings imported from Google Meet waiting in "To Review". Refreshed on
  // navigation, and when a note is saved or a sync runs.
  useEffect(() => {
    const load = () =>
      fetch("/api/meetings/review-count")
        .then((r) => (r.ok ? r.json() : { count: 0 }))
        .then((d) => setReviewCount(d.count ?? 0))
        .catch(() => {})
    load()
    window.addEventListener("kogno:review-changed", load)
    return () => window.removeEventListener("kogno:review-changed", load)
  }, [pathname])

  return (
    <aside className="hidden h-screen w-[216px] shrink-0 border-r border-[var(--shell-line)] bg-[var(--shell-sidebar)] md:flex md:flex-col">
      {/* Top — wordmark + nav */}
      <div className="px-4 pb-3 pt-[18px]">
        {/* Wordmark */}
        <div className="mb-5 flex items-center gap-[9px] px-1 py-0.5">
          <img src="/icons/kogno-128.png" alt="Kogno" className="h-6 w-6 shrink-0" />
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Kogno</span>
        </div>

        {/* Nav items */}
        <nav className="flex flex-col gap-px">
          {navItems.map((item) => (
            <NavLink key={item.href} {...item} badge={item.href === "/notes" ? reviewCount : undefined} />
          ))}
        </nav>
      </div>

      {/* Bottom — user row */}
      <div className="mt-auto border-t border-[var(--shell-line)] px-3.5 py-3">
        <div className="flex items-center gap-1">
          <div className="flex-1 min-w-0">
            <UserMenu user={user} onSignOut={onSignOut} />
          </div>
          <SettingsMenu />
        </div>
      </div>
    </aside>
  )
}
