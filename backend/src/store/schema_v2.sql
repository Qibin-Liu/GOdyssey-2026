-- 只标识本地档案实例。与展示快照的 schemaVersion、平台用户 ID 无关。
CREATE TABLE profile_instance (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    instance BLOB NOT NULL CHECK (length(instance) = 16),
    backup_checksum BLOB CHECK (length(backup_checksum) = 32)
) STRICT;
INSERT INTO profile_instance (singleton, instance) VALUES (1, randomblob(16));
PRAGMA user_version = 2;
