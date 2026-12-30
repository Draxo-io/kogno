"use client"

import { AppShell } from "./app-shell"

/** Drops everything the service worker (or an older one) cached for this account. */
export async function clearClientCaches(): Promise<void> {
  if (typeof caches === "undefined") return
  try {
    const keys = await caches.keys()
    await Promise.all(keys.map((k) => caches.delete(k)))
  } catch {
    // Cache Storage unavailable (private mode): nothing to clear.
  }
}

/**
 * The app shell for a signed-in user. Signing out first clears Cache Storage on
 * this device, then runs the server action (which ends the session and
 * redirects to /login).
 */
export function SignedInShell({
  onSignOut,
  user,
  children,
}: {
  onSignOut: () => Promise<void>
  user: { name?: string; email?: string; image?: string }
  children: React.ReactNode
}) {
  async function signOut() {
    await clearClientCaches()
    await onSignOut()
  }
  return (
    <AppShell onSignOut={signOut} user={user}>
      {children}
    </AppShell>
  )
}
