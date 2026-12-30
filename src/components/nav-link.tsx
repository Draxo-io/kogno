"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

// Mockup spec for .nav-item:
//   display: flex, align-items: center, gap: 10px
//   padding: 7px 10px, border-radius: 7px
//   color: --ink-muted, font-size: 13.5px, font-weight: 450 (≈ normal)
//   hover: background --shell-hover, color --ink
//   active: background --brand-tint, color --brand, font-weight: 500
//   svg: 15×15px, opacity 0.8 (1 when active)

interface NavLinkProps { href: string; icon: React.ReactNode; label: string; badge?: number }

export function NavLink({ href, icon, label, badge }: NavLinkProps) {
  const pathname = usePathname()
  const isActive = pathname.startsWith(href)

  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "flex cursor-pointer select-none items-center gap-2.5 rounded-[7px] px-2.5 py-[7px] text-[13.5px] no-underline transition-colors duration-150",
        isActive
          ? "bg-[var(--brand-tint)] font-medium text-[var(--brand)]"
          : "font-normal text-[var(--ink-muted)] hover:bg-[var(--shell-hover)] hover:text-[var(--ink)]",
      )}
    >
      <span className={cn("flex shrink-0", isActive ? "opacity-100" : "opacity-80")}>
        {icon}
      </span>
      <span className="hidden md:inline">{label}</span>
      {badge ? (
        <span
          title={`${badge} to review`}
          className="ml-auto hidden rounded-full bg-indigo-100 px-1.5 text-[10.5px] font-semibold leading-[18px] text-indigo-700 md:inline"
        >
          {badge}
        </span>
      ) : null}
    </Link>
  )
}

export function BottomNavLink({ href, icon, label }: NavLinkProps) {
  const pathname = usePathname()
  const isActive = pathname.startsWith(href)
  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "flex flex-col items-center gap-1 py-2 text-[10px] font-medium transition-colors duration-150",
        isActive ? "text-[var(--brand)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]",
      )}
    >
      {icon}
      <span>{label}</span>
    </Link>
  )
}
