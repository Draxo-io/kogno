-- VOZ-02: the language hint for dictation (Settings → Account): "pt" (default),
-- "en" or "auto" (let the model detect it).
--
-- Additive and idempotent.

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "dictationLanguage" TEXT NOT NULL DEFAULT 'pt';
