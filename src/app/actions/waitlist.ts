"use server"

import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { cloudPlansEnabled } from "@/lib/features"
import { joinWaitlist } from "@/server/services/waitlist"
import { checkRateLimit } from "@/server/rate-limit"
import { clientIp } from "@/server/client-ip"

/**
 * L10: the landing page's waitlist form. "website" is a honeypot: people
 * don't see it, form-filling bots do, and they get the success page.
 * L14: 5 sign-ups in a row per IP, then 5 an hour.
 */
export async function joinWaitlistAction(formData: FormData): Promise<void> {
  if (!cloudPlansEnabled()) redirect("/")
  const bot = String(formData.get("website") ?? "") !== ""
  if (!bot && !(await checkRateLimit(`ip:${clientIp(await headers())}`, "waitlistJoin")).ok) redirect("/?waitlist=limited#waitlist")
  const result = bot
    ? "joined"
    : await joinWaitlist({ email: formData.get("email"), useCase: formData.get("useCase"), source: formData.get("source") })
  redirect(`/?waitlist=${result}#waitlist`)
}
