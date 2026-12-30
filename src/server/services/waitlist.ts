import { prisma } from "@/lib/prisma"

/**
 * L10: the cloud beta waitlist. Joining twice is not an error and doesn't
 * say whether the address was already there (no address enumeration).
 */

export type WaitlistResult = "joined" | "invalid"

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const USE_CASE_MAX = 500

export function normaliseWaitlistEmail(raw: unknown): string | null {
  const email = String(raw ?? "").trim().toLowerCase()
  return email.length <= 254 && EMAIL.test(email) ? email : null
}

export async function joinWaitlist(input: { email: unknown; useCase?: unknown; source?: unknown }): Promise<WaitlistResult> {
  const email = normaliseWaitlistEmail(input.email)
  if (!email) return "invalid"
  const useCase = String(input.useCase ?? "").trim().slice(0, USE_CASE_MAX) || null
  const source = String(input.source ?? "").trim().slice(0, 64) || null
  try {
    await prisma.waitlistEntry.create({ data: { email, useCase, source } })
  } catch (e) {
    // Already on the list: same answer as a new sign-up.
    if ((e as { code?: string } | null)?.code !== "P2002") throw e
  }
  return "joined"
}
