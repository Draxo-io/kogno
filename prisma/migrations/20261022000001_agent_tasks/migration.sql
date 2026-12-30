-- AGT-01: tasks delegated to Claude (level, run state, sub-folder, report, suggestion).
ALTER TABLE "Task" ADD COLUMN "agentLevel" TEXT;
ALTER TABLE "Task" ADD COLUMN "agentState" TEXT;
ALTER TABLE "Task" ADD COLUMN "agentWorkdir" TEXT;
ALTER TABLE "Task" ADD COLUMN "agentReport" TEXT;
ALTER TABLE "Task" ADD COLUMN "agentSuggestion" JSONB;
ALTER TABLE "Task" ADD COLUMN "agentStartedAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "agentFinishedAt" TIMESTAMP(3);
CREATE INDEX "Task_workspaceId_agentState_idx" ON "Task"("workspaceId", "agentState");
