-- PPL-01: automatic avatars.
--
-- Person.avatarSource — GOOGLE | GRAVATAR | UNAVATAR | LOGO | MANUAL; null =
--   not looked up yet (the avatar job, /api/cron/resolve-avatars, checks it).
-- Person.avatarCheckedAt — the last automatic lookup.
--
-- Data: photos from Google Contacts (googleusercontent.com) are marked GOOGLE.
-- The Gravatar URLs stored blindly until now (most have no real photo) stay
-- as they are, with no source, so the job verifies them with d=404 and keeps
-- only real photos.
--
-- Additive and idempotent.

-- AlterTable
ALTER TABLE "Person" ADD COLUMN IF NOT EXISTS "avatarSource" TEXT,
ADD COLUMN IF NOT EXISTS "avatarCheckedAt" TIMESTAMP(3);

UPDATE "Person" SET "avatarSource" = 'GOOGLE'
WHERE "avatarSource" IS NULL AND "avatarUrl" ILIKE '%googleusercontent.com%';
