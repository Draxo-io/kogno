-- One note per Google Calendar event, so re-opening the app never offers to
-- record the same meeting twice.
ALTER TABLE "Note" ADD COLUMN IF NOT EXISTS "calendarEventId" TEXT;

CREATE INDEX IF NOT EXISTS "Note_workspaceId_calendarEventId_idx"
  ON "Note"("workspaceId", "calendarEventId");
