-- Phase 3 — Notes and Calendar (spec 2.2, NOT-02…NOT-20) and the MCP badge.
--
-- createdVia (APP | MCP | IMPORT | SYSTEM) on Task, Note, Person, Routine, Project
-- Note.locationLink / locationLat / locationLng / eventEndAt (NOT-15, NOT-16, NOT-03)
-- CalendarSeriesRule, CalendarDismissal, NotificationSettings (NOT-10, NOT-11, NOT-14)
-- PushSubscription, PushDelivery (NOT-12)
-- IntegrationStatus (NOT-02), NoteAttachment (NOT-18)
--
-- Additive only, and idempotent like 20261005000000_complete_schema: every
-- statement is guarded, so it is a no-op where the objects already exist.

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CreatedVia') THEN
    CREATE TYPE "CreatedVia" AS ENUM ('APP', 'MCP', 'IMPORT', 'SYSTEM');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SeriesRuleLevel') THEN
    CREATE TYPE "SeriesRuleLevel" AS ENUM ('ALL', 'BAR_ONLY', 'NEVER');
  END IF;
END $$;

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PushDeviceType') THEN
    CREATE TYPE "PushDeviceType" AS ENUM ('DESKTOP', 'MOBILE');
  END IF;
END $$;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP';

-- AlterTable
ALTER TABLE "Person" ADD COLUMN IF NOT EXISTS "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP';

-- AlterTable
ALTER TABLE "Note" ADD COLUMN IF NOT EXISTS "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP',
ADD COLUMN IF NOT EXISTS "eventEndAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "locationLat" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "locationLink" TEXT,
ADD COLUMN IF NOT EXISTS "locationLng" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Routine" ADD COLUMN IF NOT EXISTS "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP';

-- CreateTable
CREATE TABLE IF NOT EXISTS "CalendarSeriesRule" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "recurrence" TEXT,
    "level" "SeriesRuleLevel",
    "ignoreCount" INTEGER NOT NULL DEFAULT 0,
    "lastIgnoredAt" TIMESTAMP(3),
    "silenceAskedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "CalendarSeriesRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CalendarDismissal" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "CalendarDismissal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "NotificationSettings" (
    "workspaceId" TEXT NOT NULL,
    "barEnabled" BOOLEAN NOT NULL DEFAULT true,
    "barIncludeNoGuests" BOOLEAN NOT NULL DEFAULT true,
    "desktopPush" BOOLEAN NOT NULL DEFAULT true,
    "mobilePush" BOOLEAN NOT NULL DEFAULT true,
    "pushOnlyWithGuests" BOOLEAN NOT NULL DEFAULT true,
    "pushOnlyKnownPeople" BOOLEAN NOT NULL DEFAULT false,
    "minDurationMin" INTEGER NOT NULL DEFAULT 0,
    "quietStart" TEXT,
    "quietEnd" TEXT,
    "muteWeekends" BOOLEAN NOT NULL DEFAULT false,
    "timeZone" TEXT NOT NULL DEFAULT 'Europe/Lisbon',
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "NotificationSettings_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PushSubscription" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "deviceType" "PushDeviceType" NOT NULL,
    "userAgent" TEXT,
    "lastSuccessAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PushDelivery" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "seriesId" TEXT,
    "kind" TEXT NOT NULL,
    "eventEnd" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clickedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "PushDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "IntegrationStatus" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "integration" TEXT NOT NULL,
    "lastRunAt" TIMESTAMP(3) NOT NULL,
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorCode" TEXT,
    "lastResult" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "IntegrationStatus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "NoteAttachment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "driveFileId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "webViewLink" TEXT NOT NULL,
    "iconLink" TEXT,
    "modifiedTime" TIMESTAMP(3),
    "sizeBytes" INTEGER,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "NoteAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CalendarSeriesRule_workspaceId_idx" ON "CalendarSeriesRule"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CalendarSeriesRule_workspaceId_seriesId_key" ON "CalendarSeriesRule"("workspaceId", "seriesId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CalendarDismissal_workspaceId_eventId_key" ON "CalendarDismissal"("workspaceId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PushSubscription_workspaceId_idx" ON "PushSubscription"("workspaceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PushDelivery_workspaceId_outcome_idx" ON "PushDelivery"("workspaceId", "outcome");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PushDelivery_subscriptionId_eventId_kind_key" ON "PushDelivery"("subscriptionId", "eventId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "IntegrationStatus_workspaceId_integration_key" ON "IntegrationStatus"("workspaceId", "integration");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "NoteAttachment_workspaceId_idx" ON "NoteAttachment"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "NoteAttachment_noteId_driveFileId_key" ON "NoteAttachment"("noteId", "driveFileId");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CalendarSeriesRule_workspaceId_fkey') THEN
    ALTER TABLE "CalendarSeriesRule" ADD CONSTRAINT "CalendarSeriesRule_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CalendarDismissal_workspaceId_fkey') THEN
    ALTER TABLE "CalendarDismissal" ADD CONSTRAINT "CalendarDismissal_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NotificationSettings_workspaceId_fkey') THEN
    ALTER TABLE "NotificationSettings" ADD CONSTRAINT "NotificationSettings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PushSubscription_workspaceId_fkey') THEN
    ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PushDelivery_workspaceId_fkey') THEN
    ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PushDelivery_subscriptionId_fkey') THEN
    ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "PushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IntegrationStatus_workspaceId_fkey') THEN
    ALTER TABLE "IntegrationStatus" ADD CONSTRAINT "IntegrationStatus_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteAttachment_workspaceId_fkey') THEN
    ALTER TABLE "NoteAttachment" ADD CONSTRAINT "NoteAttachment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NoteAttachment_noteId_fkey') THEN
    ALTER TABLE "NoteAttachment" ADD CONSTRAINT "NoteAttachment_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
