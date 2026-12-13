-- LogKm v2 - banco de dados completo (para um banco NOVO, vazio)
-- Para atualizar o banco que já está no ar, use migracao-v2.sql

CREATE TABLE IF NOT EXISTS empresas (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  nome       TEXT NOT NULL,
  plano      TEXT NOT NULL DEFAULT 'basico' CHECK (plano IN ('basico','pro','ultimate')),
  custo_km   REAL NOT NULL DEFAULT 0,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS usuarios (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id    INTEGER REFERENCES empresas(id),
  nome          TEXT NOT NULL,
  login         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash    TEXT NOT NULL,
  senha_salt    TEXT NOT NULL,
  perfil        TEXT NOT NULL CHECK (perfil IN ('adm','master','gestor','financeiro','colaborador')),
  cargo         TEXT,
  telefone      TEXT,
  uf            TEXT,
  cidade        TEXT,
  valor_km      REAL NOT NULL DEFAULT 0,
  ativo         INTEGER NOT NULL DEFAULT 1,
  excluido      INTEGER NOT NULL DEFAULT 0,
  permissoes    TEXT,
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

CREATE TABLE IF NOT EXISTS motivos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id),
  nome       TEXT NOT NULL,
  exige_obs  INTEGER NOT NULL DEFAULT 0,
  ordem      INTEGER NOT NULL DEFAULT 100,
  ativo      INTEGER NOT NULL DEFAULT 1,
  UNIQUE (empresa_id, nome)
);

CREATE TABLE IF NOT EXISTS veiculos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  marca      TEXT NOT NULL,
  modelo     TEXT NOT NULL,
  ano        INTEGER,
  placa      TEXT NOT NULL,
  ativo      INTEGER NOT NULL DEFAULT 1,
  excluido   INTEGER NOT NULL DEFAULT 0,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (usuario_id, placa)
);
CREATE INDEX IF NOT EXISTS idx_veiculos_empresa ON veiculos(empresa_id, placa);

CREATE TABLE IF NOT EXISTS fechamentos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id    INTEGER NOT NULL REFERENCES empresas(id),
  numero        INTEGER NOT NULL,
  usuario_id    INTEGER NOT NULL REFERENCES usuarios(id),
  status        TEXT NOT NULL DEFAULT 'fechado' CHECK (status IN ('fechado','pago','cancelado')),
  qtd_viagens   INTEGER NOT NULL DEFAULT 0,
  total_km      REAL NOT NULL DEFAULT 0,
  total_valor   REAL NOT NULL DEFAULT 0,
  periodo_ini   TEXT,
  periodo_fim   TEXT,
  criado_por    INTEGER REFERENCES usuarios(id),
  criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
  pago_por      INTEGER REFERENCES usuarios(id),
  pago_em       TEXT,
  cancelado_por INTEGER REFERENCES usuarios(id),
  cancelado_em  TEXT,
  UNIQUE (empresa_id, numero)
);

CREATE TABLE IF NOT EXISTS viagens (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id    INTEGER NOT NULL REFERENCES empresas(id),
  usuario_id    INTEGER NOT NULL REFERENCES usuarios(id),
  status        TEXT NOT NULL DEFAULT 'andamento' CHECK (status IN ('andamento','pendente','fechada','paga','cancelada')),
  sistema       TEXT NOT NULL DEFAULT 'proprio' CHECK (sistema IN ('proprio','agrovelix','logbio')),
  destino       TEXT,
  veiculo_id    INTEGER REFERENCES veiculos(id),
  veiculo       TEXT,
  placa         TEXT,
  motivo_id     INTEGER REFERENCES motivos(id),
  motivo        TEXT,
  finalidade    TEXT,
  observacao    TEXT,
  km_inicial    REAL NOT NULL,
  km_final      REAL,
  inicio        TEXT NOT NULL DEFAULT (datetime('now')),
  fim           TEXT,
  valor_km      REAL,
  valor         REAL,
  foto_ini      TEXT,
  foto_fim      TEXT,
  fechamento_id INTEGER REFERENCES fechamentos(id),
  criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
  cancelada_em  TEXT,
  excluida      INTEGER NOT NULL DEFAULT 0,
  excluida_por  INTEGER,
  excluida_em   TEXT
);
CREATE INDEX IF NOT EXISTS idx_viagens_empresa ON viagens(empresa_id, inicio);
CREATE INDEX IF NOT EXISTS idx_viagens_usuario ON viagens(usuario_id, status);
CREATE INDEX IF NOT EXISTS idx_viagens_fechamento ON viagens(fechamento_id);
CREATE INDEX IF NOT EXISTS idx_viagens_placa ON viagens(empresa_id, placa);
