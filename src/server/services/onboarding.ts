/**
 * L12 — the three first steps of a new workspace: connect Claude, write a
 * first note, prepare a first agenda. Each step is read from the data, so
 * there is nothing to store and a workspace that already did them (or was
 * created before onboarding existed) never sees the card.
 *
 * - claude: an MCP OAuth token was ever issued, or a context API key exists.
 * - note:   a note written by the user (minutes or a plain note).
 * - agenda: an agenda, i.e. a draft note written by the user.
 * Agent memory notes (source "agent") do not count.
 */
import { prisma } from "@/lib/prisma"
import { mcpPublicUrl } from "@/lib/app-url"

export type OnboardingStepId = "claude" | "note" | "agenda"

export interface OnboardingStatus {
  steps: { id: OnboardingStepId; done: boolean }[]
  complete: boolean
  /** What to paste in Claude as a custom connector. */
  connectorUrl?: string
}

export function onboardingStatus(has: Record<OnboardingStepId, boolean>): OnboardingStatus {
  const steps = (["claude", "note", "agenda"] as const).map((id) => ({ id, done: has[id] }))
  return { steps, complete: steps.every((s) => s.done) }
}

export async function getOnboardingStatus(workspaceId: string): Promise<OnboardingStatus> {
  const [token, workspace, note, agenda] = await Promise.all([
    prisma.mcpOAuthToken.findFirst({ where: { workspaceId }, select: { id: true } }),
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { contextApiKey: true } }),
    prisma.note.findFirst({ where: { workspaceId, source: "human", isDraft: false }, select: { id: true } }),
    prisma.note.findFirst({ where: { workspaceId, source: "human", isDraft: true }, select: { id: true } }),
  ])
  const status = onboardingStatus({ claude: !!token || !!workspace?.contextApiKey, note: !!note, agenda: !!agenda })
  return status.complete ? status : { ...status, connectorUrl: `${mcpPublicUrl()}/mcp` }
}
