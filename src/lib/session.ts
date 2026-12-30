import { cache } from "react"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { auth } from "./auth"
import { prisma } from "./prisma"
import { canAccess } from "./access"

export interface AppSession {
  user: {
    id: string
    workspaceId?: string
    name?: string | null
    email?: string | null
    image?: string | null
  }
  expires: string
}

/**
 * The signed-in user with their workspace, or null. Cached per request, so a
 * layout and a page asking for it hit the database once.
 */
export const getOptionalSession = cache(async (): Promise<AppSession | null> => {
  const result = await auth.api.getSession({ headers: await headers() })
  if (!result) return null
  // AUTH-06 also for sessions that already exist: someone removed from
  // ALLOWED_EMAILS (or un-invited, L12) is signed out on their next request,
  // not when it expires.
  if (!(await canAccess(result.user.email))) return null
  const workspace = await prisma.workspace.findUnique({
    where: { userId: result.user.id },
    select: { id: true },
  })
  return {
    user: {
      id: result.user.id,
      workspaceId: workspace?.id,
      name: result.user.name,
      email: result.user.email,
      image: result.user.image,
    },
    expires: result.session.expiresAt.toISOString(),
  }
})

export async function getSession(): Promise<AppSession> {
  const session = await getOptionalSession()
  if (!session?.user) {
    redirect("/login")
  }
  return session
}

export async function getWorkspaceId() {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) {
    throw new Error("No workspace found for user")
  }
  return workspaceId
}
