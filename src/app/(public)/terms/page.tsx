import type { Metadata } from "next"
import { LegalPage } from "@/components/public/site-chrome"
import { appHost, siteContactEmail } from "@/lib/app-url"
import { siteOperator } from "@/lib/features"

export const metadata: Metadata = { title: "Terms · Kogno" }

// Draft (L09). The final text is approved in L21.
export const dynamic = "force-dynamic"

export default function TermsPage() {
  const operator = siteOperator()
  const contact = siteContactEmail()
  return (
    <LegalPage title="Terms of service" updated="19 October 2026">
      <p>
        These terms cover Kogno Cloud, the hosted service at {appHost()}, run by {operator}. The Kogno source code is a separate thing, licensed under MIT.
      </p>

      <h2>Your account</h2>
      <p>
        You need to be at least 16. Keep your sign-in secure: you are responsible for what happens in your
        account, including what the AI clients you connect do there.
      </p>

      <h2>Your content</h2>
      <p>
        What you put in Kogno stays yours. You give us only the permission we need to store it, process it and
        show it back to you. You can export it or delete it at any time.
      </p>

      <h2>Fair use</h2>
      <p>
        Don&apos;t use Kogno to break the law, to attack the service or other people, or to store content you
        have no right to. The Free plan has limits on writes from AI clients and on storage; when you reach
        them, Kogno switches to read only instead of failing.
      </p>

      <h2>Plans and payment</h2>
      <p>
        Paid plans are billed in advance, monthly or yearly, through Stripe, and renew until you cancel. When you
        cancel, the plan runs until the end of the period you paid for. If we change a price, we tell you at
        least 30 days before it applies to you.
      </p>

      <h2>The service</h2>
      <p>
        We work to keep Kogno available and your data safe, with daily backups, but the service is provided as
        it is, without a guarantee that it will never fail. As far as the law allows, our liability is limited
        to what you paid us in the last 12 months.
      </p>

      <h2>Ending</h2>
      <p>
        You can close your account whenever you want. We may suspend accounts that break these terms, and if we
        ever shut the service down we will give at least 60 days&apos; notice so you can export your data.
      </p>

      <h2>Law</h2>
      <p>
        These terms are governed by Portuguese law. Questions: {contact}.
      </p>
    </LegalPage>
  )
}
