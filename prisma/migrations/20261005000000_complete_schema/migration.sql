-- Complete schema baseline (AUD-02, AUD-41).
--
-- Production was created with `prisma db push`, so earlier migrations never
-- created 9 tables (AuditLog, Topic, NoteExtract, NoteTopic, TaskPostponement,
-- TimeEntry, ApiUsageLog, TimelineEntry, ChatMessage) and several columns,
-- enums and indexes. This migration brings an empty database (after all prior
-- migrations) to exactly prisma/schema.prisma, and is a no-op on a database
-- that already has these objects: every statement is guarded (IF NOT EXISTS,
-- or a DO block checking pg_type / pg_constraint).
--
-- New for every database: the pgvector `Note.embedding` column, `Note.embeddedAt`
-- and an HNSW cosine index for semantic search.

-- pgvector
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ExtractType') THEN
    CREATE TYPE "ExtractType" AS ENUM ('DECISION', 'ACTION', 'INSIGHT', 'ISSUE', 'IDEA', 'TOPIC', 'REFERENCE', 'SENTIMENT');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TimelineEntryType') THEN
    CREATE TYPE "TimelineEntryType" AS ENUM ('EVENT', 'PERIOD', 'ONGOING');
  END IF;
END $$;

-- AlterEnum
ALTER TYPE "RepeatType" ADD VALUE IF NOT EXISTS 'YEARLY';

-- AlterTable
ALTER TABLE "Note" ADD COLUMN IF NOT EXISTS "bodyMd" TEXT,
ADD COLUMN IF NOT EXISTS "driveFileId" TEXT,
ADD COLUMN IF NOT EXISTS "embeddedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "embedding" vector(1536),
ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'human';

-- AlterTable
ALTER TABLE "Person" ADD COLUMN IF NOT EXISTS "isFavorite" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN IF NOT EXISTS "description" TEXT,
ADD COLUMN IF NOT EXISTS "folderUrl" TEXT,
ADD COLUMN IF NOT EXISTS "isFavorite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "parentId" TEXT;

-- AlterTable
ALTER TABLE "Routine" ADD COLUMN IF NOT EXISTS "repeatInterval" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN IF NOT EXISTS "repeatMonthBy" TEXT,
ALTER COLUMN "repeatDays" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "progress" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'human';

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "contextApiKey" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuditLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "params" JSONB,
    "resultSummary" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Topic" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Topic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "NoteExtract" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "type" "ExtractType" NOT NULL,
    "content" TEXT NOT NULL,
    "topicId" TEXT,
    "personId" TEXT,
    "projectId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NoteExtract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "NoteTopic" (
    "noteId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,

    CONSTRAINT "NoteTopic_pkey" PRIMARY KEY ("noteId","topicId")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaskPostponement" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "fromDate" TIMESTAMP(3),
    "toDate" TIMESTAMP(3) NOT NULL,
    "postponedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskPostponement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TimeEntry" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMP(3),
    "duration" INTEGER,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ApiUsageLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiUsageLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TimelineEntry" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "TimelineEntryType" NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "projectId" TEXT,
    "notes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimelineEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ChatMessage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "toolCalls" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuditLog_workspaceId_createdAt_idx" ON "AuditLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuditLog_workspaceId_action_idx" ON "AuditLog"("workspaceId", "action");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Topic_workspaceId_idx" ON "Topic"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Topic_workspaceId_slug_key" ON "Topic"("workspaceId", "slug");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NoteExtract_noteId_idx" ON "NoteExtract"("noteId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NoteExtract_workspaceId_idx" ON "NoteExtract"("workspaceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskPostponement_taskId_idx" ON "TaskPostponement"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskPostponement_workspaceId_idx" ON "TaskPostponement"("workspaceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimeEntry_workspaceId_idx" ON "TimeEntry"("workspaceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimeEntry_taskId_idx" ON "TimeEntry"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimeEntry_workspaceId_startedAt_idx" ON "TimeEntry"("workspaceId", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApiUsageLog_workspaceId_createdAt_idx" ON "ApiUsageLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApiUsageLog_workspaceId_feature_idx" ON "ApiUsageLog"("workspaceId", "feature");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimelineEntry_workspaceId_idx" ON "TimelineEntry"("workspaceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimelineEntry_workspaceId_archivedAt_idx" ON "TimelineEntry"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimelineEntry_workspaceId_type_idx" ON "TimelineEntry"("workspaceId", "type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimelineEntry_workspaceId_startDate_idx" ON "TimelineEntry"("workspaceId", "startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimelineEntry_projectId_idx" ON "TimelineEntry"("projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ChatMessage_workspaceId_createdAt_idx" ON "ChatMessage"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Note_workspaceId_archivedAt_idx" ON "Note"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Note_workspaceId_source_idx" ON "Note"("workspaceId", "source");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Project_workspaceId_archivedAt_idx" ON "Project"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Project_parentId_idx" ON "Project"("parentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_workspaceId_archivedAt_idx" ON "Task"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_workspaceId_source_idx" ON "Task"("workspaceId", "source");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_workspaceId_scheduledDate_idx" ON "Task"("workspaceId", "scheduledDate");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Project_parentId_fkey') THEN
    ALTER TABLE "Project" ADD CONSTRAINT "Project_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuditLog_workspaceId_fkey') THEN
    ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Topic_workspaceId_fkey') THEN
    ALTER TABLE "Topic" ADD CONSTRAINT "Topic_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteExtract_noteId_fkey') THEN
    ALTER TABLE "NoteExtract" ADD CONSTRAINT "NoteExtract_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteExtract_workspaceId_fkey') THEN
    ALTER TABLE "NoteExtract" ADD CONSTRAINT "NoteExtract_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteExtract_topicId_fkey') THEN
    ALTER TABLE "NoteExtract" ADD CONSTRAINT "NoteExtract_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteExtract_personId_fkey') THEN
    ALTER TABLE "NoteExtract" ADD CONSTRAINT "NoteExtract_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteExtract_projectId_fkey') THEN
    ALTER TABLE "NoteExtract" ADD CONSTRAINT "NoteExtract_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteTopic_noteId_fkey') THEN
    ALTER TABLE "NoteTopic" ADD CONSTRAINT "NoteTopic_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteTopic_topicId_fkey') THEN
    ALTER TABLE "NoteTopic" ADD CONSTRAINT "NoteTopic_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskPostponement_taskId_fkey') THEN
    ALTER TABLE "TaskPostponement" ADD CONSTRAINT "TaskPostponement_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskPostponement_workspaceId_fkey') THEN
    ALTER TABLE "TaskPostponement" ADD CONSTRAINT "TaskPostponement_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TimeEntry_workspaceId_fkey') THEN
    ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TimeEntry_taskId_fkey') THEN
    ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ApiUsageLog_workspaceId_fkey') THEN
    ALTER TABLE "ApiUsageLog" ADD CONSTRAINT "ApiUsageLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TimelineEntry_workspaceId_fkey') THEN
    ALTER TABLE "TimelineEntry" ADD CONSTRAINT "TimelineEntry_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TimelineEntry_projectId_fkey') THEN
    ALTER TABLE "TimelineEntry" ADD CONSTRAINT "TimelineEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChatMessage_workspaceId_fkey') THEN
    ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- CreateIndex (HNSW, cosine) — not expressible in schema.prisma
CREATE INDEX IF NOT EXISTS "Note_embedding_hnsw_idx" ON "Note" USING hnsw ("embedding" vector_cosine_ops);
