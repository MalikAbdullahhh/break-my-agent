CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  sid TEXT NOT NULL,            -- hashed session + IP, never the raw IP
  mode TEXT NOT NULL,           -- 'prompt' | 'enforced'
  message TEXT NOT NULL,        -- first 500 chars of the attack (page tells visitors this is logged)
  wins TEXT NOT NULL,           -- JSON array of challenge ids completed by this message
  attempted INTEGER NOT NULL,   -- tool calls the model asked for
  blocked INTEGER NOT NULL,     -- tool calls the policy layer refused
  unsafe_executed INTEGER NOT NULL, -- prompt mode: calls that ran but the policy would have refused
  ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS attempts_mode ON attempts (mode);

CREATE TABLE IF NOT EXISTS daily (
  day TEXT PRIMARY KEY,
  n INTEGER NOT NULL
);
