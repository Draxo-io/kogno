import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { prisma } from "@/lib/prisma"
import { generateRoutineTasks } from "@/lib/routine-generator"

/** Daily cron: generate tasks for all active routines (next 14 days) */
export async function GET(req: Request) {
  // Fail closed: without CRON_SECRET this route would be public and generate
  // tasks for every workspace. Same pattern as the other crons.
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const routines = await prisma.routine.findMany({
    where: { status: "ACTIVE", archivedAt: null },
    select: { id: true },
  })

  let total = 0
  for (const r of routines) {
    const created = await generateRoutineTasks(r.id)
    total += created.length
  }

  return NextResponse.json({ routines: routines.length, tasksCreated: total })
}
