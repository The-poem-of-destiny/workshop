CREATE TABLE startup_block_daily (
  day TEXT NOT NULL,            -- UTC YYYY-MM-DD
  source TEXT NOT NULL CHECK (source IN ('script','web')),
  engine TEXT NOT NULL CHECK (engine IN ('chromium','webkit','gecko','other')),
  major INTEGER NOT NULL CHECK (major BETWEEN 0 AND 999),
  platform TEXT NOT NULL CHECK (platform IN ('android','ios','desktop','other')),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source, engine, major, platform)
);
