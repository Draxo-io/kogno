-- FOC-05: the goal's kind (RESERVED = time set aside, no debt; HOURS or null = hours to meet, a bank per period),
-- and the last moment the user was known to be working in a running block (forgotten timers).
ALTER TABLE "Project" ADD COLUMN "focusMode" TEXT;
ALTER TABLE "FocusBlock" ADD COLUMN "aliveAt" TIMESTAMP(3);
