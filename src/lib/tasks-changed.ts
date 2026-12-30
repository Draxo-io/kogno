/**
 * "The tasks changed elsewhere": fired after an edit that creates, moves or
 * archives other tasks than the one in hand (a routine's recurrence, a
 * track's days). Lists that show tasks listen and refetch.
 */
export const TASKS_CHANGED_EVENT = "kogno:tasks-changed"

export function announceTasksChanged() {
  window.dispatchEvent(new Event(TASKS_CHANGED_EVENT))
}
