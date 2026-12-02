-- Default integration types (Settings, Integration types). Separate from the
-- migration that adds the INTEGRATION_TYPE kind: a new enum value can be used
-- only once the statement that added it has been committed.
INSERT INTO "catalog_items" ("id", "kind", "name", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid(), 'INTEGRATION_TYPE', t.name, true, now(), now()
FROM (VALUES ('FIAS'), ('OHIP'), ('API'), ('Email'), ('SFTP upload'), ('File import / export'), ('Database link')) AS t(name)
WHERE NOT EXISTS (
  SELECT 1 FROM "catalog_items" c
  WHERE c."kind" = 'INTEGRATION_TYPE' AND lower(c."name") = lower(t.name) AND c."parent_id" IS NULL AND c."deleted_at" IS NULL
);
