-- Mobile meeting notes: the phone is also notified when an in-person or phone
-- meeting starts (online calls keep notifying the phone only at the end).
--
-- NotificationSettings.mobileStartPush — on by default.
--
-- Additive only and idempotent: guarded, so it is a no-op where the column
-- already exists.

-- AlterTable
ALTER TABLE "NotificationSettings" ADD COLUMN IF NOT EXISTS "mobileStartPush" BOOLEAN NOT NULL DEFAULT true;
