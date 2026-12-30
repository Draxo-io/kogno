-- Performance: indexes on foreign keys the app filters by, and embedding
-- backoff columns.
--
-- Task(noteId), Task(agreedInNoteId)       — a note's tasks / agreed follow-ups
-- TaskProject(projectId), NoteProject(projectId), ProjectPerson(personId),
-- NotePerson(personId)                      — the join tables are keyed on the
--                                             other column first, so lookups
--                                             by project / person scanned them
-- PushDelivery(workspaceId, eventId)        — delivery lookups per event
-- Note.embedFailedAt / embedAttempts        — the embedding job backs off on
--                                             notes that keep failing instead
--                                             of retrying them every 5 minutes
--
-- Additive only, and idempotent like 20261005000000_complete_schema: every
-- statement is guarded, so it is a no-op where the objects already exist.

-- AlterTable
ALTER TABLE "Note" ADD COLUMN IF NOT EXISTS "embedFailedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "embedAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_noteId_idx" ON "Task"("noteId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_agreedInNoteId_idx" ON "Task"("agreedInNoteId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskProject_projectId_idx" ON "TaskProject"("projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NoteProject_projectId_idx" ON "NoteProject"("projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NotePerson_personId_idx" ON "NotePerson"("personId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProjectPerson_personId_idx" ON "ProjectPerson"("personId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PushDelivery_workspaceId_eventId_idx" ON "PushDelivery"("workspaceId", "eventId");
