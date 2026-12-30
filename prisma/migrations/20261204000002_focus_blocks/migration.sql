-- FOC-01: focus blocks, time per project instead of task lists.
-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "focusMinutes" INTEGER,
ADD COLUMN     "focusPeriod" TEXT,
ADD COLUMN     "reviewEvery" TEXT;

-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "blockId" TEXT;

-- CreateTable
CREATE TABLE "FocusBlock" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "day" TIMESTAMP(3) NOT NULL,
    "startTime" TEXT,
    "plannedMinutes" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'FOCUS',
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "runningSince" TIMESTAMP(3),
    "workedSeconds" INTEGER NOT NULL DEFAULT 0,
    "currentTaskId" TEXT,
    "sessionNotes" TEXT,
    "noteId" TEXT,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FocusBlock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FocusBlock_workspaceId_day_idx" ON "FocusBlock"("workspaceId", "day");

-- CreateIndex
CREATE INDEX "FocusBlock_projectId_day_idx" ON "FocusBlock"("projectId", "day");

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "FocusBlock"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FocusBlock" ADD CONSTRAINT "FocusBlock_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FocusBlock" ADD CONSTRAINT "FocusBlock_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

