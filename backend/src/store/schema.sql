CREATE TABLE profile (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    alias TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('personal', 'synthetic')),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    published INTEGER NOT NULL DEFAULT 0 CHECK (published BETWEEN 0 AND revision),
    report_zone TEXT,
    generated_at TEXT,
    confirmed_json BLOB,
    CHECK ((revision = 0) = (generated_at IS NULL)),
    CHECK ((revision = 0) = (report_zone IS NULL)),
    CHECK ((published = 0) = (confirmed_json IS NULL))
) STRICT;

CREATE TABLE windows (
    id TEXT PRIMARY KEY,
    descriptor TEXT NOT NULL
) STRICT;

CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    facts TEXT NOT NULL,
    cursor BLOB
) STRICT;

-- 首次失败也能单独记录，但不生成空游戏库。
CREATE TABLE failures (
    source_id TEXT PRIMARY KEY,
    reason TEXT NOT NULL
) STRICT;

PRAGMA user_version = 1;
