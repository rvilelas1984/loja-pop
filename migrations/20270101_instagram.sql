-- Instagram Direct (Bike Pop). Also created on first use by lib/instagram.mjs. Messages older than 90 days are deleted.
CREATE TABLE IF NOT EXISTS club_instagram_messages(mid TEXT PRIMARY KEY,contact_id TEXT NOT NULL,
 direction TEXT NOT NULL,body TEXT,attachment TEXT,actor TEXT,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_instagram_time ON club_instagram_messages(created_at);
CREATE INDEX IF NOT EXISTS idx_instagram_contact ON club_instagram_messages(contact_id,direction,created_at);
CREATE TABLE IF NOT EXISTS club_instagram_state(name TEXT PRIMARY KEY,at INTEGER NOT NULL);
