export interface RoutineWithRelations {
  /** APP | MCP | IMPORT | SYSTEM — MCP records show a small badge. */
  createdVia?: string
  id: string
  title: string
  description: string | null
  /** TDY-02: its tasks are born starred. */
  important?: boolean
  priority: "HIGH" | "MEDIUM" | "LOW" | "NONE"
  status: "ACTIVE" | "PAUSED" | "ARCHIVED"
  startDate: string
  endDate: string | null
  repeatType: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "WEEKDAY" | "CUSTOM"
  repeatInterval: number
  repeatDays: number[]
  repeatMonthBy: "DAY_OF_MONTH" | "DAY_OF_WEEK" | null
  /** RTN-02: on fixed dates, or counted from the day the last one was done. */
  repeatFrom?: "SCHEDULE" | "COMPLETION"
  projects: { projectId: string; project: { id: string; name: string; parentId?: string | null; parent?: { id: string; name: string } | null } }[]
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  _count?: { tasks: number }
  tasks: {
    id: string
    title: string
    status: "DONE" | "NOT_DONE"
    dueDate: string | null
    completedAt: string | null
  }[]
}

export interface JournalEntryData {
  id: string
  workspaceId: string
  date: string
  eventType: "CREATED" | "EDITED" | "COMPLETED" | "ARCHIVED" | "PAUSED" | "ACTIVATED"
  entityType: "TASK" | "NOTE" | "PROJECT" | "ROUTINE"
  entityId: string
  metadata: Record<string, unknown> | null
  createdAt: string
}
