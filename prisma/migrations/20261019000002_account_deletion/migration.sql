-- L13: account deletion is requested first and purged after a grace period.
ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "deletionRequestedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Workspace_deletionRequestedAt_idx" ON "Workspace"("deletionRequestedAt");
