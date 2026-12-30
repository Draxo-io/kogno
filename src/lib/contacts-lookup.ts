import { getOptionalSession } from "./session"
import { googlePhotoUrl } from "./avatar-sources"
import { googleFetch } from "./google-token"

export interface ContactInfo {
  name?: string
  phone?: string
  company?: string
  title?: string
  avatarUrl?: string
}

/**
 * Looks up a person by email in the authenticated user's Google contacts.
 * Returns enriched contact data if found, empty object otherwise.
 */
export async function lookupEmailInContacts(email: string): Promise<ContactInfo> {
  const session = await getOptionalSession()
  if (!session?.user?.id) return {}
  try {
    return await lookupGoogle(session.user.id, email)
  } catch {
    return {}
  }
}

async function lookupGoogle(userId: string, email: string): Promise<ContactInfo> {
  const url =
    `https://people.googleapis.com/v1/people:searchContacts` +
    `?query=${encodeURIComponent(email)}` +
    `&readMask=names,emailAddresses,phoneNumbers,organizations,photos` +
    `&sources=READ_SOURCE_TYPE_CONTACT`

  const res = await googleFetch(userId, url)
  if (!res?.ok) return {}

  const data = await res.json()
  for (const result of data.results ?? []) {
    const p = result.person ?? {}
    const emails: { value?: string }[] = p.emailAddresses ?? []
    if (!emails.some((e) => e.value?.toLowerCase() === email.toLowerCase())) continue

    return {
      name: p.names?.[0]?.displayName,
      phone: p.phoneNumbers?.[0]?.value,
      company: p.organizations?.[0]?.name,
      title: p.organizations?.[0]?.title,
      avatarUrl: googlePhotoUrl(p.photos) ?? undefined,
    }
  }
  return {}
}
