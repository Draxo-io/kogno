-- FOC-03: focus is an effort target per project plus an optional weekly slot (replaces FOC-02 focuses; none had been created).
-- DropForeignKey
ALTER TABLE "FocusBlock" DROP CONSTRAINT "FocusBlock_focusId_fkey";

-- DropForeignKey
ALTER TABLE "Focus" DROP CONSTRAINT "Focus_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "FocusProject" DROP CONSTRAINT "FocusProject_focusId_fkey";

-- DropForeignKey
ALTER TABLE "FocusProject" DROP CONSTRAINT "FocusProject_projectId_fkey";

-- DropIndex
DROP INDEX "FocusBlock_focusId_day_idx";

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "focusMinutes" INTEGER,
ADD COLUMN     "focusUnit" TEXT,
ADD COLUMN     "reviewEvery" TEXT,
ADD COLUMN     "slotMinutes" INTEGER,
ADD COLUMN     "slotStartTime" TEXT,
ADD COLUMN     "slotWeekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- AlterTable
ALTER TABLE "FocusBlock" DROP COLUMN "focusId",
ALTER COLUMN "projectId" SET NOT NULL;

-- DropTable
DROP TABLE "Focus";

-- DropTable
DROP TABLE "FocusProject";

