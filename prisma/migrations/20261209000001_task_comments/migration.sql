-- CreateTable
CREATE TABLE "TaskComment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "author" TEXT NOT NULL DEFAULT 'me',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskComment_taskId_createdAt_idx" ON "TaskComment"("taskId", "createdAt");

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- TSK-20: every existing description becomes the task's first comment, dated
-- when the task was created (written by Claude when the task came from the MCP).
-- A copy of the old descriptions was taken before this ran (see
--); the column stays, emptied.
INSERT INTO "TaskComment" ("id", "taskId", "text", "author", "createdAt")
SELECT 'tc' || md5("id"), "id", "description",
       CASE WHEN "createdVia" = 'MCP' THEN 'claude' ELSE 'me' END,
       "createdAt"
FROM "Task"
WHERE coalesce(btrim("description"), '') <> '';

UPDATE "Task" SET "description" = NULL WHERE "description" IS NOT NULL;
