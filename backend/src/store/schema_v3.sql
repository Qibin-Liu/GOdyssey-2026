-- 分开校验最新事实、同步进度和最后确认版。迁移事务在提交前填入三个校验值。
ALTER TABLE profile_instance ADD COLUMN facts_checksum BLOB CHECK (length(facts_checksum) = 32);
ALTER TABLE profile_instance ADD COLUMN sync_checksum BLOB CHECK (length(sync_checksum) = 32);
ALTER TABLE profile_instance ADD COLUMN publication_checksum BLOB CHECK (length(publication_checksum) = 32);
PRAGMA user_version = 3;
