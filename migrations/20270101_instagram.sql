-- Instagram Direct (Bike Pop). Created, seeded and upgraded on first use by ensureInstagram (lib/instagram.mjs); kept here as reference.
CREATE TABLE IF NOT EXISTS club_instagram_messages(mid TEXT PRIMARY KEY,contact_id TEXT NOT NULL,direction TEXT NOT NULL,body TEXT,attachment TEXT,actor TEXT,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_instagram_time ON club_instagram_messages(created_at);
CREATE INDEX IF NOT EXISTS idx_instagram_contact ON club_instagram_messages(contact_id,direction,created_at);
CREATE INDEX IF NOT EXISTS idx_instagram_chat ON club_instagram_messages(contact_id,created_at);
CREATE TABLE IF NOT EXISTS club_instagram_state(name TEXT PRIMARY KEY,at INTEGER NOT NULL);
-- Do not create club_instagram_contacts by hand: its absence is what triggers the setup.
