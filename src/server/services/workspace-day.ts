import { prisma } from "@/lib/prisma"
import { dayInTimeZone } from "./dates"

/**
 * Today's calendar day ("YYYY-MM-DD") for a workspace, on its time zone
 * (NotificationSettings.timeZone, default Europe/Lisbon). Used when a caller
 * (the MCP, a job) doesn't send the user's day: the server's UTC day is
 * yesterday for anyone east of UTC between midnight and 01:00.
 */
export async function workspaceToday(workspaceId: string, now: Date = new Date()): Promise<string> {
  let timeZone: string | null = null
  try {
    const row = await prisma.notificationSettings.findUnique({ where: { workspaceId }, select: { timeZone: true } })
    timeZone = row?.timeZone ?? null
  } catch {
    // No settings row / table: the default zone.
  }
  return dayInTimeZone(timeZone, now)
}
