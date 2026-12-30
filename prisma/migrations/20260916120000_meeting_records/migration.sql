-- Google Meet "Anotações do Gemini" imported from Drive, and the review flag
-- for notes the import creates on its own.
ALTER TABLE "Note" ADD COLUMN IF NOT EXISTS "needsReview" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "Note_workspaceId_needsReview_idx" ON "Note"("workspaceId", "needsReview");

CREATE TABLE IF NOT EXISTS "MeetingRecord" (
    "id"              TEXT NOT NULL,
    "workspaceId"     TEXT NOT NULL,
    "noteId"          TEXT NOT NULL,
    "driveFileId"     TEXT NOT NULL,
    "docTitle"        TEXT NOT NULL,
    "docUrl"          TEXT NOT NULL,
    "docModifiedAt"   TIMESTAMP(3) NOT NULL,
    "calendarEventId" TEXT,
    "meetingAt"       TIMESTAMP(3),
    "summary"         TEXT,
    "nextSteps"       JSONB,
    "details"         TEXT,
    "transcript"      TEXT,
    "durationLabel"   TEXT,
    "participants"    JSONB,
    "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"       TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MeetingRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingRecord_workspaceId_driveFileId_key" ON "MeetingRecord"("workspaceId", "driveFileId");
CREATE INDEX IF NOT EXISTS "MeetingRecord_workspaceId_idx" ON "MeetingRecord"("workspaceId");
CREATE INDEX IF NOT EXISTS "MeetingRecord_noteId_idx" ON "MeetingRecord"("noteId");

ALTER TABLE "MeetingRecord" DROP CONSTRAINT IF EXISTS "MeetingRecord_workspaceId_fkey";
ALTER TABLE "MeetingRecord" ADD CONSTRAINT "MeetingRecord_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MeetingRecord" DROP CONSTRAINT IF EXISTS "MeetingRecord_noteId_fkey";
ALTER TABLE "MeetingRecord" ADD CONSTRAINT "MeetingRecord_noteId_fkey"
    FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;
