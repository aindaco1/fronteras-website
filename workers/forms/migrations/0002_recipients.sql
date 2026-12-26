ALTER TABLE sponsor_mail RENAME TO sponsor_mail_single;
CREATE TABLE sponsor_mail (
  id TEXT PRIMARY KEY, entry TEXT NOT NULL REFERENCES sponsor_entries(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0, first_attempt INTEGER, due INTEGER NOT NULL,
  lease TEXT, provider_id TEXT, UNIQUE(entry,recipient)
);
INSERT INTO sponsor_mail SELECT * FROM sponsor_mail_single;
DROP TABLE sponsor_mail_single;
CREATE INDEX sponsor_due ON sponsor_mail(state,due);
