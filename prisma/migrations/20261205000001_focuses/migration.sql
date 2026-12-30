-- FOC-02: focuses, weekly slots of time for a few projects (replaces the per-project budget, never filled in).
-- AlterTable
ALTER TABLE "Project" DROP COLUMN "focusMinutes",
DROP COLUMN "focusPeriod",
DROP COLUMN "reviewEvery";

-- AlterTable
ALTER TABLE "FocusBlock" ADD COLUMN     "focusId" TEXT,
ALTER COLUMN "projectId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Focus" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "weekdays" INTEGER[],
    "startTime" TEXT,
    "minutes" INTEGER NOT NULL,
    "reviewEvery" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "archivedAt" TIMESTAMP(3),
    "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Focus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FocusProject" (
    "focusId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "FocusProject_pkey" PRIMARY KEY ("focusId","projectId")
);

-- CreateIndex
CREATE INDEX "Focus_workspaceId_archivedAt_idx" ON "Focus"("workspaceId", "archivedAt");

-- CreateIndex
CREATE INDEX "FocusProject_projectId_idx" ON "FocusProject"("projectId");

-- CreateIndex
CREATE INDEX "FocusBlock_focusId_day_idx" ON "FocusBlock"("focusId", "day");

-- AddForeignKey
ALTER TABLE "FocusBlock" ADD CONSTRAINT "FocusBlock_focusId_fkey" FOREIGN KEY ("focusId") REFERENCES "Focus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Focus" ADD CONSTRAINT "Focus_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FocusProject" ADD CONSTRAINT "FocusProject_focusId_fkey" FOREIGN KEY ("focusId") REFERENCES "Focus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FocusProject" ADD CONSTRAINT "FocusProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

