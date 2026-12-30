/**
 * Merging two people (duplicates page): one transaction that moves every
 * link of the loser to the winner, fills the winner's empty fields, archives
 * the loser (soft delete) and journals both.
 */

import type { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { invalid, notFound } from "./errors"

type Contact = { label?: string; value: string }

/**
 * Union of both people's secondary contacts, plus each primary, deduped by
 * value. Primaries are included so the loser's primary isn't lost when the
 * winner already has one.
 */
function mergeContactList(
  winnerList: unknown,
  loserList: unknown,
  winnerPrimary: string | null,
  loserPrimary: string | null,
): Contact[] {
  const asList = (v: unknown): Contact[] =>
    Array.isArray(v) ? (v as Contact[]).filter((c) => c && typeof c.value === "string") : []

  const candidates = [
    ...asList(winnerList),
    ...asList(loserList),
    ...(loserPrimary ? [{ label: "other", value: loserPrimary }] : []),
  ]

  const seen = new Set<string>()
  if (winnerPrimary) seen.add(winnerPrimary.trim().toLowerCase())

  const out: Contact[] = []
  for (const c of candidates) {
    const key = c.value.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  return out
}

export async function mergePeople(workspaceId: string, winnerId: string, loserId: string) {
  if (!loserId || loserId === winnerId) throw invalid("invalid_ids")

  const [winner, loser] = await Promise.all([
    prisma.person.findFirst({ where: { id: winnerId, workspaceId, archivedAt: null } }),
    prisma.person.findFirst({ where: { id: loserId, workspaceId, archivedAt: null } }),
  ])
  if (!winner || !loser) throw notFound("not_found")

  return prisma.$transaction(async (tx) => {
    const moved = await mergeInto(tx, workspaceId, winnerId, loserId)

    // Fill in missing fields on winner from loser
    await tx.person.update({
      where: { id: winnerId },
      data: {
        ...(!winner.email    && loser.email    ? { email: loser.email }       : {}),
        ...(!winner.phone    && loser.phone    ? { phone: loser.phone }       : {}),
        ...(!winner.company  && loser.company  ? { company: loser.company }   : {}),
        ...(!winner.title    && loser.title    ? { title: loser.title }       : {}),
        ...(!winner.bio      && loser.bio      ? { bio: loser.bio }           : {}),
        ...(!winner.linkedin  && loser.linkedin  ? { linkedin: loser.linkedin }   : {}),
        ...(!winner.twitter   && loser.twitter   ? { twitter: loser.twitter }     : {}),
        ...(!winner.instagram && loser.instagram ? { instagram: loser.instagram } : {}),
        ...(!winner.facebook  && loser.facebook  ? { facebook: loser.facebook }   : {}),
        ...(!winner.avatarUrl && loser.avatarUrl ? { avatarUrl: loser.avatarUrl } : {}),
        ...(!winner.googleContactId && loser.googleContactId ? { googleContactId: loser.googleContactId } : {}),
        // Secondary contacts: union both sides, deduped by value.
        emails: mergeContactList(winner.emails, loser.emails, winner.email, loser.email),
        phones: mergeContactList(winner.phones, loser.phones, winner.phone, loser.phone),
        isFavorite: winner.isFavorite || loser.isFavorite,
      },
    })

    // Archive the loser (soft delete)
    await tx.person.update({ where: { id: loserId }, data: { archivedAt: new Date() } })

    await logJournalEntry(workspaceId, "EDITED", "PERSON", winnerId, {
      title: winner.name, action: "merged", loserId, loserName: loser.name, moved,
    }, tx)
    await logJournalEntry(workspaceId, "ARCHIVED", "PERSON", loserId, {
      title: loser.name, reason: "merged", mergedInto: winnerId,
    }, tx)

    return tx.person.findFirst({ where: { id: winnerId, workspaceId } })
  })
}

/**
 * Moves every link of `loserId` to `winnerId` (join rows the winner already
 * has are dropped).
 */
export async function mergeInto(tx: Prisma.TransactionClient, workspaceId: string, winnerId: string, loserId: string) {
  // NotePerson — skip if winner already linked to the same note
  const loserNotes = await tx.notePerson.findMany({ where: { personId: loserId, person: { workspaceId } } })
  const winnerNoteIds = new Set(
    (await tx.notePerson.findMany({ where: { personId: winnerId, person: { workspaceId } }, select: { noteId: true } }))
      .map((r) => r.noteId)
  )
  for (const row of loserNotes) {
    if (winnerNoteIds.has(row.noteId)) {
      await tx.notePerson.delete({ where: { noteId_personId: { noteId: row.noteId, personId: loserId } } })
    } else {
      await tx.notePerson.update({
        where: { noteId_personId: { noteId: row.noteId, personId: loserId } },
        data: { personId: winnerId },
      })
    }
  }

  // ProjectPerson — skip if winner already linked to the same project
  const loserProjects = await tx.projectPerson.findMany({ where: { personId: loserId, person: { workspaceId } } })
  const winnerProjectIds = new Set(
    (await tx.projectPerson.findMany({ where: { personId: winnerId, person: { workspaceId } }, select: { projectId: true } }))
      .map((r) => r.projectId)
  )
  for (const row of loserProjects) {
    if (winnerProjectIds.has(row.projectId)) {
      await tx.projectPerson.delete({ where: { projectId_personId: { projectId: row.projectId, personId: loserId } } })
    } else {
      await tx.projectPerson.update({
        where: { projectId_personId: { projectId: row.projectId, personId: loserId } },
        data: { personId: winnerId },
      })
    }
  }

  // TaskPerson — skip if winner already linked to the same task
  const loserTasks = await tx.taskPerson.findMany({ where: { personId: loserId, person: { workspaceId } } })
  const winnerTaskIds = new Set(
    (await tx.taskPerson.findMany({ where: { personId: winnerId, person: { workspaceId } }, select: { taskId: true } }))
      .map((r) => r.taskId)
  )
  for (const row of loserTasks) {
    if (winnerTaskIds.has(row.taskId)) {
      await tx.taskPerson.delete({ where: { taskId_personId: { taskId: row.taskId, personId: loserId } } })
    } else {
      await tx.taskPerson.update({
        where: { taskId_personId: { taskId: row.taskId, personId: loserId } },
        data: { personId: winnerId },
      })
    }
  }

  // Follow-ups the loser was to deliver (spec 2.1b): the winner delivers them now.
  const followUps = await tx.task.updateMany({
    where: { workspaceId, assigneePersonId: loserId },
    data: { assigneePersonId: winnerId },
  })

  // Reassign NoteExtract references
  const extracts = await tx.noteExtract.updateMany({
    where: { personId: loserId, workspaceId },
    data: { personId: winnerId },
  })

  return {
    notes: loserNotes.length,
    projects: loserProjects.length,
    tasks: loserTasks.length,
    followUps: followUps.count,
    extracts: extracts.count,
  }
}
