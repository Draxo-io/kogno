-- NOT-30: one-paragraph recap of a meeting note, shown on the next agenda.
ALTER TABLE "Note" ADD COLUMN "recapText" TEXT;
ALTER TABLE "Note" ADD COLUMN "recapAt" TIMESTAMP(3);
