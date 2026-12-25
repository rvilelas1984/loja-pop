-- Índices das consultas que o cron repete a cada minuto. Só acrescenta; não altera dados.
CREATE INDEX IF NOT EXISTS idx_evo_sync_runs_status ON evo_sync_schedule_runs(status,kind,updated_at);
CREATE INDEX IF NOT EXISTS idx_pop_live_sessions_status ON pop_live_sessions(status,started_at);
CREATE INDEX IF NOT EXISTS idx_checkin_versions_observed ON checkin_snapshot_versions(observed_at);
