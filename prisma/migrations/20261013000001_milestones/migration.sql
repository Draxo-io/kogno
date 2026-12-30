-- TML-01: Timeline → Milestones ("Marcos da vida").
--
-- Milestone — one dated fact (category, kind START/CHANGE/END/SINGLE, date
--   with DAY/MONTH/YEAR precision, dose, evidence link, createdVia).
-- MilestoneLine — what a START…CHANGE…END sequence is about: a medicine, a
--   condition, a home, a job ("since when do I take X, in what doses").
-- EntityType 'MILESTONE' — milestone writes are journaled.
--
-- Data: every TimelineEntry becomes milestones, keeping its id —
--   EVENT   → one SINGLE milestone (id = entry id);
--   ONGOING → a line ('tl-' || entry id) with a START (id = entry id);
--   PERIOD  → a line with a START and, when it has an end date, an END
--             (id = entry id || '-end').
--   Category OTHER (the old entries had none), precision DAY, the old notes
--   as details, the project link and archivedAt kept. TimelineEntry itself is
--   left untouched as a backup.
--
-- Additive and idempotent: guarded, a no-op where the objects or rows exist.

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MilestoneCategory') THEN
    CREATE TYPE "MilestoneCategory" AS ENUM ('HEALTH', 'HOME', 'FAMILY', 'WORK', 'RELATIONSHIPS', 'OTHER');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MilestoneKind') THEN
    CREATE TYPE "MilestoneKind" AS ENUM ('START', 'CHANGE', 'END', 'SINGLE');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DatePrecision') THEN
    CREATE TYPE "DatePrecision" AS ENUM ('DAY', 'MONTH', 'YEAR');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MilestoneLineKind') THEN
    CREATE TYPE "MilestoneLineKind" AS ENUM ('MEDICATION', 'CONDITION', 'OTHER');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MilestoneEvidenceType') THEN
    CREATE TYPE "MilestoneEvidenceType" AS ENUM ('NOTE', 'DRIVE', 'EMAIL', 'URL');
  END IF;
END $$;

-- AlterEnum (PostgreSQL 12+ allows this inside the migration transaction;
-- the new value is not used by this migration)
ALTER TYPE "EntityType" ADD VALUE IF NOT EXISTS 'MILESTONE';

-- CreateTable
CREATE TABLE IF NOT EXISTS "MilestoneLine" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "category" "MilestoneCategory" NOT NULL,
    "kind" "MilestoneLineKind" NOT NULL DEFAULT 'OTHER',
    "title" TEXT NOT NULL,
    "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP',
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MilestoneLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Milestone" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "lineId" TEXT,
    "category" "MilestoneCategory" NOT NULL,
    "kind" "MilestoneKind" NOT NULL DEFAULT 'SINGLE',
    "date" TIMESTAMP(3) NOT NULL,
    "datePrecision" "DatePrecision" NOT NULL DEFAULT 'DAY',
    "title" TEXT NOT NULL,
    "details" TEXT,
    "dose" TEXT,
    "evidenceType" "MilestoneEvidenceType",
    "evidenceRef" TEXT,
    "evidenceLabel" TEXT,
    "projectId" TEXT,
    "legacyTimelineEntryId" TEXT,
    "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP',
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Milestone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MilestoneLine_workspaceId_archivedAt_idx" ON "MilestoneLine"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MilestoneLine_workspaceId_category_idx" ON "MilestoneLine"("workspaceId", "category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Milestone_workspaceId_archivedAt_idx" ON "Milestone"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Milestone_workspaceId_category_idx" ON "Milestone"("workspaceId", "category");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Milestone_workspaceId_date_idx" ON "Milestone"("workspaceId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Milestone_lineId_idx" ON "Milestone"("lineId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Milestone_projectId_idx" ON "Milestone"("projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Milestone_workspaceId_evidenceRef_idx" ON "Milestone"("workspaceId", "evidenceRef");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MilestoneLine_workspaceId_fkey') THEN
    ALTER TABLE "MilestoneLine" ADD CONSTRAINT "MilestoneLine_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Milestone_workspaceId_fkey') THEN
    ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Milestone_lineId_fkey') THEN
    ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "MilestoneLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Milestone_projectId_fkey') THEN
    ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Data: TimelineEntry → MilestoneLine / Milestone (ids derived from the
-- entry, so a second run inserts nothing).

-- Lines for the entries that last (PERIOD, ONGOING)
INSERT INTO "MilestoneLine" ("id", "workspaceId", "category", "kind", "title", "createdVia", "archivedAt", "createdAt", "updatedAt")
SELECT 'tl-' || t."id", t."workspaceId", 'OTHER'::"MilestoneCategory", 'OTHER'::"MilestoneLineKind", t."title",
       'APP'::"CreatedVia", t."archivedAt", t."createdAt", t."updatedAt"
  FROM "TimelineEntry" t
 WHERE t."type" IN ('PERIOD', 'ONGOING')
ON CONFLICT ("id") DO NOTHING;

-- START (PERIOD, ONGOING) or SINGLE (EVENT) at the entry's start date
INSERT INTO "Milestone" ("id", "workspaceId", "lineId", "category", "kind", "date", "datePrecision", "title", "details",
                         "projectId", "legacyTimelineEntryId", "createdVia", "archivedAt", "createdAt", "updatedAt")
SELECT t."id", t."workspaceId",
       CASE WHEN t."type" = 'EVENT' THEN NULL ELSE 'tl-' || t."id" END,
       'OTHER'::"MilestoneCategory",
       (CASE WHEN t."type" = 'EVENT' THEN 'SINGLE' ELSE 'START' END)::"MilestoneKind",
       date_trunc('day', t."startDate"), 'DAY'::"DatePrecision", t."title", t."notes",
       t."projectId", t."id", 'APP'::"CreatedVia", t."archivedAt", t."createdAt", t."updatedAt"
  FROM "TimelineEntry" t
ON CONFLICT ("id") DO NOTHING;

-- END of a PERIOD with a known end date
INSERT INTO "Milestone" ("id", "workspaceId", "lineId", "category", "kind", "date", "datePrecision", "title",
                         "projectId", "legacyTimelineEntryId", "createdVia", "archivedAt", "createdAt", "updatedAt")
SELECT t."id" || '-end', t."workspaceId", 'tl-' || t."id", 'OTHER'::"MilestoneCategory", 'END'::"MilestoneKind",
       date_trunc('day', t."endDate"), 'DAY'::"DatePrecision", t."title",
       t."projectId", t."id", 'APP'::"CreatedVia", t."archivedAt", t."createdAt", t."updatedAt"
  FROM "TimelineEntry" t
 WHERE t."type" = 'PERIOD' AND t."endDate" IS NOT NULL
ON CONFLICT ("id") DO NOTHING;
