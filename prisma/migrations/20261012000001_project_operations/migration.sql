-- UNI-08: reorganising a project is an operation, not hand work.
--
-- ProjectOperation — one rename / move to group / promote / merge / split,
-- applied to Kogno in a transaction. `plan` is the plan the user confirmed
-- (Kogno changes, the filesystem steps of the local script, what to fix by
-- hand); `undo` is what reverts the Kogno side; `undoneAt` marks an undo.
--
-- Additive and idempotent: guarded, a no-op where the objects already exist.

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectOperationKind') THEN
    CREATE TYPE "ProjectOperationKind" AS ENUM ('RENAME', 'MOVE', 'PROMOTE', 'MERGE', 'SPLIT');
  END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ProjectOperation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" "ProjectOperationKind" NOT NULL,
    "params" JSONB NOT NULL,
    "plan" JSONB NOT NULL,
    "undo" JSONB NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ProjectOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProjectOperation_workspaceId_createdAt_idx" ON "ProjectOperation"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProjectOperation_projectId_idx" ON "ProjectOperation"("projectId");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectOperation_workspaceId_fkey') THEN
    ALTER TABLE "ProjectOperation" ADD CONSTRAINT "ProjectOperation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectOperation_projectId_fkey') THEN
    ALTER TABLE "ProjectOperation" ADD CONSTRAINT "ProjectOperation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
