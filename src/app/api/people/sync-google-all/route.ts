import { NextResponse } from "next/server"
import { normaliseName, phoneKey, phoneKeys } from "@/lib/people-dedup"
import { getGoogleAccount, getGoogleToken, googleFetch } from "@/lib/google-token"
import { uniqueThreeLetterCode } from "@/server/services/people"
import { googlePhotoUrl } from "@/lib/avatar-sources"
import { prisma } from "@/lib/prisma"
import { getOptionalSession, getWorkspaceId } from "@/lib/session"

// READ-ONLY sync from Google Contacts → Kogno.
// Never writes back to Google. Never modifies Google data.

type GooglePerson = {
  resourceName?: string
  names?: { metadata?: { primary?: boolean }; displayName?: string }[]
  emailAddresses?: { type?: string; value?: string }[]
  phoneNumbers?: { type?: string; canonicalForm?: string; value?: string }[]
  photos?: { metadata?: { primary?: boolean }; url?: string; default?: boolean }[]
  organizations?: { name?: string; title?: string }[]
  biographies?: { value?: string }[]
  urls?: { type?: string; value?: string }[]
}

const PERSON_FIELDS = "names,emailAddresses,phoneNumbers,photos,organizations,biographies,urls"

// Generic paginated fetcher; googleFetch refreshes the token on 401 mid-loop.
async function fetchPaginated(
  userId: string,
  baseUrl: string,
  extraParams: Record<string, string>,
  resultKey: string,
): Promise<GooglePerson[]> {
  const results: GooglePerson[] = []
  let pageToken: string | undefined

  do {
    const url = new URL(baseUrl)
    for (const [k, v] of Object.entries(extraParams)) url.searchParams.set(k, v)
    url.searchParams.set("pageSize", "1000")
    if (pageToken) url.searchParams.set("pageToken", pageToken)

    const res = await googleFetch(userId, url)
    if (!res?.ok) break

    const data = await res.json()
    results.push(...((data[resultKey] ?? []) as GooglePerson[]))
    pageToken = data.nextPageToken
  } while (pageToken)

  return results
}

// Fetches from both endpoints:
// 1. people/me/connections — explicit contacts (main list)
// 2. otherContacts         — contacts Gmail adds automatically ("Other contacts")
async function fetchAllContacts(userId: string): Promise<GooglePerson[]> {
  const [connections, otherContacts] = await Promise.all([
    fetchPaginated(userId, "https://people.googleapis.com/v1/people/me/connections", { personFields: PERSON_FIELDS }, "connections"),
    // otherContacts requires contacts.other.readonly scope — silently returns [] if missing
    fetchPaginated(userId, "https://people.googleapis.com/v1/otherContacts", { readMask: PERSON_FIELDS }, "otherContacts"),
  ])

  // Deduplicate by resourceName before merging
  const seen = new Set(connections.map((c) => c.resourceName).filter(Boolean))
  const uniqueOthers = otherContacts.filter((c) => c.resourceName && !seen.has(c.resourceName))

  return [...connections, ...uniqueOthers]
}

export async function POST() {
  const workspaceId = await getWorkspaceId()
  const session = await getOptionalSession()

  const userId = session!.user!.id as string
  const account = await getGoogleAccount(userId)
  if (!account) return NextResponse.json({ error: "no_google_account" }, { status: 403 })
  if (!account.scope?.includes("contacts")) {
    return NextResponse.json({ error: "contacts_scope_missing" }, { status: 403 })
  }
  if (!(await getGoogleToken(userId))) return NextResponse.json({ error: "no_token" }, { status: 403 })

  // Fetch all contacts (token refreshed mid-pagination when needed)
  const googleContacts = await fetchAllContacts(userId)

  if (googleContacts.length === 0) {
    return NextResponse.json({ error: "no_contacts_returned" }, { status: 502 })
  }

  // Load existing people to avoid duplicates
  const existingPeople = await prisma.person.findMany({
    where: { workspaceId },
    select: { id: true, name: true, email: true, googleContactId: true, threeLetterCode: true, phone: true, phones: true, archivedAt: true },
  })

  const existingByGoogleId = new Map(
    existingPeople.filter((p) => p.googleContactId).map((p) => [p.googleContactId!, p])
  )
  const existingByEmail = new Map(
    existingPeople.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p])
  )
  // Active people by phone (last 9 digits), so a contact saved by hand — or
  // from a meeting — gets linked to its Google twin instead of duplicated.
  const existingByPhone = new Map<string, (typeof existingPeople)[number]>()
  for (const p of existingPeople) {
    if (p.archivedAt) continue
    for (const k of phoneKeys(p)) if (!existingByPhone.has(k)) existingByPhone.set(k, p)
  }
  const takenCodes = new Set(existingPeople.map((p) => p.threeLetterCode))

  const now = new Date()
  let created = 0
  let updated = 0
  let skipped = 0

  for (const contact of googleContacts) {
    const resourceName = contact.resourceName
    if (!resourceName) continue

    const emails: { label: string; value: string }[] = (contact.emailAddresses ?? [])
      .map((e) => ({ label: e.type ?? "other", value: (e.value ?? "").toLowerCase().trim() }))
      .filter((e) => e.value)

    const phones: { label: string; value: string }[] = (contact.phoneNumbers ?? [])
      .map((p) => ({ label: p.type ?? "mobile", value: p.canonicalForm ?? p.value ?? "" }))
      .filter((p) => p.value)

    // Build display name — fall back to email prefix or phone if no name field
    const rawName =
      contact.names?.find((n) => n.metadata?.primary)?.displayName ??
      contact.names?.[0]?.displayName

    const primaryEmail = emails[0]?.value ?? null
    const additionalEmails = emails.slice(1)
    const primaryPhone = phones[0]?.value ?? null

    const displayName =
      rawName ??
      (primaryEmail ? primaryEmail.split("@")[0].replace(/[._-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : null) ??
      primaryPhone ??
      null

    // Skip only if absolutely no identifying info
    if (!displayName) { skipped++; continue }

    // PPL-01: Google's generated letter placeholder is not a photo.
    const photo = googlePhotoUrl(contact.photos)

    const org = contact.organizations?.[0]
    const bio = contact.biographies?.[0]?.value ?? null
    const urls = contact.urls ?? []
    const linkedin = urls.find((u) => u.value?.includes("linkedin"))?.value ?? null
    const twitter = urls.find(
      (u) => u.type === "twitter" || u.value?.includes("twitter.com") || u.value?.includes("x.com")
    )?.value ?? null
    const additionalPhones = phones.slice(1)

    // Check if already exists by googleContactId, email, or normalised name
    const existingByGoogle = existingByGoogleId.get(resourceName)
    const existingByMail = primaryEmail ? existingByEmail.get(primaryEmail) : undefined
    // Same rule as everywhere else: an identical normalised full name links.
    const normDisplay = normaliseName(displayName)
    const existingByName = existingPeople.find((p) => p.name && normaliseName(p.name) === normDisplay)
    const existingByTel = phones.map((p) => phoneKey(p.value)).map((k) => (k ? existingByPhone.get(k) : undefined)).find(Boolean)
    const existing = existingByGoogle ?? existingByMail ?? existingByTel ?? existingByName

    if (existing) {
      // Update existing — only fields that come from Google
      // Never overwrites user-edited bio if Google bio is empty
      await prisma.person.update({
        where: { id: existing.id },
        data: {
          googleContactId: resourceName,
          googleSyncedAt: now,
          ...(photo && { avatarUrl: photo, avatarSource: "GOOGLE" }),
          ...(primaryEmail && { email: primaryEmail }),
          ...(primaryPhone && { phone: primaryPhone }),
          ...(org?.name && { company: org.name }),
          ...(org?.title && { title: org.title }),
          ...(bio && { bio }),
          ...(linkedin && { linkedin }),
          ...(twitter && { twitter }),
          emails: additionalEmails.length > 0 ? additionalEmails : undefined,
          phones: additionalPhones.length > 0 ? additionalPhones : undefined,
        },
      })
      updated++
    } else {
      // Create new — imported, hidden by default
      const threeLetterCode = await uniqueThreeLetterCode(workspaceId, displayName, takenCodes)
      takenCodes.add(threeLetterCode)

      await prisma.person.create({
        data: {
          workspaceId,
          name: displayName,
          email: primaryEmail,
          phone: primaryPhone,
          company: org?.name ?? null,
          title: org?.title ?? null,
          bio,
          linkedin,
          twitter,
          // No Google photo: the avatar job looks for one (PPL-01).
          ...(photo && { avatarUrl: photo, avatarSource: "GOOGLE" }),
          googleContactId: resourceName,
          importedFromGoogle: true,
          createdVia: "IMPORT",
          googleSyncedAt: now,
          threeLetterCode,
          emails: additionalEmails.length > 0 ? additionalEmails : [],
          phones: additionalPhones.length > 0 ? additionalPhones : [],
        },
      })

      // Add to email index for dedup within this batch
      if (primaryEmail) existingByEmail.set(primaryEmail, { id: "", name: displayName, email: primaryEmail, googleContactId: resourceName, threeLetterCode, phone: primaryPhone, phones: [], archivedAt: null })
      created++
    }
  }

  return NextResponse.json({
    total: googleContacts.length,
    created,
    updated,
    skipped,
  })
}
