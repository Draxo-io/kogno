-- L03: new workspaces detect the dictation language ("auto") instead of
-- assuming Portuguese. Existing workspaces keep the language they have.
ALTER TABLE "Workspace" ALTER COLUMN "dictationLanguage" SET DEFAULT 'auto';
