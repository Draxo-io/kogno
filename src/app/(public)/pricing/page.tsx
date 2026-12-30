import type { Metadata } from "next"
import Link from "next/link"
import { SiteChrome } from "@/components/public/site-chrome"
import { PLANS } from "@/components/public/plans"

export const metadata: Metadata = { title: "Pricing · Kogno" }

// Read FEATURE_PUBLIC_SITE per request, not at build time.
export const dynamic = "force-dynamic"


export default function PricingPage() {
  return (
    <SiteChrome>
      <section className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
        <h1 className="text-[30px] font-semibold tracking-tight">Pricing</h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
          Same code everywhere. Run it yourself for free, or let us host it. Beta prices, in euros.
        </p>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {PLANS.map((p) => (
            <div
              key={p.id}
              className={`flex flex-col rounded-xl border bg-card p-6 ${p.highlight ? "border-primary shadow-sm" : "border-border"}`}
            >
              <h2 className="text-[15px] font-semibold">{p.name}</h2>
              <p className="mt-3">
                <span className="text-[30px] font-semibold tracking-tight">{p.price}</span>{" "}
                <span className="text-[13px] text-muted-foreground">{p.cadence}</span>
              </p>
              {p.note && <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{p.note}</p>}
              <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{p.blurb}</p>
              <ul className="mt-5 flex-1 space-y-2 text-[13px]">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <span aria-hidden className="text-primary">✓</span>
                    {f}
                  </li>
                ))}
              </ul>
              <Link
                href={p.cta.href}
                className={`mt-6 rounded-md px-4 py-2 text-center text-[13px] font-medium ${
                  p.highlight ? "bg-primary text-primary-foreground hover:opacity-90" : "border border-border hover:bg-accent"
                }`}
              >
                {p.cta.label}
              </Link>
            </div>
          ))}
        </div>
        <p className="mt-8 text-[12px] leading-relaxed text-muted-foreground">
          Health milestones (medication and appointments) are only available when you self-host: the cloud does
          not store health data.
        </p>
      </section>
    </SiteChrome>
  )
}
