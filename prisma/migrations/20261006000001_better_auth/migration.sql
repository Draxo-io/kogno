-- Better Auth on the existing Auth.js tables (AUTH-05).
--
-- Better Auth reads and writes "User", "Account", "Session" and
-- "VerificationToken" through the field mapping in src/lib/auth.ts, so no row
-- is copied or dropped: users keep their workspace, and Google accounts keep
-- their refresh tokens and granted scopes. This migration only adds the
-- columns Better Auth needs and backfills them. Every statement is guarded, so
-- it is a no-op when run twice.

-- User: Better Auth's emailVerified is a boolean (Auth.js stored a timestamp,
-- which stays in "emailVerified").
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isEmailVerified" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" u SET "isEmailVerified" = true
WHERE u."isEmailVerified" = false
  AND (u."emailVerified" IS NOT NULL
       OR EXISTS (SELECT 1 FROM "Account" a WHERE a."userId" = u."id" AND a."provider" = 'google'));

-- Account: an id of its own (the (provider, providerAccountId) key stays), a
-- default for the Auth.js-only "type", and Better Auth's expiry/password columns.
ALTER TABLE "Account" ADD COLUMN IF NOT EXISTS "id" TEXT;
UPDATE "Account" SET "id" = gen_random_uuid()::text WHERE "id" IS NULL;
ALTER TABLE "Account" ALTER COLUMN "id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "Account_id_key" ON "Account"("id");
ALTER TABLE "Account" ALTER COLUMN "type" SET DEFAULT 'oidc';
ALTER TABLE "Account" ADD COLUMN IF NOT EXISTS "accessTokenExpiresAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "refreshTokenExpiresAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "password" TEXT;
UPDATE "Account" SET "accessTokenExpiresAt" = to_timestamp("expires_at")
WHERE "accessTokenExpiresAt" IS NULL AND "expires_at" IS NOT NULL;
-- Better Auth keeps scopes comma-separated and merges new grants into that
-- list; Auth.js stored Google's space-separated string.
UPDATE "Account" SET "scope" = regexp_replace(btrim("scope"), '[\s,]+', ',', 'g')
WHERE "scope" ~ '\s';

-- Session: an id as primary key, plus the request metadata Better Auth records.
-- Existing Auth.js sessions stay valid (src/proxy.ts re-issues their cookie).
ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "id" TEXT;
UPDATE "Session" SET "id" = gen_random_uuid()::text WHERE "id" IS NULL;
ALTER TABLE "Session" ALTER COLUMN "id" SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Session_pkey') THEN
    ALTER TABLE "Session" ADD CONSTRAINT "Session_pkey" PRIMARY KEY ("id");
  END IF;
END $$;
ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "ipAddress" TEXT,
ADD COLUMN IF NOT EXISTS "userAgent" TEXT;

-- VerificationToken: Better Auth's verification table. Its value (JSON OAuth
-- state) lives in "token", too long for the old (identifier, token) key, so the
-- primary key moves to a new id.
ALTER TABLE "VerificationToken" ADD COLUMN IF NOT EXISTS "id" TEXT;
UPDATE "VerificationToken" SET "id" = gen_random_uuid()::text WHERE "id" IS NULL;
ALTER TABLE "VerificationToken" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "VerificationToken" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conname = 'VerificationToken_pkey' AND a.attname = 'token'
  ) THEN
    ALTER TABLE "VerificationToken" DROP CONSTRAINT "VerificationToken_pkey";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VerificationToken_pkey') THEN
    ALTER TABLE "VerificationToken" ADD CONSTRAINT "VerificationToken_pkey" PRIMARY KEY ("id");
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "VerificationToken_identifier_idx" ON "VerificationToken"("identifier");
