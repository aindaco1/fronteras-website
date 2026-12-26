CREATE TABLE sponsor_form (
  id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, live INTEGER,
  draft TEXT, paused INTEGER NOT NULL DEFAULT 0, mutation TEXT
);
INSERT INTO sponsor_form(id,revision) VALUES(1,0);
CREATE TABLE sponsor_versions (
  version INTEGER PRIMARY KEY, definition TEXT NOT NULL CHECK(json_valid(definition)), created INTEGER NOT NULL
);
CREATE TABLE sponsor_audit (
  revision INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE sponsor_entries (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL REFERENCES sponsor_versions(version),
  answers TEXT NOT NULL CHECK(json_valid(answers)), created INTEGER NOT NULL, expires INTEGER NOT NULL,
  key_hash TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, challenge TEXT UNIQUE
);
CREATE INDEX sponsor_expiry ON sponsor_entries(expires);
CREATE INDEX sponsor_inbox ON sponsor_entries(created DESC,id DESC);
CREATE TABLE sponsor_mail (
  id TEXT PRIMARY KEY, entry TEXT NOT NULL UNIQUE REFERENCES sponsor_entries(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0, first_attempt INTEGER, due INTEGER NOT NULL,
  lease TEXT, provider_id TEXT
);
CREATE INDEX sponsor_due ON sponsor_mail(state,due);
CREATE TABLE sponsor_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
