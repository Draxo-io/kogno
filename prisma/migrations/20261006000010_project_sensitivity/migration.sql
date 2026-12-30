-- UNI-06: sensitivity per project (normal / confidential / restricted).
-- A NORMAL sub-project inherits its parent's level (computed in the app).
-- Idempotent: safe where the type or the column already exist.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectSensitivity') THEN
    CREATE TYPE "ProjectSensitivity" AS ENUM ('NORMAL', 'CONFIDENTIAL', 'RESTRICTED');
  END IF;
END $$;

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "sensitivity" "ProjectSensitivity" NOT NULL DEFAULT 'NORMAL';
