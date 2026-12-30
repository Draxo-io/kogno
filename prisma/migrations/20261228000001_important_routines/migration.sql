-- TDY-02: a routine marked important makes its tasks starred; its place in the
-- hidden order carries over to the next occurrence.
ALTER TABLE "Routine" ADD COLUMN "important" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Routine" ADD COLUMN "rank" DOUBLE PRECISION NOT NULL DEFAULT 50;
-- The star used to expire at midnight; now it lasts until the task is done.
-- Stars that had already expired must not come back.
UPDATE "Task" SET "starredOn" = NULL WHERE "status" = 'NOT_DONE' AND "starredOn" < CURRENT_DATE;
