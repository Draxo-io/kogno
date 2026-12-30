import { noteMarkdown } from "@/lib/note-body"
/**
 * AIX-02 — the one embedding generator.
 *
 * Write paths never embed: they set `embeddedAt = NULL` (notes service). This
 * job picks every published, non-archived note whose embedding is missing or
 * stale (`embeddedAt` NULL, older than `updatedAt`, or older than a Gemini
 * meeting summary attached to it), embeds title + bodyMd + summary with
 * OpenAI text-embedding-3-small and writes `embedding` + `embeddedAt`.
 *
 * UNI-06: notes of an effectively RESTRICTED project are never sent to
 * OpenAI. They get `embedding = NULL, "embeddedAt" = now()` — keyword search
 * only, and not picked again until they change.
 *
 * One OpenAI request per run (the whole batch as an input array). A note
 * whose embedding fails gets `embedFailedAt` / `embedAttempts` and is left
 * alone for 5 min × 2^attempts (capped at a day; after EMBED_MAX_ATTEMPTS
 * only a change to the note brings it back) instead of being retried — and
 * re-billed — every 5 minutes. A success clears both.
 *
 * Called by GET /api/cron/embed-notes (every 5 min) and by the manual
 * POST /api/notes/embed-all backfill.
 */

import { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"
import { generateEmbeddings, noteEmbeddingText, toVectorLiteral } from "@/lib/embeddings"
import { restrictedNoteSql } from "./sensitivity"

export interface PendingNote {
  id: string
  title: string
  bodyMd: string | null
  body?: unknown
  summary: string | null
  restricted: boolean
  updatedAt: Date
}

export type EmbedResult =
  | { skipped: "no_key" }
  | { selected: number; embedded: number; restricted: number; failed: number }

export interface EmbedOptions {
  /** Limit to one workspace (the manual backfill); the cron covers all. */
  workspaceId?: string
}

export const EMBED_BATCH_MAX = 100
/** After this many failures in a row a note waits for its next change. */
export const EMBED_MAX_ATTEMPTS = 8

export async function embedPendingNotes(limit = EMBED_BATCH_MAX, opts: EmbedOptions = {}): Promise<EmbedResult> {
  // No key: nothing can be embedded, so don't touch any row.
  if (!process.env.OPENAI_API_KEY) return { skipped: "no_key" }

  const take = Math.max(1, Math.min(Math.floor(limit) || EMBED_BATCH_MAX, EMBED_BATCH_MAX))
  const scope = opts.workspaceId ? Prisma.sql`AND n."workspaceId" = ${opts.workspaceId}` : Prisma.empty

  const rows = await prisma.$queryRaw<PendingNote[]>`
    SELECT n.id, n.title, n."bodyMd",
           -- the legacy JSON body only when there is no Markdown body (NOT-20)
           CASE WHEN n."bodyMd" IS NULL THEN n.body END AS body,
           n."updatedAt",
           (SELECT string_agg(m.summary, E'\n\n' ORDER BY m."meetingAt" NULLS LAST)
              FROM "MeetingRecord" m
             WHERE m."noteId" = n.id AND m.summary IS NOT NULL AND m.summary <> '') AS summary,
           ${restrictedNoteSql} AS restricted
    FROM "Note" n
    WHERE n."archivedAt" IS NULL
      AND n."isDraft" = false
      ${scope}
      AND (n."embeddedAt" IS NULL
           OR n."embeddedAt" < n."updatedAt"
           OR EXISTS (SELECT 1 FROM "MeetingRecord" m2
                       WHERE m2."noteId" = n.id AND m2."updatedAt" > n."embeddedAt"))
      -- backoff after failures: retried when it changed, or once the wait is over
      AND (n."embedFailedAt" IS NULL
           OR n."updatedAt" > n."embedFailedAt"
           OR (n."embedAttempts" < ${EMBED_MAX_ATTEMPTS}
               AND n."embedFailedAt" < now() - LEAST(interval '5 minutes' * power(2, n."embedAttempts"), interval '1 day')))
    ORDER BY n."embeddedAt" ASC NULLS FIRST, n."updatedAt" DESC
    LIMIT ${take}
  `

  let embedded = 0, restricted = 0, failed = 0
  const open: PendingNote[] = []
  for (const note of rows) {
    // Only write if the note did not change while we were working on it
    // (otherwise it stays pending and the next run picks the new text).
    if (note.restricted) {
      await prisma.$executeRaw`
        UPDATE "Note" SET embedding = NULL, "embeddedAt" = now(), "embedFailedAt" = NULL, "embedAttempts" = 0
        WHERE id = ${note.id} AND "updatedAt" = ${note.updatedAt}`
      restricted++
    } else {
      open.push(note)
    }
  }

  if (open.length) {
    // One request for the whole batch.
    const vectors = await generateEmbeddings(open.map((n) => noteEmbeddingText(n.title, noteMarkdown(n), n.summary)))
    for (const [i, note] of open.entries()) {
      const vec = vectors?.[i] ?? null
      if (!vec) {
        await prisma.$executeRaw`
          UPDATE "Note" SET "embedFailedAt" = now(), "embedAttempts" = "embedAttempts" + 1
          WHERE id = ${note.id}`
        failed++
        continue
      }
      await prisma.$executeRaw`
        UPDATE "Note" SET embedding = ${toVectorLiteral(vec)}::vector, "embeddedAt" = now(), "embedFailedAt" = NULL, "embedAttempts" = 0
        WHERE id = ${note.id} AND "updatedAt" = ${note.updatedAt}`
      embedded++
    }
    if (failed) console.warn(`[embed-notes] ${failed} of ${open.length} notes failed; backing off before retrying them`)
  }

  return { selected: rows.length, embedded, restricted, failed }
}
