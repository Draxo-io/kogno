-- UNI-03: people with a role, and organisations.
--
-- ProjectPerson.role — CLIENT | PARTNER | ACCOUNTANT | LAWYER | SUPPLIER | OTHER
--   (null = not set; every existing member stays null).
-- Project.emailDomains — the project's email domains ("acme.pt").
--
-- Additive and idempotent: guarded, a no-op where the type and columns exist.

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectRole') THEN
    CREATE TYPE "ProjectRole" AS ENUM ('CLIENT', 'PARTNER', 'ACCOUNTANT', 'LAWYER', 'SUPPLIER', 'OTHER');
  END IF;
END $$;

-- AlterTable
ALTER TABLE "ProjectPerson" ADD COLUMN IF NOT EXISTS "role" "ProjectRole";

-- AlterTable
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "emailDomains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
