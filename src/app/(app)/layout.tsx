import { getSession } from "@/lib/session"
import { signOutAction } from "@/app/actions/sign-out"
import { SignedInShell } from "@/components/signed-in-shell"
import { VersionWatcher } from "@/components/version-watcher"
import { DeletionPending } from "@/components/account/deletion-pending"
import { getDeletionState } from "@/server/services/account-deletion"

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()

  // L13: an account waiting to be purged shows only the pending-deletion screen.
  const deletion = session.user.workspaceId ? await getDeletionState(session.user.workspaceId) : null
  if (deletion) return <DeletionPending purgeAt={deletion.purgeAt} onSignOut={signOutAction} />

  // The browser's Cache Storage is cleared client-side (SignedInShell) before
  // signOutAction runs: a server action can't reach it.
  const user = {
    name: session.user.name ?? undefined,
    email: session.user.email ?? undefined,
    image: session.user.image ?? undefined,
  }

  return (
    <SignedInShell onSignOut={signOutAction} user={user}>
      {children}
      <VersionWatcher />
    </SignedInShell>
  )
}
