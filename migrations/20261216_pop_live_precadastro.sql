-- Pop Live: pré-cadastro "aguardando validação" (o aluno nunca fica sem entrar) e o intervalo da consulta EVO
-- no primeiro acesso. O worker aplica isto sozinho (ensurePrecadastroSchema); o arquivo documenta o esquema.
ALTER TABLE pop_live_accounts ADD COLUMN validation_status TEXT; -- pending | validated | visitor (NULL = conta antiga já ligada)
ALTER TABLE pop_live_accounts ADD COLUMN validation_reason TEXT; -- nao_encontrado | dados_nao_conferem | cadastro_incompleto
ALTER TABLE pop_live_accounts ADD COLUMN validated_at TEXT;
CREATE INDEX IF NOT EXISTS idx_pop_live_accounts_validation ON pop_live_accounts(validation_status);
CREATE TABLE IF NOT EXISTS pop_live_evo_lookups(cpf_hash TEXT PRIMARY KEY,ip_hash TEXT,looked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_pop_live_evo_lookups_ip ON pop_live_evo_lookups(ip_hash,looked_at);
