-- Agenda sob Demanda: motor de WhatsApp (liga/desliga e mensagens) e registro de envios (um por aluno e tipo).
CREATE TABLE IF NOT EXISTS demand_automations(key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, template TEXT, updated_by TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS demand_notifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL, interest_id INTEGER NOT NULL, kind TEXT NOT NULL,
  state TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(class_id, interest_id, kind));
