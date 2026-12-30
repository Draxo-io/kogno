-- Links a task to the people it concerns (not who performs it).
CREATE TABLE IF NOT EXISTS "TaskPerson" (
    "taskId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    CONSTRAINT "TaskPerson_pkey" PRIMARY KEY ("taskId","personId")
);

CREATE INDEX IF NOT EXISTS "TaskPerson_personId_idx" ON "TaskPerson"("personId");

ALTER TABLE "TaskPerson" DROP CONSTRAINT IF EXISTS "TaskPerson_taskId_fkey";
ALTER TABLE "TaskPerson" ADD CONSTRAINT "TaskPerson_taskId_fkey"
    FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TaskPerson" DROP CONSTRAINT IF EXISTS "TaskPerson_personId_fkey";
ALTER TABLE "TaskPerson" ADD CONSTRAINT "TaskPerson_personId_fkey"
    FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
