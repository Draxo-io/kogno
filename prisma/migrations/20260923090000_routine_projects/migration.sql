-- Routines can belong to several projects, like tasks do.
CREATE TABLE "RoutineProject" (
    "routineId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    CONSTRAINT "RoutineProject_pkey" PRIMARY KEY ("routineId","projectId")
);

CREATE INDEX "RoutineProject_projectId_idx" ON "RoutineProject"("projectId");

ALTER TABLE "RoutineProject" ADD CONSTRAINT "RoutineProject_routineId_fkey"
    FOREIGN KEY ("routineId") REFERENCES "Routine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RoutineProject" ADD CONSTRAINT "RoutineProject_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "RoutineProject" ("routineId","projectId")
SELECT "id", "projectId" FROM "Routine" WHERE "projectId" IS NOT NULL;

ALTER TABLE "Routine" DROP CONSTRAINT IF EXISTS "Routine_projectId_fkey";
ALTER TABLE "Routine" DROP COLUMN "projectId";
