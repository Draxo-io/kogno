import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { lookupEmailInContacts } from "@/lib/contacts-lookup"
import { findOrCreatePersonByEmail } from "@/server/services/people"

/**
 * POST /api/people/lookup
 * Body: { email: string }
 * Returns the person with this email, or creates one enriched from the
 * user's Google contacts (name derived from the email prefix otherwise).
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { email } = await req.json()

  if (typeof email !== "string" || !email.trim()) {
    return NextResponse.json({ error: "Email required" }, { status: 400 })
  }

  const normalized = email.trim().toLowerCase()
  const { person, created } = await findOrCreatePersonByEmail(
    workspaceId,
    normalized,
    // Google contacts are only queried when the person is new.
    () => lookupEmailInContacts(normalized),
  )
  return NextResponse.json(person, { status: created ? 201 : 200 })
}
