-- FOC-04 (11/12/2026): goals ("how much") and the week's focus plan (daily
-- quotas, no start time) replace the weekly slot. The slot columns stay,
-- unused, and are emptied; quotas are FocusBlock rows made week by week.
-- Backup:
UPDATE "Project" SET "slotWeekdays" = '{}', "slotStartTime" = NULL, "slotMinutes" = NULL
WHERE cardinality("slotWeekdays") > 0 OR "slotStartTime" IS NOT NULL OR "slotMinutes" IS NOT NULL;

-- Quotas have no start time: today's and later blocks lose theirs.
UPDATE "FocusBlock" SET "startTime" = NULL WHERE "startTime" IS NOT NULL AND "day" >= CURRENT_DATE;
