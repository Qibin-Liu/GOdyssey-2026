-- 独立手填库，不存平台原始记录、游标或报告快照。
CREATE TABLE manual_profile (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    alias TEXT NOT NULL,
    instance BLOB NOT NULL CHECK (length(instance) = 16),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    undo TEXT,
    checksum BLOB CHECK (length(checksum) = 32)
) STRICT;

CREATE TABLE entries (
    position INTEGER PRIMARY KEY CHECK (position > 0),
    body TEXT NOT NULL
) STRICT;

CREATE TABLE receipts (
    request_hash TEXT PRIMARY KEY CHECK (length(request_hash) = 64),
    payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64)
) STRICT, WITHOUT ROWID;

PRAGMA user_version = 1;
