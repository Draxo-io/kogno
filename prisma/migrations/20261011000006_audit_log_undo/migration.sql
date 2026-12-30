-- SET-01 "AI & MCP": undo an agent's action from Settings.
--
-- AuditLog.undoneAt — when the user undid the entry (a creation archived, an
-- archive restored). Null = not undone.
--
-- Additive and idempotent.

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "undoneAt" TIMESTAMP(3);
