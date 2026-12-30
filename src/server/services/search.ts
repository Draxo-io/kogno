/**
 * AIX-02 — hybrid note search for the app (the MCP has its own SQL).
 *
 * Keyword (title, bodyMd, comments, Gemini summary/details) and, when the query can be
 * embedded, semantic (pgvector cosine distance) — merged with Reciprocal Rank
 * Fusion. UNI-06: notes of restricted projects never take part in the
 * semantic list; keyword search still finds them.
 */

import { prisma } from "@/lib/prisma"
import { generateEmbedding, toVectorLiteral } from "@/lib/embeddings"
import { rrfMerge } from "@/lib/rrf"
import { Prisma } from "@/generated/prisma/client"
import { noteInclude } from "./notes"
import { noteListSelect } from "./note-list"
import { restrictedNoteSql } from "./sensitivity"

export interface NoteSearchOptions {
  limit?: number
  /** Include agent memory notes (hidden by default, like GET /api/notes). */
  includeAgent?: boolean
  /** Return the list shape (no bodies) — the notes list filters with it. */
  lite?: boolean
}

export async function searchNotes(workspaceId: string, rawQuery: string, opts: NoteSearchOptions = {}) {
  const q = rawQuery.trim()
  const limit = Math.max(1, Math.min(Math.floor(opts.limit ?? 20) || 20, 50))
  if (!q) return { query: q, searchType: "keyword" as const, count: 0, results: [] }

  const pool = Math.min(limit * 3, 100)
  const pattern = `%${q}%`
  const sourceFilter = opts.includeAgent ? Prisma.empty : Prisma.sql`AND n.source IN ('human', 'voice')`

  // Prisma queries are lazy: `.then` starts the keyword query now, so it runs
  // while the query is being embedded instead of after.
  const keywordP = prisma.$queryRaw<{ id: string }[]>`
    SELECT n.id FROM "Note" n
    WHERE n."workspaceId" = ${workspaceId} AND n."archivedAt" IS NULL ${sourceFilter}
      AND (n.title ILIKE ${pattern} OR n."bodyMd" ILIKE ${pattern}
           OR EXISTS (SELECT 1 FROM "MeetingRecord" m
                      WHERE m."noteId" = n.id AND (m.summary ILIKE ${pattern} OR m.details ILIKE ${pattern}))
           OR EXISTS (SELECT 1 FROM "NoteAnnotation" a WHERE a."noteId" = n.id AND a."archivedAt" IS NULL AND a.text ILIKE ${pattern}))
    ORDER BY (n.title ILIKE ${pattern}) DESC, n."updatedAt" DESC
    LIMIT ${pool}`.then((rows) => rows)

  const vec = await generateEmbedding(q)
  const semanticP = vec
    ? prisma.$queryRaw<{ id: string; similarity: number }[]>`
        SELECT n.id, 1 - (n.embedding <=> ${toVectorLiteral(vec)}::vector) AS similarity
        FROM "Note" n
        WHERE n."workspaceId" = ${workspaceId} AND n."archivedAt" IS NULL AND n."isDraft" = false
          AND n.embedding IS NOT NULL ${sourceFilter}
          AND NOT ${restrictedNoteSql}
        ORDER BY n.embedding <=> ${toVectorLiteral(vec)}::vector
        LIMIT ${pool}`
    : Promise.resolve([])

  const [keyword, semantic] = await Promise.all([keywordP, semanticP])
  const similarity = new Map(semantic.map((r) => [r.id, Number(r.similarity)]))
  const hits = rrfMerge([keyword.map((r) => r.id), semantic.map((r) => r.id)]).slice(0, limit)

  const notes = hits.length
    ? opts.lite
      ? await prisma.note.findMany({ where: { workspaceId, id: { in: hits.map((h) => h.id) } }, select: noteListSelect })
      : await prisma.note.findMany({ where: { workspaceId, id: { in: hits.map((h) => h.id) } }, include: noteInclude })
    : []
  const byId = new Map(notes.map((n) => [n.id, n]))

  const results = hits.flatMap((h) => {
    const note = byId.get(h.id)
    if (!note) return []
    const sim = similarity.get(h.id)
    return [{
      ...note,
      searchScore: Math.round(h.score * 10000) / 10000,
      ...(sim !== undefined && { similarity: Math.round(sim * 100) / 100 }),
      matchedBy: [...(h.ranks[0] ? ["keyword"] : []), ...(h.ranks[1] ? ["semantic"] : [])],
    }]
  })

  return { query: q, searchType: vec ? ("hybrid" as const) : ("keyword" as const), count: results.length, results }
}
