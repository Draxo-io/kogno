-- PRJ-02 / UNI-02: several folders and links per project.
--
-- ProjectResource — a typed reference (Drive folder, other cloud folder, Git
-- repo, local folder / Claude Code, URL, infra service, Grist doc, Gmail
-- label, WhatsApp group). Soft-deleted with archivedAt.
--
-- Data: each Project.folderUrl (5 in production) is copied as a resource —
-- Drive links as DRIVE_FOLDER (with the folder id), any other link as
-- CLOUD_FOLDER. folderUrl itself is kept, untouched, as a backup until v2 is
-- stable; the app no longer writes it.
--
-- Additive and idempotent: guarded, a no-op where the objects and the copied
-- rows already exist.

-- CreateEnum
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProjectResourceType') THEN
    CREATE TYPE "ProjectResourceType" AS ENUM ('DRIVE_FOLDER', 'CLOUD_FOLDER', 'GIT_REPO', 'LOCAL_FOLDER', 'URL', 'INFRA_SERVICE', 'GRIST_DOC', 'GMAIL_LABEL', 'WHATSAPP_GROUP');
  END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ProjectResource" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "type" "ProjectResourceType" NOT NULL,
    "label" TEXT,
    "url" TEXT,
    "value" TEXT,
    "externalId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdVia" "CreatedVia" NOT NULL DEFAULT 'APP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ProjectResource_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProjectResource_workspaceId_projectId_idx" ON "ProjectResource"("workspaceId", "projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProjectResource_projectId_idx" ON "ProjectResource"("projectId");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectResource_workspaceId_fkey') THEN
    ALTER TABLE "ProjectResource" ADD CONSTRAINT "ProjectResource_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectResource_projectId_fkey') THEN
    ALTER TABLE "ProjectResource" ADD CONSTRAINT "ProjectResource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Copy the legacy single folder (deterministic id, so a re-run inserts nothing).
INSERT INTO "ProjectResource" ("id", "workspaceId", "projectId", "type", "label", "url", "externalId", "position", "createdAt", "updatedAt")
SELECT
  'prf_' || md5(p.id || ':' || p."folderUrl"),
  p."workspaceId",
  p.id,
  (CASE WHEN p."folderUrl" ~* '(drive|docs)\.google\.com' THEN 'DRIVE_FOLDER' ELSE 'CLOUD_FOLDER' END)::"ProjectResourceType",
  NULL,
  p."folderUrl",
  substring(p."folderUrl" from 'folders/([A-Za-z0-9_-]+)'),
  0,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Project" p
WHERE p."folderUrl" IS NOT NULL AND btrim(p."folderUrl") <> ''
ON CONFLICT ("id") DO NOTHING;
