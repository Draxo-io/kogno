-- Add scheduledDate to Task (was added via db push)
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "scheduledDate" TIMESTAMP(3);

-- Add repeatDays to Routine (was added via db push)
ALTER TABLE "Routine" ADD COLUMN IF NOT EXISTS "repeatDays" INTEGER[] NOT NULL DEFAULT '{}';

-- Add CUSTOM to RepeatType enum (was added via db push)
ALTER TYPE "RepeatType" ADD VALUE IF NOT EXISTS 'CUSTOM';
