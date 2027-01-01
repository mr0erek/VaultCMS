-- Initialize one new dedicated database. Never replace or reset an existing row.
CREATE TABLE vaultcms_site (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  origin TEXT NOT NULL,
  slug TEXT NOT NULL,
  public_id TEXT NOT NULL DEFAULT (lower(hex(randomblob(12)))),
  operation TEXT NOT NULL DEFAULT '',
  body TEXT,
  published_at INTEGER,
  CHECK (body IS NULL OR (json_valid(body) AND length(CAST(body AS BLOB)) <= 1048576)),
  CHECK ((body IS NULL) = (published_at IS NULL)),
  CHECK (body IS NULL OR operation <> '')
) STRICT;
INSERT INTO vaultcms_site (id,origin,slug) VALUES (1,'SITE_ORIGIN','SITE_SLUG');
