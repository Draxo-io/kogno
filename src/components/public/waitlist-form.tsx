import { joinWaitlistAction } from "@/app/actions/waitlist"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** L10: waitlist sign-up. `state` is the ?waitlist= the action redirects back with. */
export function WaitlistForm({ state }: { state?: string }) {
  if (state === "joined") {
    return (
      <p role="status" className="rounded-md bg-primary/10 px-4 py-3 text-center text-[14px] leading-relaxed">
        You are on the list. We will email you when your place in the beta is ready.
      </p>
    )
  }
  return (
    <form action={joinWaitlistAction} className="flex flex-col gap-3">
      {state === "limited" && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-center text-[13px] text-destructive">
          Too many sign-ups from this network. Please try again in an hour.
        </p>
      )}
      {state === "invalid" && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-center text-[13px] text-destructive">
          That email address doesn&apos;t look right. Please check it.
        </p>
      )}
      <label htmlFor="waitlist-email" className="text-[13px] font-medium">Email</label>
      <Input id="waitlist-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" className="h-10 text-[14px]" />
      <label htmlFor="waitlist-use" className="text-[13px] font-medium">
        What would you use it for? <span className="font-normal text-muted-foreground">(optional)</span>
      </label>
      <textarea
        id="waitlist-use"
        name="useCase"
        rows={3}
        maxLength={500}
        placeholder="Keeping track of client meetings with Claude…"
        className="rounded-md border border-input bg-transparent px-3 py-2 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      />
      {/* Honeypot: hidden from people, filled by bots. */}
      <div aria-hidden className="absolute left-[-9999px] h-px w-px overflow-hidden">
        <label htmlFor="waitlist-website">Website</label>
        <input id="waitlist-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <input type="hidden" name="source" value="landing" />
      <Button type="submit" className="mt-1 h-10 text-[14px] font-medium">Join the waitlist</Button>
      <p className="text-center text-[12px] text-muted-foreground">
        We only use your email for the beta. See the <a href="/privacy" className="underline underline-offset-2">privacy policy</a>.
      </p>
    </form>
  )
}
