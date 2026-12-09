-- O mesmo número pode existir uma vez como sensor de bike e outra como relógio (ex.: bike 21 e relógio 21).
-- Antes o índice valia para todos os tipos juntos e recusava o cadastro com erro 500.
DROP INDEX IF EXISTS pop_live_active_number;
CREATE UNIQUE INDEX IF NOT EXISTS pop_live_active_number ON pop_live_devices(device_type,reference_number) WHERE active=1;
