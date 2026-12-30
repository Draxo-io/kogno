-- UNI-01: stable project identity.
--
-- Project.slug — "acme/geral": the group's slug, "/", the project's slug.
-- Set once, unique per workspace, never changed by a rename or a move (the app
-- keeps the old name in `aliases`). Names are compared in Unicode NFC.
--
-- Backfill (deterministic): every project without a slug gets one from its
-- name — NFC, accents stripped (NFD minus combining marks), lower case, runs
-- of anything but [a-z0-9] become "-", at most 60 characters. Sub-projects
-- are prefixed with their group's slug. Groups go first, then by creation
-- date and id; a taken slug gets "-2", "-3"… The same rule as
-- src/lib/project-slug.ts.
--
-- Additive and idempotent: guarded, a no-op where the column, the values and
-- the index already exist.

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "slug" TEXT;

DO $$
DECLARE
  r RECORD;
  part TEXT;
  parent_slug TEXT;
  base TEXT;
  cand TEXT;
  n INT;
BEGIN
  FOR r IN
    SELECT p.id, p."workspaceId", p.name, p."parentId"
    FROM "Project" p
    WHERE p.slug IS NULL
    ORDER BY (p."parentId" IS NOT NULL), p."createdAt", p.id
  LOOP
    part := lower(regexp_replace(normalize(normalize(r.name, NFC), NFD), '[̀-ͯ]', '', 'g'));
    part := regexp_replace(part, '[^a-z0-9]+', '-', 'g');
    part := regexp_replace(left(regexp_replace(part, '^-+|-+$', '', 'g'), 60), '-+$', '', 'g');
    IF part = '' THEN part := 'project'; END IF;

    base := part;
    IF r."parentId" IS NOT NULL THEN
      SELECT slug INTO parent_slug FROM "Project" WHERE id = r."parentId";
      IF parent_slug IS NULL THEN
        -- The group has no slug yet (an unusual 3-level row): use its name.
        SELECT regexp_replace(regexp_replace(lower(regexp_replace(normalize(normalize(name, NFC), NFD), '[̀-ͯ]', '', 'g')), '[^a-z0-9]+', '-', 'g'), '^-+|-+$', '', 'g')
          INTO parent_slug FROM "Project" WHERE id = r."parentId";
      END IF;
      IF parent_slug IS NOT NULL AND parent_slug <> '' THEN
        base := split_part(parent_slug, '/', 1) || '/' || part;
      END IF;
    END IF;

    cand := base;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM "Project" WHERE "workspaceId" = r."workspaceId" AND slug = cand) LOOP
      n := n + 1;
      cand := base || '-' || n;
    END LOOP;

    UPDATE "Project" SET slug = cand WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE "Project" ALTER COLUMN "slug" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "Project_workspaceId_slug_key" ON "Project"("workspaceId", "slug");
