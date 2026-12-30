import Link from "next/link"
import { REPO_URL, SiteChrome } from "./site-chrome"
import { PLANS } from "./plans"
import { WaitlistForm } from "./waitlist-form"

/** What you say to Claude, and what Kogno does with it. */
const EXAMPLES: { say: string; does: string }[] = [
  { say: "What did I agree with Ana last week?", does: "Finds the meeting note and the tasks still open with her." },
  { say: "Bruno will send the wireframes by Friday.", does: "Saves a follow-up in his name and reminds you when it is due." },
  { say: "Prepare the agenda for the Globex call.", does: "Drafts the points from the last meeting and what is pending." },
  { say: "Plan my focus hours for next week.", does: "Splits each project's weekly goal into a block of time per day." },
]

/** A meeting from start to end: the idea the app is built on. */
const MEETING: { when: string; title: string; text: string }[] = [
  { when: "Before", title: "Start the agenda early", text: "Write down what you want to raise as it comes to mind, even if the meeting has no date yet." },
  { when: "During", title: "Follow it, point by point", text: "The agenda keeps you on topic and nothing gets forgotten. Earlier minutes and the tasks still open with that project and those people sit next to it." },
  { when: "During", title: "Write the task where it was agreed", text: "New tasks are added on the same screen. They are already in your task list, so there is nothing to copy over from the minutes." },
  { when: "After", title: "Go back to where it came from", text: "Each of those tasks links to its meeting, so weeks later you can still see why it exists." },
]

const PARTS: { title: string; text: string }[] = [
  { title: "Today", text: "What is late, what is due and the projects you set time aside for." },
  { title: "Tasks and follow-ups", text: "Your own work, kept apart from what other people promised you." },
  { title: "Notes", text: "Markdown notes and minutes, linked to projects and people, searchable by meaning." },
  { title: "People", text: "Who someone is, what you talked about and what is open between you." },
  { title: "Goals, focus and tracks", text: "Hours per project, a plan for the week and step-by-step tracks." },
  { title: "Routines, journal and milestones", text: "Things that repeat, what happened and the dates worth keeping." },
]

const INSTALL = `git clone ${REPO_URL}.git
cd kogno
cp .env.example .env   # set the secrets and a sign-in method
docker compose up -d`

export function Landing({ plans = false, waitlist }: { plans?: boolean; waitlist?: string }) {
  return (
    <SiteChrome>
      <section className="mx-auto max-w-5xl px-4 pt-14 sm:px-6 sm:pt-20">
        <h1 className="max-w-3xl text-[32px] font-semibold leading-[1.12] tracking-tight sm:text-[44px]">
          Most tasks start in a conversation
        </h1>
        <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-muted-foreground">
          Kogno is a second brain built around meetings and calls. You prepare the agenda, take the minutes and
          write down the tasks in one place, and each task remembers the meeting it came from. Claude can read
          and write all of it. Open source, on your own server.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <a href={REPO_URL} className="rounded-md bg-primary px-4 py-2.5 text-[14px] font-medium text-primary-foreground hover:opacity-90">
            View on GitHub
          </a>
          <a href={`${REPO_URL}/blob/main/docs/self-hosting.md`} className="rounded-md border border-border px-4 py-2.5 text-[14px] font-medium hover:bg-accent hover:text-accent-foreground">
            Self-hosting guide
          </a>
        </div>
        <img
          src="/screenshots/meeting.png"
          alt="A meeting in progress: the agenda with notes under each point, and beside it the tasks agreed, earlier minutes and open tasks"
          width={1440}
          height={900}
          className="mt-12 h-auto w-full rounded-md border border-border"
        />
      </section>

      <section className="mx-auto max-w-5xl px-4 pt-16 sm:px-6">
        <h2 className="text-[22px] font-semibold tracking-tight">One screen for the whole meeting</h2>
        <ol className="mt-5 border-t border-border">
          {MEETING.map((m) => (
            <li key={m.title} className="grid gap-1 border-b border-border py-4 text-[14px] leading-relaxed sm:grid-cols-[5rem_1fr_1.6fr] sm:gap-8">
              <span className="text-muted-foreground">{m.when}</span>
              <h3 className="font-semibold">{m.title}</h3>
              <p className="text-muted-foreground">{m.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto max-w-5xl px-4 pt-16 sm:px-6">
        <h2 className="text-[22px] font-semibold tracking-tight">Ask Claude, or tell it</h2>
        <dl className="mt-5 border-t border-border">
          {EXAMPLES.map((e) => (
            <div key={e.say} className="grid gap-1 border-b border-border py-3.5 text-[14px] leading-relaxed sm:grid-cols-2 sm:gap-8">
              <dt className="font-medium">&ldquo;{e.say}&rdquo;</dt>
              <dd className="text-muted-foreground">{e.does}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 max-w-2xl text-[14px] leading-relaxed text-muted-foreground">
          Works with claude.ai and the Claude apps over OAuth, and with Claude Code and other MCP clients on your machine.
        </p>
      </section>

      <section className="mx-auto max-w-5xl px-4 pt-16 sm:px-6">
        <h2 className="text-[22px] font-semibold tracking-tight">In the app</h2>
        <div className="mt-5 grid gap-8 lg:grid-cols-[1fr_1.35fr] lg:gap-10">
          <dl className="space-y-4">
            {PARTS.map((p) => (
              <div key={p.title}>
                <dt className="text-[14px] font-semibold">{p.title}</dt>
                <dd className="mt-0.5 text-[14px] leading-relaxed text-muted-foreground">{p.text}</dd>
              </div>
            ))}
          </dl>
          <img
            src="/screenshots/today.png"
            alt="The Today page with late tasks, tasks for the day and focus time per project"
            width={1440}
            height={900}
            loading="lazy"
            className="h-auto w-full self-start rounded-md border border-border"
          />
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
        <h2 className="text-[22px] font-semibold tracking-tight">Run it on your own server</h2>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-muted-foreground">
          You need Docker. The app runs without Google, OpenAI or Anthropic keys; they add calendar, dictation
          and search by meaning.
        </p>
        <pre className="mt-5 overflow-x-auto rounded-md border border-border bg-card p-4 font-mono text-[13px] leading-relaxed">{INSTALL}</pre>
      </section>

      {plans && (
        <section className="border-t border-border">
          <div className="mx-auto grid max-w-5xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-2">
            <div>
              <h2 className="mb-3 text-[22px] font-semibold tracking-tight">Pricing</h2>
              <ul className="space-y-2 text-[14px]">
                {PLANS.map((p) => (
                  <li key={p.id} className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
                    <span>{p.name}</span>
                    <span className="text-muted-foreground">
                      {p.price} {p.cadence}
                    </span>
                  </li>
                ))}
              </ul>
              <Link href="/pricing" className="mt-4 inline-block text-[14px] font-medium text-primary hover:underline">
                Compare plans
              </Link>
            </div>
            <div id="waitlist">
              <h2 className="mb-3 text-[22px] font-semibold tracking-tight">Join the waitlist</h2>
              <p className="mb-6 text-[14px] leading-relaxed text-muted-foreground">
                The hosted version opens to a few people at a time. Leave your email and we will write when there is a place.
              </p>
              <WaitlistForm state={waitlist} />
            </div>
          </div>
        </section>
      )}
    </SiteChrome>
  )
}
