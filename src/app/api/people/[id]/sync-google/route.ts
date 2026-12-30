import { googlePhotoUrl } from "@/lib/avatar-sources"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getOptionalSession, getWorkspaceId } from "@/lib/session"
import { getGoogleAccount, googleFetch } from "@/lib/google-token"

function contactSearchUrl(email: string): URL {
  const url = new URL("https://people.googleapis.com/v1/people:searchContacts")
  url.searchParams.set("query", email)
  url.searchParams.set("readMask", "names,emailAddresses,phoneNumbers,photos,organizations,biographies,urls")
  url.searchParams.set("sources", "READ_SOURCE_TYPE_CONTACT")
  return url
}

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const session = await getOptionalSession()

  const person = await prisma.person.findFirst({ where: { id, workspaceId } })
  if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (!person.email) return NextResponse.json({ error: "no_email" }, { status: 400 })

  const userId = session!.user!.id as string
  const account = await getGoogleAccount(userId)
  if (!account) {
    return NextResponse.json({ error: "no_token" }, { status: 403 })
  }
  if (!account.scope?.includes("contacts")) {
    return NextResponse.json({ error: "contacts_scope_missing" }, { status: 403 })
  }

  // Call Google People API (the token is refreshed and the call retried on 401)
  const googleRes = await googleFetch(userId, contactSearchUrl(person.email))
  if (!googleRes) return NextResponse.json({ error: "no_token" }, { status: 403 })

  if (!googleRes.ok) {
    if (googleRes.status === 401) {
      return NextResponse.json({ error: "token_expired" }, { status: 401 })
    }
    const body = await googleRes.text().catch(() => "")
    console.error("Google People API error", googleRes.status, body)
    return NextResponse.json({ error: "google_error", detail: body }, { status: 502 })
  }

  const data = await googleRes.json()
  const contact = data.results?.[0]?.person
  if (!contact) return NextResponse.json({ error: "not_found_in_google" }, { status: 404 })

  // PPL-01: Google's generated letter placeholder is not a photo.
  const photo = googlePhotoUrl(contact.photos)
  const org = contact.organizations?.[0]
  const bio = contact.biographies?.[0]?.value ?? null

  const googleEmails: { label: string; value: string }[] = (contact.emailAddresses ?? [])
    .map((e: { type?: string; value?: string }) => ({ label: e.type ?? "other", value: e.value ?? "" }))
    .filter((e: { value: string }) => e.value)

  const googlePhones: { label: string; value: string }[] = (contact.phoneNumbers ?? [])
    .map((p: { type?: string; canonicalForm?: string; value?: string }) => ({
      label: p.type ?? "mobile",
      value: p.canonicalForm ?? p.value ?? "",
    }))
    .filter((p: { value: string }) => p.value)

  const urls: { type?: string; value?: string }[] = contact.urls ?? []
  const linkedin = urls.find((u) => u.value?.includes("linkedin"))?.value ?? null
  const twitter =
    urls.find((u) => u.type === "twitter" || u.value?.includes("twitter.com") || u.value?.includes("x.com"))
      ?.value ?? null

  const primaryEmail = googleEmails[0]?.value ?? person.email
  const additionalEmails = googleEmails.slice(1)
  const primaryPhone = googlePhones[0]?.value ?? person.phone ?? null
  const additionalPhones = googlePhones.slice(1)

  const updated = await prisma.person.update({
    where: { id },
    data: {
      ...(photo && { avatarUrl: photo, avatarSource: "GOOGLE", avatarCheckedAt: new Date() }),
      email: primaryEmail,
      ...(primaryPhone && { phone: primaryPhone }),
      ...(org?.name && { company: org.name }),
      ...(org?.title && { title: org.title }),
      ...(bio && { bio }),
      ...(linkedin && { linkedin }),
      ...(twitter && { twitter }),
      googleContactId: contact.resourceName ?? null,
      emails: additionalEmails.length > 0 ? additionalEmails : [],
      phones: additionalPhones.length > 0 ? additionalPhones : [],
    },
  })

  return NextResponse.json(updated)
}
