import Link from "next/link"
import { cloudPlansEnabled } from "@/lib/features"

/**
 * Header and footer of the public site (landing, pricing, privacy, terms).
 * Only rendered when FEATURE_PUBLIC_SITE is on — see src/lib/features.ts.
 */

export const REPO_URL = "https://github.com/Draxo-io/kogno"
export const DRAXO_URL = "https://draxo.io"

export function SiteChrome({ children }: { children: React.ReactNode }) {
  const plans = cloudPlansEnabled()
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border/60">
        <nav className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2">
            <img src="/icons/kogno-128.png" alt="" className="h-6 w-6" />
            <span className="text-[15px] font-semibold tracking-[-0.01em]">Kogno</span>
          </Link>
          <div className="flex items-center gap-5 text-[13px]">
            {plans && <Link href="/pricing" className="text-muted-foreground hover:text-foreground">Pricing</Link>}
            <a href={REPO_URL} className="text-muted-foreground hover:text-foreground">GitHub</a>
            <Link
              href="/login"
              className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent hover:text-accent-foreground"
            >
              Sign in
            </Link>
          </div>
        </nav>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border/60">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-8 text-[12px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            Kogno is open source (MIT). Built by <a href={DRAXO_URL} className="underline-offset-2 hover:underline">Draxo</a>.
          </p>
          <div className="flex gap-5">
            {plans && <Link href="/pricing" className="hover:text-foreground">Pricing</Link>}
            {plans && <Link href="/privacy" className="hover:text-foreground">Privacy</Link>}
            {plans && <Link href="/terms" className="hover:text-foreground">Terms</Link>}
            <a href={REPO_URL} className="hover:text-foreground">GitHub</a>
          </div>
        </div>
      </footer>
    </div>
  )
}

/** Shown on legal pages until the final texts are approved (L21). */
export function DraftNotice() {
  return (
    <p role="note" className="mb-8 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] leading-relaxed">
      Draft. This text is still being reviewed and will change before the public launch.
    </p>
  )
}

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <SiteChrome>
      <article className="mx-auto max-w-2xl px-4 py-12 sm:px-6 [&_h2]:mb-2 [&_h2]:mt-8 [&_h2]:text-[16px] [&_h2]:font-semibold [&_li]:mb-1.5 [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 text-[14px] leading-relaxed">
        <h1 className="mb-1 text-[26px] font-semibold tracking-tight">{title}</h1>
        <p className="mb-6 text-[12px] text-muted-foreground">Last updated {updated}</p>
        <DraftNotice />
        {children}
      </article>
    </SiteChrome>
  )
}
