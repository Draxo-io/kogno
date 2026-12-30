import { redirect } from "next/navigation"
import { createHash, randomBytes } from "crypto"
import { getOptionalSession } from "@/lib/session"
import { prisma } from "@/lib/prisma"
import { Button } from "@/components/ui/button"

/**
 * OAuth consent for the remote MCP endpoint (mcp-server/src/oauth.ts).
 *
 * The MCP server parks the authorization request and sends the browser here.
 * Kogno already knows who the user is through their Google session; they
 * approve or refuse, and the browser goes back to the client (claude.ai) with
 * a one-time code — or with access_denied.
 */

const CODE_TTL_MS = 5 * 60 * 1000

function withParams(uri: string, params: Record<string, string | undefined>) {
  const url = new URL(uri)
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value)
  return url.toString()
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <div className="mb-8 text-center">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground select-none">Kogno</h1>
      </div>
      <div className="w-full max-w-[380px] rounded-xl border border-border bg-card p-8 shadow-sm">{children}</div>
    </div>
  )
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <Shell>
      <h2 className="mb-2 text-[15px] font-semibold text-foreground">{title}</h2>
      <p className="text-[13px] leading-relaxed text-muted-foreground">{body}</p>
    </Shell>
  )
}

export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string }>
}) {
  const { request: requestId } = await searchParams
  if (!requestId) {
    return <Message title="Invalid request" body="The authorization request identifier is missing." />
  }

  const self = `/oauth/consent?request=${encodeURIComponent(requestId)}`
  const session = await getOptionalSession()
  if (!session?.user?.workspaceId) redirect(`/login?callbackUrl=${encodeURIComponent(self)}`)

  const pending = await prisma.mcpOAuthRequest.findUnique({ where: { id: requestId } })
  if (!pending || pending.codeHash || pending.usedAt || pending.expiresAt < new Date()) {
    return (
      <Message
        title="Request expired"
        body="This authorization request is no longer valid. Go back to Claude and try connecting Kogno again."
      />
    )
  }

  const client = await prisma.mcpOAuthClient.findUnique({ where: { clientId: pending.clientId } })
  const clientName = (client?.metadata as { client_name?: string } | null)?.client_name ?? "Unnamed application"
  // Shown so a client that merely calls itself "Claude" can't pass as the real one.
  const returnHost = new URL(pending.redirectUri).host
  const redirectUri = pending.redirectUri
  const state = pending.state ?? undefined

  async function approve() {
    "use server"
    const current = await getOptionalSession()
    if (!current?.user?.workspaceId) redirect(`/login?callbackUrl=${encodeURIComponent(self)}`)

    const code = randomBytes(32).toString("base64url")
    // Only a still-pending request can be approved, which also absorbs a
    // double click on the button.
    const approved = await prisma.mcpOAuthRequest.updateMany({
      where: { id: requestId, codeHash: null, usedAt: null, expiresAt: { gt: new Date() } },
      data: {
        workspaceId: current.user.workspaceId,
        codeHash: createHash("sha256").update(code).digest("hex"),
        codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    })
    if (approved.count !== 1) redirect(self)
    redirect(withParams(redirectUri, { code, state }))
  }

  async function deny() {
    "use server"
    await prisma.mcpOAuthRequest.updateMany({
      where: { id: requestId, codeHash: null, usedAt: null },
      data: { usedAt: new Date() },
    })
    redirect(withParams(redirectUri, { error: "access_denied", state }))
  }

  return (
    <Shell>
      <h2 className="mb-3 text-[15px] font-semibold text-foreground">Connect to Kogno</h2>
      <p className="mb-3 text-[13px] leading-relaxed text-foreground">
        <span className="font-semibold">{clientName}</span> wants to access the Kogno account of{" "}
        <span className="font-medium">{session.user.email}</span>.
      </p>
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">
        It will be able to read and change your tasks, notes, projects, people and routines.
      </p>
      <p className="mb-6 text-[12px] leading-relaxed text-muted-foreground">
        After you decide, you go back to <span className="font-mono text-foreground">{returnHost}</span>.
      </p>
      <div className="flex gap-2">
        <form action={deny} className="flex-1">
          <Button type="submit" variant="outline" className="w-full h-10 text-[13px]">
            Deny
          </Button>
        </form>
        <form action={approve} className="flex-1">
          <Button type="submit" className="w-full h-10 text-[13px]">
            Authorize
          </Button>
        </form>
      </div>
    </Shell>
  )
}
