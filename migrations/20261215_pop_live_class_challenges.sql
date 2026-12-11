-- Vencedores dos desafios da aula (Pop Live): pódio de cada desafio terminado, enviado pelo tablet no fim da aula.
CREATE TABLE IF NOT EXISTS pop_live_class_challenges(
  session_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  finished_at INTEGER,
  podium_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(session_id, seq)
);
