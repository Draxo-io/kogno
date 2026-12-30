-- TRK-01: tracks, ordered steps that keep themselves on schedule.
-- CreateEnum
CREATE TYPE "TrackStatus" AS ENUM ('ACTIVE', 'PAUSED', 'DONE');

-- AlterEnum
ALTER TYPE "PostponementKind" ADD VALUE 'REPLANNED';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "estimateMinutes" INTEGER,
ADD COLUMN     "trackId" TEXT,
ADD COLUMN     "trackOrder" INTEGER;

-- CreateTable
CREATE TABLE "Track" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT,
    "goal" TEXT,
    "projectId" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "weekdays" INTEGER[],
    "status" "TrackStatus" NOT NULL DEFAULT 'ACTIVE',
    "pausedAt" TIMESTAMP(3),
    "lastReplannedOn" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Track_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Track_workspaceId_status_idx" ON "Track"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Task_trackId_trackOrder_idx" ON "Task"("trackId", "trackOrder");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Track" ADD CONSTRAINT "Track_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Track" ADD CONSTRAINT "Track_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

