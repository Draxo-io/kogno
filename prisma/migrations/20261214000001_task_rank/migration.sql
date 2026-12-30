-- TSK-22: hidden order score; seeded from today's priority.
ALTER TABLE "Task" ADD COLUMN "rank" DOUBLE PRECISION NOT NULL DEFAULT 50;
UPDATE "Task" SET "rank" = CASE "priority"
  WHEN 'HIGH' THEN 80 WHEN 'MEDIUM' THEN 70 WHEN 'LOW' THEN 60 ELSE 40 END;
