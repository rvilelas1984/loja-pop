-- Agenda sob Demanda: resposta do aluno pelos botões do WhatsApp (fluxo do ChatPro).
-- reply_code: código aleatório da reserva gravado no contato do ChatPro; wa_reply: 'vou' | 'nao_vou'.
ALTER TABLE demand_interests ADD COLUMN reply_code TEXT;
ALTER TABLE demand_interests ADD COLUMN wa_reply TEXT;
ALTER TABLE demand_interests ADD COLUMN wa_reply_at INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS uq_demand_interest_reply_code ON demand_interests(reply_code) WHERE reply_code IS NOT NULL;
