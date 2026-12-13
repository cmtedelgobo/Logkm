-- StratKm - banco de dados (Cloudflare D1)
-- Rodar uma vez no console do D1 (ou: wrangler d1 execute stratkm --remote --file=schema.sql)

CREATE TABLE IF NOT EXISTS empresas (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  nome       TEXT NOT NULL,
  plano      TEXT NOT NULL DEFAULT 'basico' CHECK (plano IN ('basico','pro','ultimate')),
  custo_km   REAL NOT NULL DEFAULT 0,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS usuarios (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id    INTEGER NOT NULL REFERENCES empresas(id),
  nome          TEXT NOT NULL,
  login         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash    TEXT NOT NULL,
  senha_salt    TEXT NOT NULL,
  perfil        TEXT NOT NULL CHECK (perfil IN ('gestor','colaborador')),
  cargo         TEXT,
  telefone      TEXT,
  ativo         INTEGER NOT NULL DEFAULT 1,
  trocar_senha  INTEGER NOT NULL DEFAULT 0,
  ultimo_acesso TEXT,
  criado_em     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_usuarios_empresa ON usuarios(empresa_id);

CREATE TABLE IF NOT EXISTS sessoes (
  token      TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  expira_em  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessoes_usuario ON sessoes(usuario_id);

CREATE TABLE IF NOT EXISTS viagens (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id  INTEGER NOT NULL REFERENCES empresas(id),
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
  status      TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','fechada')),
  destino     TEXT NOT NULL DEFAULT 'proprio' CHECK (destino IN ('proprio','agrovelix','logbio')),
  finalidade  TEXT,
  km_inicial  REAL NOT NULL,
  km_final    REAL,
  lat_ini     REAL, lng_ini REAL,
  lat_fim     REAL, lng_fim REAL,
  aberta_em   TEXT NOT NULL DEFAULT (datetime('now')),
  fechada_em  TEXT
);
CREATE INDEX IF NOT EXISTS idx_viagens_empresa ON viagens(empresa_id, aberta_em);
CREATE INDEX IF NOT EXISTS idx_viagens_usuario ON viagens(usuario_id, status);
