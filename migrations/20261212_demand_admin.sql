-- Agenda sob Demanda (admin): serviços da EVO por unidade e colunas de EVO, presença e taxa nas reservas.
CREATE TABLE IF NOT EXISTS demand_settings(
  unit TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, label TEXT, updated_by TEXT, updated_at INTEGER NOT NULL,
  PRIMARY KEY(unit,key));
ALTER TABLE demand_interests ADD COLUMN evo_sale_id INTEGER;
ALTER TABLE demand_interests ADD COLUMN evo_error TEXT;
ALTER TABLE demand_interests ADD COLUMN attendance_by TEXT;
ALTER TABLE demand_interests ADD COLUMN fee_sale_id INTEGER;
ALTER TABLE demand_interests ADD COLUMN fee_error TEXT;
ALTER TABLE demand_interests ADD COLUMN fee_by TEXT;
