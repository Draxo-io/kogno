/**
 * Spoken summaries for voice use in the car (VOZ-01): a few short sentences
 * instead of JSON — "You have 4 tasks today, the first is …". Pure, so the
 * app's tests can cover it (src/server/__tests__/mcp-voice.test.ts). The
 * app has the same small date helpers in src/lib/spoken.ts; the MCP is a
 * separate package and cannot import them.
 */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-10-07" → "Wednesday 7 October". */
export function spokenDay(day: string): string {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

export function quoted(title: unknown, max = 70): string {
  const t = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "an untitled item";
  return `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”`;
}

export function listSpoken(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const count = (n: number, one: string, many = `${one}s`) => `${n === 0 ? "no" : n === 1 ? "one" : n} ${n === 1 ? one : many}`;

const PRIORITY_ORDER: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2, NONE: 3 };

/** High priority first, then by title — "the first is …" means the most important one. */
export function byPriority<T extends { priority?: unknown; title?: unknown }>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) =>
    (PRIORITY_ORDER[String(a.priority)] ?? 3) - (PRIORITY_ORDER[String(b.priority)] ?? 3) || String(a.title).localeCompare(String(b.title)));
}

interface TaskLite { title?: unknown; priority?: unknown }
interface MeetingLite { title?: unknown; time?: unknown }

/** The day, spoken: today's open tasks, overdue ones, meetings and what got done. */
export function spokenDailySummary(input: {
  date: string;
  today: string;
  openTasks: TaskLite[];
  overdueCount: number;
  meetings: MeetingLite[];
  completed: TaskLite[];
  notesCount: number;
}): string {
  const isToday = input.date === input.today;
  const day = spokenDay(input.date);
  const parts: string[] = [];
  if (isToday || input.date > input.today) {
    const tasks = byPriority(input.openTasks);
    const when = isToday ? "today" : `on ${day}`;
    if (tasks.length === 0) parts.push(`You have no tasks ${when}.`);
    else parts.push(`You have ${count(tasks.length, "task")} ${when}, the first is ${quoted(tasks[0].title)}${tasks.length > 1 ? `, then ${quoted(tasks[1].title)}` : ""}.`);
    if (isToday && input.overdueCount > 0) parts.push(`${input.overdueCount === 1 ? "One task is" : `${input.overdueCount} tasks are`} overdue.`);
    const timed = input.meetings.filter((m) => m.time);
    if (timed.length) {
      parts.push(`${timed.length === 1 ? "One meeting" : `${timed.length} meetings`}: ${listSpoken(timed.slice(0, 3).map((m) => `${quoted(m.title)} at ${m.time}`))}${timed.length > 3 ? ", and more" : ""}.`);
    }
    if (isToday && input.completed.length) parts.push(`You've already finished ${count(input.completed.length, "task")}.`);
  } else {
    const done = input.completed.length
      ? `you finished ${count(input.completed.length, "task")}, starting with ${quoted(byPriority(input.completed)[0].title)}`
      : "you finished no tasks";
    parts.push(`On ${day} ${done}, and there ${input.notesCount === 1 ? "is one note" : `are ${input.notesCount === 0 ? "no" : input.notesCount} notes`}.`);
    const timed = input.meetings.filter((m) => m.time);
    if (timed.length) parts.push(`Meetings: ${listSpoken(timed.slice(0, 3).map((m) => quoted(m.title)))}.`);
  }
  return parts.join(" ");
}

/** The briefing, spoken: today, overdue, the week, routines behind. */
export function spokenBriefing(input: {
  today: TaskLite[];
  overdue: TaskLite[];
  next7Count: number;
  missedRoutines: { title?: unknown }[];
  highPriorityPending: number;
}): string {
  const parts: string[] = [];
  const today = byPriority(input.today);
  if (today.length === 0) parts.push("You have no tasks today.");
  else parts.push(`You have ${count(today.length, "task")} today, the first is ${quoted(today[0].title)}.`);
  if (input.overdue.length) {
    parts.push(`${input.overdue.length === 1 ? "One task is" : `${input.overdue.length} tasks are`} overdue, the oldest is ${quoted(input.overdue[0].title)}.`);
  }
  if (input.next7Count) parts.push(`${input.next7Count === 1 ? "One more task" : `${input.next7Count} more tasks`} in the next 7 days.`);
  if (input.highPriorityPending) parts.push(`${input.highPriorityPending === 1 ? "One is" : `${input.highPriorityPending} are`} high priority.`);
  if (input.missedRoutines.length) {
    parts.push(`${input.missedRoutines.length === 1 ? "One routine is" : `${input.missedRoutines.length} routines are`} behind: ${listSpoken(input.missedRoutines.slice(0, 3).map((r) => quoted(r.title)))}.`);
  }
  return parts.join(" ");
}
