-- Baseline fix (AUD-02): `Routine.projectId` was added with `prisma db push` and
-- never had a migration, so on an empty database the next migration
-- (20260923090000_routine_projects, which copies it into RoutineProject and
-- drops it) failed with "column projectId does not exist".
--
-- Guarded so it only acts before routine_projects has run: on a database that
-- already has RoutineProject (production) it is a no-op and never re-adds the
-- dropped column, even though it is applied out of order there.
DO $$ BEGIN
  IF to_regclass('"RoutineProject"') IS NULL THEN
    ALTER TABLE "Routine" ADD COLUMN IF NOT EXISTS "projectId" TEXT;
  END IF;
END $$;
