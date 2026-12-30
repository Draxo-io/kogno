-- Conventions follow-up (fix/correctness):
--
-- NoteAnnotation.archivedAt — comments are soft-deleted like everything else
--   (the DELETE route used to remove the row).
-- EntityType 'PERSON' — people writes can be journaled (person merge).
--
-- Additive only and idempotent: every statement is guarded, so it is a no-op
-- where the objects already exist.

-- AlterTable
ALTER TABLE "NoteAnnotation" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);

-- AlterEnum (PostgreSQL 12+ allows this inside the migration transaction;
-- the new value is not used by this migration)
ALTER TYPE "EntityType" ADD VALUE IF NOT EXISTS 'PERSON';
