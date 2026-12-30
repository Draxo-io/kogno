import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { randomBytes } from "crypto"
import { NO_STORE } from "@/server/context-key"

export async function GET() {
  const workspaceId = await getWorkspaceId()
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { contextApiKey: true },
  })
  return NextResponse.json({ key: ws?.contextApiKey ?? null }, { headers: NO_STORE })
}

export async function POST() {
  const workspaceId = await getWorkspaceId()
  const key = `ms_${randomBytes(24).toString("hex")}`
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { contextApiKey: key },
  })
  return NextResponse.json({ key }, { headers: NO_STORE })
}
