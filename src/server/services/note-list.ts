/**
 * The "lite" note shape for lists (GET /api/notes, search results for the
 * list, related notes): no body, no annotations — only what a card, a row or
 * a picker shows. Detail views load the full note from GET /api/notes/<id>.
 */

import type { Prisma } from "@/generated/prisma/client"

export const noteListSelect = {
  id: true,
  title: true,
  source: true,
  date: true,
  time: true,
  locationType: true,
  locationValue: true,
  isDraft: true,
  needsReview: true,
  calendarEventId: true,
  eventEndAt: true,
  archivedAt: true,
  createdVia: true,
  createdAt: true,
  updatedAt: true,
  projects: {
    select: {
      projectId: true,
      project: { select: { id: true, name: true, parent: { select: { id: true, name: true } } } },
    },
  },
  people: {
    select: {
      personId: true,
      person: { select: { id: true, name: true, threeLetterCode: true, avatarUrl: true } },
    },
  },
  _count: { select: { tasks: true, annotations: { where: { archivedAt: null } }, meetingRecords: true } },
} satisfies Prisma.NoteSelect

/** Smallest shape: related-notes lists and pickers (id, title, date). */
export const noteRefSelect = {
  id: true,
  title: true,
  date: true,
  isDraft: true,
} satisfies Prisma.NoteSelect
