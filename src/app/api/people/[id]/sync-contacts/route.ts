import { googlePhotoUrl } from "@/lib/avatar-sources"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getOptionalSession, getWorkspaceId } from "@/lib/session"
import { getGoogleAccount, googleFetch } from "@/lib/google-token"

// ─── Google Contacts Fetch ─────────────────────────────────

function contactSearchUrl(email: string): URL {
  const url = new URL("https://people.googleapis.com/v1/people:searchContacts")
  url.searchParams.set("query", email)
  url.searchParams.set("readMask", "names,emailAddresses,phoneNumbers,photos,organizations,biographies,urls")
  url.searchParams.set("sources", "READ_SOURCE_TYPE_CONTACT")
  return url
}

function parseGoogleContact(contact: Record<string, unknown>) {
  // PPL-01: Google's generated letter placeholder is not a photo.
  const photo = googlePhotoUrl(contact.photos as { metadata?: { primary?: boolean }; url?: string; default?: boolean }[] | undefined)
  const org = (contact.organizations as { name?: string; title?: string }[] | undefined)?.[0]
  const bio = (contact.biographies as { value?: string }[] | undefined)?.[0]?.value ?? null

  const googleEmails: { label: string; value: string }[] =
    ((contact.emailAddresses ?? []) as { type?: string; value?: string }[])
      .map((e) => ({ label: e.type ?? "other", value: e.value ?? "" }))
      .filter((e) => e.value)

  const googlePhones: { label: string; value: string }[] =
    ((contact.phoneNumbers ?? []) as { type?: string; canonicalForm?: string; value?: string }[])
      .map((p) => ({ label: p.type ?? "mobile", value: p.canonicalForm ?? p.value ?? "" }))
      .filter((p) => p.value)

  const urls = (contact.urls ?? []) as { type?: string; value?: string }[]
  const linkedin = urls.find((u) => u.value?.includes("linkedin"))?.value ?? null
  const twitter = urls.find((u) => u.type === "twitter" || u.value?.includes("twitter.com") || u.value?.includes("x.com"))?.value ?? null

  return { photo, company: org?.name ?? null, title: org?.title ?? null, bio, emails: googleEmails, phones: googlePhones, linkedin, twitter, resourceName: (contact.resourceName as string) ?? null }
}

// ─── Main Handler ──────────────────────────────────────────

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const session = await getOptionalSession()
  const userId = session!.user!.id as string

  const person = await prisma.person.findFirst({ where: { id, workspaceId } })
  if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (!person.email) return NextResponse.json({ error: "no_email" }, { status: 400 })

  const googleAccount = await getGoogleAccount(userId)
  if (googleAccount) {
    return syncWithGoogle(userId, googleAccount, person, id)
  }

  return NextResponse.json({ error: "no_provider", message: "No Google account linked" }, { status: 403 })
}

// ─── Google Sync ───────────────────────────────────────────

async function syncWithGoogle(
  userId: string,
  account: { scope: string | null },
  person: { email: string | null; phone: string | null },
  personId: string
) {
  if (!account.scope?.includes("contacts")) {
    return NextResponse.json({ error: "contacts_scope_missing" }, { status: 403 })
  }

  // The token is refreshed and the call retried on 401
  const res = await googleFetch(userId, contactSearchUrl(person.email!))
  if (!res) return NextResponse.json({ error: "no_token" }, { status: 403 })

  if (!res.ok) {
    if (res.status === 401) return NextResponse.json({ error: "token_expired" }, { status: 401 })
    const body = await res.text().catch(() => "")
    return NextResponse.json({ error: "google_error", detail: body }, { status: 502 })
  }

  const data = await res.json()
  const contact = data.results?.[0]?.person
  if (!contact) return NextResponse.json({ error: "not_found" }, { status: 404 })

  const parsed = parseGoogleContact(contact)
  return applyContactData(personId, person, parsed, "google", parsed.resourceName ?? null)
}

// ─── Apply Data ────────────────────────────────────────────

async function applyContactData(
  personId: string,
  person: { email: string | null; phone: string | null },
  parsed: {
    photo: string | null
    company: string | null
    title: string | null
    bio: string | null
    emails: { label: string; value: string }[]
    phones: { label: string; value: string }[]
    linkedin: string | null
    twitter: string | null
  },
  provider: string,
  contactId: string | null | undefined
) {
  const primaryEmail = parsed.emails[0]?.value ?? person.email
  const additionalEmails = parsed.emails.slice(1)
  const primaryPhone = parsed.phones[0]?.value ?? person.phone ?? null
  const additionalPhones = parsed.phones.slice(1)

  const updated = await prisma.person.update({
    where: { id: personId },
    data: {
      ...(parsed.photo && { avatarUrl: parsed.photo, avatarSource: "GOOGLE", avatarCheckedAt: new Date() }),
      email: primaryEmail,
      ...(primaryPhone && { phone: primaryPhone }),
      ...(parsed.company && { company: parsed.company }),
      ...(parsed.title && { title: parsed.title }),
      ...(parsed.bio && { bio: parsed.bio }),
      ...(parsed.linkedin && { linkedin: parsed.linkedin }),
      ...(parsed.twitter && { twitter: parsed.twitter }),
      googleContactId: contactId ?? null,
      emails: additionalEmails.length > 0 ? additionalEmails : [],
      phones: additionalPhones.length > 0 ? additionalPhones : [],
    },
  })

  return NextResponse.json({ ...updated, _syncProvider: provider })
}
