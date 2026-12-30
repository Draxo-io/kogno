import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { normaliseName, diceSimilarity, emailKeys, phoneKeys } from "@/lib/people-dedup"

const THRESHOLD = 0.80

type Signal = "email" | "phone" | "name"

export async function GET() {
  const workspaceId = await getWorkspaceId()

  const people = await prisma.person.findMany({
    where: { workspaceId, archivedAt: null },
    include: {
      _count: { select: { notes: true, projects: true, tasks: true } },
    },
    orderBy: { name: "asc" },
  })

  // Pre-compute each person's keys once — the pair loop below is O(n²).
  const keyed = people.map((p) => ({
    p,
    emails: new Set(emailKeys(p)),
    phones: new Set(phoneKeys(p)),
    name: normaliseName(p.name),
  }))
  const shares = (a: Set<string>, b: Set<string>) => { for (const x of a) if (b.has(x)) return true; return false }

  const pairs: Array<{
    a: typeof people[0]; b: typeof people[0]
    reason: string; score: number
    /** Same person beyond reasonable doubt: same contact detail and a matching name. */
    obvious: boolean
    /** The record to keep: most links, then the one with an email, then the oldest. */
    suggestedWinnerId: string
  }> = []

  for (let i = 0; i < keyed.length; i++) {
    for (let j = i + 1; j < keyed.length; j++) {
      const A = keyed[i], B = keyed[j]
      const signals: Signal[] = []
      if (shares(A.emails, B.emails)) signals.push("email")
      if (shares(A.phones, B.phones)) signals.push("phone")

      let nameScore = 0
      let nameReason = ""
      if (A.name === B.name) { nameScore = 1; nameReason = "identical name" }
      else if (A.name.length >= 3 && B.name.length >= 3 && (A.name.includes(B.name) || B.name.includes(A.name))) {
        nameScore = Math.min(A.name.length, B.name.length) / Math.max(A.name.length, B.name.length)
        nameReason = "name contained"
      } else {
        const d = diceSimilarity(A.name, B.name)
        if (d >= THRESHOLD) { nameScore = d; nameReason = "similar name" }
      }
      if (nameScore === 1) signals.push("name")

      if (signals.length === 0 && nameScore === 0) continue

      const contactMatch = signals.includes("email") || signals.includes("phone")
      // A shared phone alone can be a company switchboard or a couple's landline;
      // it is only "obvious" when the names also agree.
      const obvious = contactMatch && nameScore >= 0.6
      const reasons = [
        signals.includes("email") && "same email",
        signals.includes("phone") && "same phone",
        nameReason,
      ].filter(Boolean) as string[]
      // A shared contact with unrelated names is usually colleagues on the same
      // company line or mailbox, so it ranks below a real name match.
      const score = obvious ? 1 : contactMatch ? Math.max(0.7, nameScore) : nameScore

      const weight = (x: typeof people[0]) =>
        (x._count.tasks + x._count.notes + x._count.projects) * 10 + (x.email ? 2 : 0) + (x.phone ? 1 : 0)
      const wa = weight(A.p), wb = weight(B.p)
      const suggestedWinnerId =
        wa !== wb ? (wa > wb ? A.p.id : B.p.id)
        : A.p.createdAt <= B.p.createdAt ? A.p.id : B.p.id

      pairs.push({ a: A.p, b: B.p, reason: reasons.join(" · "), score, obvious, suggestedWinnerId })
    }
  }

  pairs.sort((x, y) => Number(y.obvious) - Number(x.obvious) || y.score - x.score)

  return NextResponse.json(pairs)
}
