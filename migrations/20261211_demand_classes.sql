-- Agenda sob Demanda: aulas sob demanda e interesses dos alunos.
CREATE TABLE IF NOT EXISTS demand_classes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit TEXT NOT NULL CHECK(unit IN ('bike','gym')),
  name TEXT NOT NULL,
  teacher TEXT,
  class_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 45,
  capacity INTEGER NOT NULL,
  goal INTEGER NOT NULL,
  deadline_hours INTEGER NOT NULL DEFAULT 12,
  deadline_at INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 2500,
  on_miss TEXT NOT NULL DEFAULT 'cancel' CHECK(on_miss IN ('cancel','manual')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','confirmed','cancelled','done')),
  interested INTEGER NOT NULL DEFAULT 0,
  confirmed_at INTEGER,
  cancelled_at INTEGER,
  evo_activity_ref TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_demand_classes_unit_date ON demand_classes(unit,status,class_date);
CREATE INDEX IF NOT EXISTS idx_demand_classes_deadline ON demand_classes(status,deadline_at);
CREATE TABLE IF NOT EXISTS demand_interests(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  pay_method TEXT NOT NULL CHECK(pay_method IN ('totalpass','wellhub','credits')),
  bike INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','withdrawn','cancelled')),
  rules_version TEXT NOT NULL,
  fee_cents INTEGER NOT NULL,
  accepted_at INTEGER NOT NULL,
  withdrawn_at INTEGER,
  evo_state TEXT,
  attendance TEXT,
  fee_state TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_demand_interest_member ON demand_interests(class_id,member_id) WHERE status='active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_demand_interest_bike ON demand_interests(class_id,bike) WHERE status='active' AND bike IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_demand_interest_member ON demand_interests(member_id,status);
