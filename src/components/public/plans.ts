/**
 * Kogno Cloud plans, as shown on the public site. Beta prices (launch plan
 * decision 10); the Stripe price ids arrive with L18/L19. The Free write
 * quota is set in L15, so the copy names the limit without a number yet.
 */

export type Plan = {
  id: "self-hosted" | "free" | "pro"
  name: string
  price: string
  cadence: string
  note?: string
  blurb: string
  features: string[]
  cta: { label: string; href: string }
  highlight?: boolean
}

export const PLANS: Plan[] = [
  {
    id: "self-hosted",
    name: "Self-hosted",
    price: "€0",
    cadence: "forever",
    blurb: "Run it on your own server. Every feature, your data never leaves it.",
    features: [
      "All features, no limits",
      "Docker Compose install in about five minutes",
      "MIT licence: change it, fork it, use it at work",
      "Community support on GitHub",
    ],
    cta: { label: "View on GitHub", href: "https://github.com/Draxo-io/kogno" },
  },
  {
    id: "free",
    name: "Cloud Free",
    price: "€0",
    cadence: "per month",
    blurb: "Hosted by us. For trying Kogno with Claude before you commit.",
    features: [
      "Unlimited reads from Claude",
      "Monthly quota for writes from Claude, with a warning at 80%",
      "One connected AI client",
      "Tasks, notes, agendas, people, projects and routines",
    ],
    cta: { label: "Join the waitlist", href: "/#waitlist" },
  },
  {
    id: "pro",
    name: "Cloud Pro",
    price: "€9",
    cadence: "per month",
    note: "or €90 a year. Founders: €5 a month for the first 100 subscribers.",
    blurb: "For people who run their work through Claude every day.",
    features: [
      "Unlimited writes from Claude",
      "Several AI clients connected at once",
      "Google Meet transcript import",
      "Full export whenever you want it",
    ],
    cta: { label: "Join the waitlist", href: "/#waitlist" },
    highlight: true,
  },
]
