import { prisma } from "@/lib/prisma"
import { bearerKey } from "./context-key"

/**
 * The workspace of a context API key (Settings → Integrations → Claude Code
 * hook), sent as `Authorization: Bearer <key>`. Null when absent or unknown.
 * Used by /api/context and its sub-routes (the hook, resolve, inventory).
 */
export async function workspaceForContextKey(authorization: string | null): Promise<string | null> {
  const key = bearerKey(authorization)
  if (!key) return null
  const ws = await prisma.workspace.findFirst({ where: { contextApiKey: key }, select: { id: true } })
  return ws?.id ?? null
}
