-- SET-01: date of birth in Settings → Account (for the seven-year view of
-- Milestones, TML-01). Midnight UTC of the day, like the other all-day dates.
--
-- Additive and idempotent.

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "birthDate" TIMESTAMP(3);
