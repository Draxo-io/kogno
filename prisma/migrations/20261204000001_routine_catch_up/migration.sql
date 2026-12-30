-- RTN-02: routines never keep two open tasks; "after I finish" repeat mode.
-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "skippedCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Routine" ADD COLUMN     "repeatFrom" TEXT NOT NULL DEFAULT 'SCHEDULE';

