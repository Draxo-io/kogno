/**
 * L12: who may use this instance.
 *
 * By default it's ALLOWED_EMAILS (AUTH-06, see auth-policy.ts). With
 * FEATURE_WAITLIST_ACCESS on (the hosted cloud's beta), the instance is closed
 * to everyone except addresses in ALLOWED_EMAILS and waitlist entries that
 * were invited (scripts/waitlist.ts invite). Setting an entry back to
 * "pending" closes that account's next request, like removing it from
 * ALLOWED_EMAILS does.
 */
import { prisma } from "./prisma"
import { isEmailAllowed, parseAllowedEmails } from "./auth-policy"

const ON = new Set(["true", "1", "on", "yes"])

export function waitlistAccessEnabled(): boolean {
  return ON.has(process.env.FEATURE_WAITLIST_ACCESS?.trim().toLowerCase() ?? "")
}

export async function canAccess(email: string | null | undefined): Promise<boolean> {
  if (!waitlistAccessEnabled()) return isEmailAllowed(email)
  const address = email?.trim().toLowerCase()
  if (!address) return false
  if (parseAllowedEmails(process.env.ALLOWED_EMAILS).includes(address)) return true
  const entry = await prisma.waitlistEntry.findUnique({ where: { email: address }, select: { status: true } })
  return entry?.status === "invited"
}
