-- Phase 2 — Tasks and Follow-ups (spec 2.1, 2.1b).
--
-- Task.assigneePersonId  follow-up: someone else delivers it to me (null = I do it)
-- Task.nudgeCount        times I chased the assignee
-- Task.agreedInNoteId    the note (meeting) where it was agreed
-- Task.followUpOfId      my own task created to chase a follow-up
-- Task.starredOn         TSK-12 commitment star, valid only for that day
-- TaskPostponement.kind  TSK-10 WORKED | POSTPONED (default, as every existing row) | SNOOZED
-- TaskPostponement.note  optional "what I did" / reason
--
-- Additive only, and idempotent like 20261005000000_complete_schema: every
-- statement is guarded, so it is a no-op where the objects already exist.

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PostponementKind') THEN
    CREATE TYPE "PostponementKind" AS ENUM ('WORKED', 'POSTPONED', 'SNOOZED');
  END IF;
END $$;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "assigneePersonId" TEXT,
ADD COLUMN IF NOT EXISTS "nudgeCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "agreedInNoteId" TEXT,
ADD COLUMN IF NOT EXISTS "followUpOfId" TEXT,
ADD COLUMN IF NOT EXISTS "starredOn" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TaskPostponement" ADD COLUMN IF NOT EXISTS "kind" "PostponementKind" NOT NULL DEFAULT 'POSTPONED',
ADD COLUMN IF NOT EXISTS "note" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_workspaceId_assigneePersonId_idx" ON "Task"("workspaceId", "assigneePersonId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_followUpOfId_idx" ON "Task"("followUpOfId");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Task_assigneePersonId_fkey') THEN
    ALTER TABLE "Task" ADD CONSTRAINT "Task_assigneePersonId_fkey" FOREIGN KEY ("assigneePersonId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Task_agreedInNoteId_fkey') THEN
    ALTER TABLE "Task" ADD CONSTRAINT "Task_agreedInNoteId_fkey" FOREIGN KEY ("agreedInNoteId") REFERENCES "Note"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Task_followUpOfId_fkey') THEN
    ALTER TABLE "Task" ADD CONSTRAINT "Task_followUpOfId_fkey" FOREIGN KEY ("followUpOfId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
