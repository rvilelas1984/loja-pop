-- Central do WhatsApp: every WhatsApp the system sent or tried to send (phone masked; codes/PINs never stored).
-- Also created on first use by lib/whatsapp-log.mjs. Records older than 90 days are deleted by the cron.
CREATE TABLE IF NOT EXISTS club_whatsapp_log(id INTEGER PRIMARY KEY AUTOINCREMENT,created_at INTEGER NOT NULL,
 source TEXT NOT NULL,unit TEXT,member_ref TEXT,name TEXT,phone_mask TEXT,kind TEXT,flow_id TEXT,label TEXT,
 status TEXT NOT NULL,error TEXT,actor TEXT);
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_time ON club_whatsapp_log(created_at);
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_source ON club_whatsapp_log(source,created_at);
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_status ON club_whatsapp_log(status,created_at);
-- Daily totals by origin and result, so the page summary reads a few dozen rows.
CREATE TABLE IF NOT EXISTS club_whatsapp_daily(day TEXT NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL,
 n INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,source,status));
