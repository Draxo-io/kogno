import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { prisma } from "@/lib/prisma"
import { generateRoutineTasks } from "@/lib/routine-generator"

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params

  const routine = await prisma.routine.findFirst({ where: { id, workspaceId } })
  if (!routine) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const createdIds = await generateRoutineTasks(id)

  return NextResponse.json({ generated: createdIds.length })
}
