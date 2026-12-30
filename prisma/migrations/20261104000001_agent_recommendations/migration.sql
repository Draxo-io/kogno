-- AGT-02: the proposals in Claude's report, each to accept as a task or mark as seen.
ALTER TABLE "Task" ADD COLUMN "agentRecommendations" JSONB;
