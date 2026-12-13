CREATE TABLE IF NOT EXISTS veiculos (id INTEGER PRIMARY KEY AUTOINCREMENT, empresa_id INTEGER NOT NULL REFERENCES empresas(id), usuario_id INTEGER NOT NULL REFERENCES usuarios(id), marca TEXT NOT NULL, modelo TEXT NOT NULL, ano INTEGER, placa TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (usuario_id, placa));
CREATE INDEX IF NOT EXISTS idx_veiculos_empresa ON veiculos(empresa_id, placa);
ALTER TABLE viagens ADD COLUMN veiculo_id INTEGER;
ALTER TABLE viagens ADD COLUMN veiculo TEXT;
ALTER TABLE viagens ADD COLUMN placa TEXT;
CREATE INDEX IF NOT EXISTS idx_viagens_placa ON viagens(empresa_id, placa);
