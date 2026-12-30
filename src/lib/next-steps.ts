/**
 * next-steps.ts
 * Gemini's "next steps" split into "I do" (a task) and "Others do" (a
 * follow-up: a Task with assigneePersonId, spec 2.1b). Pure module.
 */

import { normalizeSearch } from "./utils"

const key = (s: string) => normalizeSearch(s).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()
const firstLast = (s: string) => {
  const p = key(s).split(" ")
  return p.length > 1 ? `${p[0]} ${p[p.length - 1]}` : p[0]
}

/** Gemini writes owners as "Ana Lima", "Ana Lima, Rui Costa" or "[Ana Lima]". The first one owns it. */
export function primaryOwner(owner: string | null | undefined): string | null {
  const first = owner?.replace(/[[\]]/g, "").split(/,|;| e | and /i)[0]?.trim()
  return first || null
}

function sameName(a: string, b: string): boolean {
  const ka = key(a)
  const kb = key(b)
  if (!ka || !kb) return false
  if (ka === kb || firstLast(a) === firstLast(b)) return true
  // A one-word owner ("Alex") matches a full name that starts with it.
  const pa = ka.split(" ")
  const pb = kb.split(" ")
  return (pa.length === 1 && pb[0] === pa[0]) || (pb.length === 1 && pa[0] === pb[0])
}

export type StepSide = { side: "me" } | { side: "other"; personId: string | null; name: string }

/**
 * Whose step it is: no owner, or the user (by name or email prefix) → me;
 * someone else → other, with the contact when exactly one person matches
 * (the note's people first, then everyone).
 */
export function classifyStep(
  owner: string | null | undefined,
  me: { name?: string | null; email?: string | null },
  people: { notePeople: { id: string; name: string }[]; allPeople?: { id: string; name: string }[] },
): StepSide {
  const name = primaryOwner(owner)
  if (!name) return { side: "me" }
  if (me.name && sameName(name, me.name)) return { side: "me" }
  const local = me.email?.split("@")[0]?.replace(/[._-]+/g, " ")
  if (local && sameName(name, local)) return { side: "me" }
  for (const pool of [people.notePeople, people.allPeople ?? []]) {
    const hits = pool.filter((p) => sameName(name, p.name))
    if (hits.length === 1) return { side: "other", personId: hits[0].id, name: hits[0].name }
    if (hits.length > 1) {
      const exact = hits.filter((p) => key(p.name) === key(name))
      if (exact.length === 1) return { side: "other", personId: exact[0].id, name: exact[0].name }
      break
    }
  }
  return { side: "other", personId: null, name }
}
