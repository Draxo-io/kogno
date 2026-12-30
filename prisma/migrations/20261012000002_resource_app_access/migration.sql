-- UNI-09 / UNI-07: Drive folders Kogno itself may write in.
--
-- ProjectResource.appAccess — true when Kogno created the Drive folder, or
-- the user picked it in the Google Picker (the drive.file scope then covers
-- it). Only those folders get a .kogno.json written by the app, or can be
-- moved to "_Archive" by the app. Existing rows stay false (nothing is
-- written into folders the app was never given).
--
-- Additive and idempotent.

-- AlterTable
ALTER TABLE "ProjectResource" ADD COLUMN IF NOT EXISTS "appAccess" BOOLEAN NOT NULL DEFAULT false;
