-- CalendarDismissal.undoneAt was in schema.prisma (phase 3, "Undo" brings the
-- suggestion back) but the phase 3 migration never created it, so every
-- /api/calendar/now call failed with ColumnNotFound. Additive and idempotent.
ALTER TABLE "CalendarDismissal" ADD COLUMN IF NOT EXISTS "undoneAt" TIMESTAMP(3);
