-- PRJ-10: a parent project only groups; tasks, notes,
-- routines and tracks live in a sub-project. What was linked straight to a
-- parent (by Claude, email or imports) moves to its "Geral" sub-project,
-- created when missing. Focus blocks and targets on a parent stay (they
-- cover the whole project). Backup and rollback: tag pre-parent-to-geral-20261205
-- and the DB dump of that moment ().

DO $$
DECLARE
  p RECORD;
  geral_id TEXT;
  base TEXT;
  slug_try TEXT;
  n INT;
BEGIN
  FOR p IN
    SELECT par.id, par."workspaceId", par.slug FROM "Project" par
    WHERE EXISTS (SELECT 1 FROM "Project" c WHERE c."parentId" = par.id AND c."archivedAt" IS NULL)
      AND (
        EXISTS (SELECT 1 FROM "TaskProject" x WHERE x."projectId" = par.id) OR
        EXISTS (SELECT 1 FROM "NoteProject" x WHERE x."projectId" = par.id) OR
        EXISTS (SELECT 1 FROM "RoutineProject" x WHERE x."projectId" = par.id) OR
        EXISTS (SELECT 1 FROM "Track" x WHERE x."projectId" = par.id)
      )
  LOOP
    SELECT c.id INTO geral_id FROM "Project" c
      WHERE c."parentId" = p.id AND c."archivedAt" IS NULL AND lower(c.name) = 'geral'
      ORDER BY c."createdAt" LIMIT 1;
    IF geral_id IS NULL THEN
      base := split_part(p.slug, '/', 1) || '/geral';
      slug_try := base; n := 1;
      WHILE EXISTS (SELECT 1 FROM "Project" WHERE "workspaceId" = p."workspaceId" AND slug = slug_try) LOOP
        n := n + 1; slug_try := base || '-' || n;
      END LOOP;
      geral_id := 'c' || substr(md5(random()::text || p.id || clock_timestamp()::text), 1, 24);
      INSERT INTO "Project" (id, "workspaceId", name, slug, "parentId", "createdVia", "createdAt", "updatedAt")
      VALUES (geral_id, p."workspaceId", 'Geral', slug_try, p.id, 'SYSTEM', now(), now());
    END IF;

    INSERT INTO "TaskProject" ("taskId", "projectId")
      SELECT x."taskId", geral_id FROM "TaskProject" x
      WHERE x."projectId" = p.id
        -- Already in one of the parent's sub-projects: the parent link just goes.
        AND NOT EXISTS (SELECT 1 FROM "TaskProject" y JOIN "Project" c ON c.id = y."projectId" WHERE y."taskId" = x."taskId" AND c."parentId" = p.id)
    ON CONFLICT DO NOTHING;
    DELETE FROM "TaskProject" WHERE "projectId" = p.id;

    INSERT INTO "NoteProject" ("noteId", "projectId")
      SELECT x."noteId", geral_id FROM "NoteProject" x
      WHERE x."projectId" = p.id
        AND NOT EXISTS (SELECT 1 FROM "NoteProject" y JOIN "Project" c ON c.id = y."projectId" WHERE y."noteId" = x."noteId" AND c."parentId" = p.id)
    ON CONFLICT DO NOTHING;
    DELETE FROM "NoteProject" WHERE "projectId" = p.id;

    INSERT INTO "RoutineProject" ("routineId", "projectId")
      SELECT x."routineId", geral_id FROM "RoutineProject" x
      WHERE x."projectId" = p.id
        AND NOT EXISTS (SELECT 1 FROM "RoutineProject" y JOIN "Project" c ON c.id = y."projectId" WHERE y."routineId" = x."routineId" AND c."parentId" = p.id)
    ON CONFLICT DO NOTHING;
    DELETE FROM "RoutineProject" WHERE "projectId" = p.id;

    UPDATE "Track" SET "projectId" = geral_id WHERE "projectId" = p.id;
  END LOOP;
END $$;
