-- Removes tasks done by Claude (AGT-01) and its recommendations (AGT-02),
-- decided. Before dropping the columns, each
-- report and its recommendations are appended to the task's description, so
-- nothing written by Claude is lost; the tasks become ordinary tasks.
-- Rollback: git tag pre-remove-agents-20261130 + the DB dump of that moment
-- ().

UPDATE "Task" t SET "description" =
  concat_ws(E'\n\n',
    NULLIF(btrim(t."description"), ''),
    '---' || E'\n' || 'Relatório do Claude'
      || CASE WHEN t."agentFinishedAt" IS NOT NULL THEN ' (' || to_char(t."agentFinishedAt", 'DD/MM/YYYY') || ')' ELSE '' END
      || ':' || E'\n\n' || t."agentReport",
    CASE WHEN jsonb_typeof(t."agentRecommendations") = 'array' AND jsonb_array_length(t."agentRecommendations") > 0 THEN
      'Recomendações do Claude:' || E'\n' || (
        SELECT string_agg('- ' || (r->>'text') || COALESCE(' (' || (r->>'why') || ')', ''), E'\n')
        FROM jsonb_array_elements(t."agentRecommendations") r
      )
    END
  ),
  "updatedAt" = t."updatedAt"
WHERE t."agentReport" IS NOT NULL AND btrim(t."agentReport") <> '';

-- DropIndex
DROP INDEX "Task_workspaceId_agentState_idx";

-- AlterTable
ALTER TABLE "Task" DROP COLUMN "agentFinishedAt",
DROP COLUMN "agentLevel",
DROP COLUMN "agentRecommendations",
DROP COLUMN "agentReport",
DROP COLUMN "agentStartedAt",
DROP COLUMN "agentState",
DROP COLUMN "agentSuggestion",
DROP COLUMN "agentWorkdir";
