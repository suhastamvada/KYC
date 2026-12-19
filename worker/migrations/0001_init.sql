-- KYC Option 2: OAuth sessions, votes, amendments, anti-abuse telemetry.
-- verification_tier defaults to 'oauth' so Anon Aadhaar can be added later
-- without a schema rewrite.

CREATE TABLE users (
  user_hash TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  display_name TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'oauth',
  account_created_at TEXT,
  github_login TEXT,
  encrypted_token TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  user_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_hash) REFERENCES users(user_hash)
);

CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  redirect_to TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE proposals (
  discussion_number INTEGER PRIMARY KEY,
  discussion_id TEXT NOT NULL,
  title TEXT NOT NULL,
  author_hash TEXT NOT NULL,
  author_provider TEXT NOT NULL,
  author_display TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'oauth',
  created_at TEXT NOT NULL,
  last_substantive_revision_at TEXT NOT NULL
);

CREATE TABLE votes (
  discussion_number INTEGER NOT NULL,
  user_hash TEXT NOT NULL,
  vote TEXT NOT NULL CHECK (vote IN ('up', 'down')),
  provider TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'oauth',
  account_created_at TEXT,
  asn INTEGER,
  as_organization TEXT,
  colo TEXT,
  github_synced INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (discussion_number, user_hash)
);

CREATE TABLE vote_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discussion_number INTEGER NOT NULL,
  user_hash TEXT NOT NULL,
  vote TEXT,
  previous_vote TEXT,
  provider TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'oauth',
  account_created_at TEXT,
  asn INTEGER,
  as_organization TEXT,
  colo TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE amendments (
  id TEXT PRIMARY KEY,
  discussion_number INTEGER NOT NULL,
  comment_id TEXT,
  comment_url TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('amendment', 'objection')),
  section TEXT NOT NULL CHECK (section IN ('problem', 'evidence', 'reform', 'tradeoffs', 'affected')),
  body TEXT NOT NULL,
  author_hash TEXT NOT NULL,
  author_display TEXT NOT NULL,
  author_provider TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'oauth',
  created_at TEXT NOT NULL
);

CREATE TABLE amendment_votes (
  amendment_id TEXT NOT NULL,
  user_hash TEXT NOT NULL,
  vote TEXT NOT NULL CHECK (vote IN ('up', 'down')),
  provider TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'oauth',
  account_created_at TEXT,
  asn INTEGER,
  as_organization TEXT,
  colo TEXT,
  github_synced INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (amendment_id, user_hash)
);

CREATE TABLE rate_limits (
  bucket_key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket_key, window_start)
);

CREATE TABLE altcha_used (
  challenge TEXT PRIMARY KEY,
  used_at TEXT NOT NULL
);

CREATE TABLE form_tokens (
  token TEXT PRIMARY KEY,
  issued_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE anomalies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discussion_number INTEGER,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discussion_number INTEGER NOT NULL,
  actor_hash TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_sessions_user ON sessions(user_hash);
CREATE INDEX idx_votes_discussion ON votes(discussion_number);
CREATE INDEX idx_vote_events_disc_time ON vote_events(discussion_number, created_at);
CREATE INDEX idx_amendments_discussion ON amendments(discussion_number);
CREATE INDEX idx_anomalies_discussion ON anomalies(discussion_number, created_at);
