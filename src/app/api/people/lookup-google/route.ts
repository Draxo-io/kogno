import { NextRequest, NextResponse } from "next/server"
import { getOptionalSession } from "@/lib/session"
import { getGoogleAccount, googleFetch } from "@/lib/google-token"

export async function GET(req: NextRequest) {
  const email = req.nextUrl.searchParams.get("email")
  if (!email) return NextResponse.json({ error: "no_email" }, { status: 400 })

  const session = await getOptionalSession()
  if (!session?.user?.id) return NextResponse.json({ error: "unauthenticated" }, { status: 401 })

  const userId = session.user.id as string
  const account = await getGoogleAccount(userId)
  if (!account || !account.scope?.includes("contacts")) {
    return NextResponse.json({ error: "contacts_scope_missing" }, { status: 403 })
  }

  const searchUrl = new URL("https://people.googleapis.com/v1/people:searchContacts")
  searchUrl.searchParams.set("query", email)
  searchUrl.searchParams.set("readMask", "names,emailAddresses,phoneNumbers,photos,organizations,biographies,urls")
  searchUrl.searchParams.set("sources", "READ_SOURCE_TYPE_CONTACT")

  // The token is refreshed and the call retried on 401
  const googleRes = await googleFetch(userId, searchUrl)
  if (!googleRes) return NextResponse.json({ error: "no_token" }, { status: 403 })

  if (!googleRes.ok) {
    return NextResponse.json({ error: "google_error" }, { status: 502 })
  }

  const data = await googleRes.json()
  const contact = data.results?.[0]?.person
  if (!contact) return NextResponse.json({ error: "not_found" }, { status: 404 })

  const name = contact.names?.find((n: { metadata?: { primary?: boolean }; displayName?: string }) => n.metadata?.primary)?.displayName
    ?? contact.names?.[0]?.displayName
    ?? null

  const photo = contact.photos?.find((p: { metadata?: { primary?: boolean }; url?: string }) => p.metadata?.primary)?.url
    ?? contact.photos?.[0]?.url
    ?? null

  const org = contact.organizations?.[0]
  const bio = contact.biographies?.[0]?.value ?? null

  const phones: { label: string; value: string }[] = (contact.phoneNumbers ?? [])
    .map((p: { type?: string; canonicalForm?: string; value?: string }) => ({
      label: p.type ?? "mobile",
      value: p.canonicalForm ?? p.value ?? "",
    }))
    .filter((p: { value: string }) => p.value)

  const emails: { label: string; value: string }[] = (contact.emailAddresses ?? [])
    .map((e: { type?: string; value?: string }) => ({ label: e.type ?? "other", value: e.value ?? "" }))
    .filter((e: { value: string }) => e.value)

  const urls: { type?: string; value?: string }[] = contact.urls ?? []
  const linkedin = urls.find((u) => u.value?.includes("linkedin"))?.value ?? null
  const twitter = urls.find((u) => u.type === "twitter" || u.value?.includes("twitter.com") || u.value?.includes("x.com"))?.value ?? null

  return NextResponse.json({
    name,
    photo,
    phone: phones[0]?.value ?? null,
    phones: phones.slice(1),
    emails: emails.filter((e) => e.value.toLowerCase() !== email.toLowerCase()),
    company: org?.name ?? null,
    title: org?.title ?? null,
    bio,
    linkedin,
    twitter,
  })
}
