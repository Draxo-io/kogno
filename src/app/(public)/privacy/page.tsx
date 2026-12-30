import type { Metadata } from "next"
import { LegalPage } from "@/components/public/site-chrome"
import { appHost, siteContactEmail } from "@/lib/app-url"
import { siteOperator } from "@/lib/features"

export const metadata: Metadata = { title: "Privacy · Kogno" }

// Draft (L09). The final text is approved in L21, after the VAT and entity
// questions are settled. It describes Kogno Cloud, not self-hosted installs.
export const dynamic = "force-dynamic"

export default function PrivacyPage() {
  const operator = siteOperator()
  const contact = siteContactEmail()
  return (
    <LegalPage title="Privacy policy" updated="19 October 2026">
      <p>
        This policy covers Kogno Cloud, the hosted service at {appHost()}. If you run Kogno on your own server,
        we never see your data: whoever runs that server is responsible for it.
      </p>

      <h2>Who we are</h2>
      <p>
        Kogno Cloud is run by {operator}. For anything
        about your data, write to {contact}.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>If you join the waitlist: your email address and, if you tell us, what you would use Kogno for.</li>
        <li>Your account: email address, name and, if you sign in with Google, your profile picture.</li>
        <li>What you put in Kogno: tasks, notes, agendas, people, projects, routines, journal entries and milestones.</li>
        <li>Data from Google, only for the features you switch on: calendar events (read only), contacts you look up, and Drive files you pick yourself.</li>
        <li>Technical records: sign-in sessions, which AI clients you connected, and logs of what they changed, so you can review them.</li>
        <li>Billing details, handled by Stripe. We never see your card number.</li>
      </ul>
      <p>The cloud does not store health data: health milestones are turned off there.</p>

      <h2>Why we use it</h2>
      <p>
        To run the service you asked for (performance of a contract), to keep it secure and to bill you
        (legitimate interest and legal obligations). We do not sell your data, show ads or use your content to
        train AI models.
      </p>

      <h2>Who else processes it</h2>
      <ul>
        <li>Hetzner (Germany): servers and database.</li>
        <li>Google: sign-in and the Google features you connect.</li>
        <li>Anthropic and OpenAI: AI features such as meeting titles, voice dictation and search. Only the text or audio needed for that request is sent, and their APIs do not train on it.</li>
        <li>Stripe: payments.</li>
        <li>Our email provider: sign-in links and account emails.</li>
      </ul>
      <p>
        The AI client you connect (for example Claude) reads and writes your Kogno on your instructions. Its own
        privacy policy applies to what you tell it.
      </p>

      <h2>Cookies and analytics</h2>
      <p>
        We use one cookie to keep you signed in. Visits to the public pages are counted with Plausible, which
        uses no cookies and stores no personal data.
      </p>

      <h2>How long we keep it</h2>
      <p>
        While your account is open. When you delete it, your data is removed within 30 days, except what the
        law makes us keep, such as invoices.
      </p>

      <h2>Your rights</h2>
      <p>
        You can see, correct, export and delete your data from the app, and ask us for anything else at
        {contact}. You can also complain to the Portuguese data protection authority (CNPD).
      </p>
    </LegalPage>
  )
}
