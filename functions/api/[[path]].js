// LogKm v2 - API (Cloudflare Workers + D1)
// Perfis: adm (dono do sistema, vê tudo), gestor, financeiro, colaborador (motorista)

const PLANOS = {
  basico:   { colaboradores: 5,   gestores: 1 },
  pro:      { colaboradores: 15,  gestores: 2 },
  ultimate: { colaboradores: 100, gestores: 5 },
};
const SISTEMAS = ['proprio', 'agrovelix', 'logbio'];
const VIAJANTES = ['colaborador', 'gestor', 'financeiro', 'master'];
// ---------- permissões ----------
// cada perfil tem um padrão; a master (ou o ADM) pode ligar/desligar cada item por usuário
const PERMISSOES = {
  painel:           'Acessar a Gestão (ver viagens, fechamentos e usuários de todos)',
  usuarios:         'Criar, editar e excluir prestadores',
  usuarios_gestao:  'Criar e editar gestores e financeiros',
  fechamento:       'Gerar e cancelar fechamentos',
  pagamento:        'Marcar fechamentos como pagos',
  cancelar_viagem:  'Cancelar viagens de outros usuários',
  valor_km:         'Definir o valor do km rodado',
  motivos:          'Cadastrar e editar motivos de viagem',
  veiculos:         'Editar e desativar veículos de outros usuários',
};
const PADRAO = {
  adm:         Object.fromEntries(Object.keys(PERMISSOES).map(k => [k, true])),
  master:      Object.fromEntries(Object.keys(PERMISSOES).map(k => [k, true])),
  gestor:      { painel: true, usuarios: true, usuarios_gestao: false, fechamento: true, pagamento: false, cancelar_viagem: true, valor_km: true, motivos: true, veiculos: true },
  financeiro:  { painel: true, usuarios: false, usuarios_gestao: false, fechamento: false, pagamento: true, cancelar_viagem: false, valor_km: false, motivos: false, veiculos: false },
  colaborador: Object.fromEntries(Object.keys(PERMISSOES).map(k => [k, false])),
};
function permissoesDe(u) {
  const base = { ...(PADRAO[u.perfil] || PADRAO.colaborador) };
  if (u.perfil === 'adm' || u.perfil === 'master') return base; // sempre tudo
  try {
    const extra = JSON.parse(u.permissoes || '{}');
    for (const k of Object.keys(PERMISSOES)) if (typeof extra[k] === 'boolean') base[k] = extra[k];
  } catch {}
  return base;
}
const pode = (u, chave) => !!permissoesDe(u)[chave];
function exigir(c, chave) { if (!pode(c.u, chave)) throw erro(403, 'Sem permissão para isso.'); }

// quem enxerga o usuário MASTER
const veMaster = perfil => perfil === 'master' || perfil === 'adm';
const DIAS_SESSAO = 30;
const COOKIE = 'sk_sessao';
const FUSO = '-3 hours'; // horário de Brasília

class HttpErro extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const erro = (status, msg) => new HttpErro(status, msg);

function json(dados, status = 200, headers = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}
async function corpo(request) {
  try { return await request.json(); } catch { throw erro(400, 'Dados inválidos.'); }
}
const texto = (v, max = 120) => (v ?? '').toString().trim().slice(0, max);
function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function valorDinheiro(v) {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v).trim();
  // aceita "0,85" "0.85" "1.234,50"
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  if (!Number.isFinite(n) || n < 0) throw erro(400, 'Valor do km inválido.');
  return Math.round(n * 100) / 100;
}
const arred = n => Math.round(n * 100) / 100;

// data/hora vinda do navegador (ISO) -> 'AAAA-MM-DD HH:MM:SS' em UTC
function dataHoraUTC(v, nome) {
  if (!v) return new Date().toISOString().slice(0, 19).replace('T', ' ');
  const d = new Date(v);
  if (isNaN(d)) throw erro(400, `Data/hora de ${nome} inválida.`);
  if (d.getTime() > Date.now() + 10 * 60000) throw erro(400, `A data/hora de ${nome} não pode ser no futuro.`);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// ---------- senha ----------
const ITERACOES = 100000;
const paraHex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const deHex = hex => new Uint8Array(hex.match(/.{2}/g).map(h => parseInt(h, 16)));
async function hashSenha(senha, saltHex) {
  const salt = saltHex ? deHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERACOES }, chave, 256);
  return { hash: paraHex(bits), salt: paraHex(salt) };
}
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function validarSenha(s) { if (!s || String(s).length < 6) throw erro(400, 'A senha precisa ter pelo menos 6 caracteres.'); }
function validarLogin(l) {
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(l)) throw erro(400, 'Login inválido: use de 3 a 40 letras, números, ponto, traço ou sublinhado (sem espaço).');
}

// ---------- sessão ----------
function lerCookie(request, nome) {
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + nome + '=([^;]+)'));
  return m ? m[1] : null;
}
async function criarSessao(DB, usuarioId) {
  const token = paraHex(crypto.getRandomValues(new Uint8Array(32)));
  await DB.batch([
    DB.prepare(`INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, datetime('now', ?))`).bind(token, usuarioId, `+${DIAS_SESSAO} days`),
    DB.prepare(`UPDATE usuarios SET ultimo_acesso = datetime('now') WHERE id = ?`).bind(usuarioId),
    DB.prepare(`DELETE FROM sessoes WHERE expira_em < datetime('now')`),
  ]);
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${DIAS_SESSAO * 86400}`;
}
async function usuarioLogado(request, DB) {
  const token = lerCookie(request, COOKIE);
  if (!token) return null;
  return await DB.prepare(`
    SELECT u.id, u.empresa_id, u.nome, u.login, u.perfil, u.cargo, u.trocar_senha, u.valor_km, u.uf, u.cidade, u.permissoes,
           e.nome AS empresa, e.plano
      FROM sessoes s
      JOIN usuarios u ON u.id = s.usuario_id
      LEFT JOIN empresas e ON e.id = u.empresa_id
     WHERE s.token = ? AND s.expira_em > datetime('now') AND u.ativo = 1`).bind(token).first();
}

// contexto: quem está logado e em qual empresa ele está agindo
async function contexto(request, DB, perfisPermitidos) {
  const u = await usuarioLogado(request, DB);
  if (!u) throw erro(401, 'Faça login novamente.');
  if (perfisPermitidos && !perfisPermitidos.includes(u.perfil)) throw erro(403, 'Sem permissão para isso.');
  if (u.trocar_senha) throw erro(403, 'Troque sua senha antes de continuar.');
  let empresaId = u.empresa_id;
  if (u.perfil === 'adm') {
    empresaId = Number(request.headers.get('x-empresa')) || null;
  }
  return { u, empresaId };
}
function exigirEmpresa(c) {
  if (!c.empresaId) throw erro(400, 'Selecione uma empresa.');
  return c.empresaId;
}
async function planoDaEmpresa(DB, empresaId) {
  const e = await DB.prepare('SELECT plano FROM empresas WHERE id = ?').bind(empresaId).first();
  if (!e) throw erro(404, 'Empresa não encontrada.');
  return PLANOS[e.plano] || PLANOS.basico;
}

// quais perfis cada um pode ver/gerenciar
function perfisVisiveis(perfil) {
  if (perfil === 'adm') return ['master', 'gestor', 'financeiro', 'colaborador'];
  if (perfil === 'master') return ['master', 'gestor', 'financeiro', 'colaborador'];
  if (perfil === 'gestor') return ['gestor', 'financeiro', 'colaborador'];
  if (perfil === 'financeiro') return ['gestor', 'financeiro', 'colaborador'];
  return [];
}
function perfisGerenciaveis(u) {
  if (u.perfil === 'adm') return ['master', 'gestor', 'financeiro', 'colaborador'];
  if (u.perfil === 'master') return ['gestor', 'financeiro', 'colaborador'];
  const lista = [];
  if (pode(u, 'usuarios_gestao')) lista.push('gestor', 'financeiro');
  if (pode(u, 'usuarios')) lista.push('colaborador');
  return lista;
}

// filtros de período (datas locais AAAA-MM-DD)
function filtrosViagem(url, filtros, args) {
  const de = url.searchParams.get('de'), ate = url.searchParams.get('ate');
  if (de && /^\d{4}-\d{2}-\d{2}$/.test(de)) { filtros.push(`date(v.inicio, '${FUSO}') >= ?`); args.push(de); }
  if (ate && /^\d{4}-\d{2}-\d{2}$/.test(ate)) { filtros.push(`date(v.inicio, '${FUSO}') <= ?`); args.push(ate); }
  const local = texto(url.searchParams.get('local'), 60);
  if (local) { filtros.push(`(v.destino LIKE ? OR v.finalidade LIKE ?)`); args.push(`%${local}%`, `%${local}%`); }
  const placa = texto(url.searchParams.get('placa'), 10).toUpperCase();
  if (placa) { filtros.push('v.placa = ?'); args.push(placa); }
  const motivo = Number(url.searchParams.get('motivo'));
  if (motivo) { filtros.push('v.motivo_id = ?'); args.push(motivo); }
  const status = url.searchParams.get('status');
  if (status && ['andamento', 'pendente', 'fechada', 'paga', 'cancelada'].includes(status)) { filtros.push('v.status = ?'); args.push(status); }
  else if (!status) { filtros.push(`v.status <> 'cancelada'`); }
}

const SQL_VIAGEM = `
  SELECT v.*, u.nome AS colaborador, e.custo_km AS valor_km_atual, f.numero AS fechamento_numero,
         COALESCE(mo.exige_obs, 0) AS motivo_exige_obs,
         CASE WHEN v.km_final IS NOT NULL THEN v.km_final - v.km_inicial END AS km_rodado
    FROM viagens v
    JOIN usuarios u ON u.id = v.usuario_id
    JOIN empresas e ON e.id = v.empresa_id
    LEFT JOIN motivos mo ON mo.id = v.motivo_id
    LEFT JOIN fechamentos f ON f.id = v.fechamento_id`;

const MOTIVOS_PADRAO = [
  ['CARREGAMENTO DE ANIMAIS', 0], ['DESLOCAMENTO DE FUNCIONÁRIOS', 0], ['ATENDIMENTO MÉDICO', 0],
  ['URGÊNCIAS ADMINISTRATIVAS', 0], ['COMPRA DE INSUMOS', 0], ['OUTROS', 1],
];
async function garantirMotivos(DB, emp) {
  const r = await DB.prepare('SELECT COUNT(*) AS n FROM motivos WHERE empresa_id = ?').bind(emp).first();
  if (r.n > 0) return;
  await DB.batch(MOTIVOS_PADRAO.map(([nome, exige], i) =>
    DB.prepare('INSERT OR IGNORE INTO motivos (empresa_id, nome, exige_obs, ordem) VALUES (?, ?, ?, ?)').bind(emp, nome, exige, (i + 1) * 10)));
}
function validarObs(obs, exige) {
  if (exige && (!obs || obs.trim().length < 5)) throw erro(400, 'Para o motivo "OUTROS" a observação é obrigatória (mínimo 5 caracteres).');
}

// ---------- rotas ----------
async function rotear(method, path, request, env) {
  const DB = env.DB;
  if (!DB) throw erro(500, 'Banco D1 não ligado (binding "DB").');
  const url = new URL(request.url);
  let m;

  // ===== acesso =====
  if (method === 'GET' && path === '/status') {
    const r = await DB.prepare(`SELECT COUNT(*) AS n FROM usuarios`).first();
    return json({ configurado: r.n > 0 });
  }

  if (method === 'POST' && path === '/setup') {
    const r = await DB.prepare(`SELECT COUNT(*) AS n FROM usuarios`).first();
    if (r.n > 0) throw erro(403, 'O sistema já foi configurado.');
    const d = await corpo(request);
    const empresa = texto(d.empresa), nome = texto(d.nome), login = texto(d.login, 40);
    const plano = PLANOS[d.plano] ? d.plano : 'basico';
    if (!empresa || !nome) throw erro(400, 'Preencha o nome da empresa e o seu nome.');
    validarLogin(login); validarSenha(d.senha);
    const e = await DB.prepare('INSERT INTO empresas (nome, plano) VALUES (?, ?) RETURNING id').bind(empresa, plano).first();
    const { hash, salt } = await hashSenha(d.senha);
    const u = await DB.prepare(`INSERT INTO usuarios (empresa_id, nome, login, senha_hash, senha_salt, perfil)
      VALUES (?, ?, ?, ?, ?, 'master') RETURNING id`).bind(e.id, nome, login, hash, salt).first();
    return json({ ok: true }, 200, { 'set-cookie': await criarSessao(DB, u.id) });
  }

  if (method === 'POST' && path === '/login') {
    const d = await corpo(request);
    const u = await DB.prepare(`SELECT u.id, u.senha_hash, u.senha_salt, u.ativo, u.perfil, e.id AS emp
      FROM usuarios u LEFT JOIN empresas e ON e.id = u.empresa_id WHERE u.login = ?`).bind(texto(d.login, 40)).first();
    const falha = erro(401, 'Login ou senha incorretos.');
    if (!u) { await hashSenha(String(d.senha || 'x')); throw falha; }
    const { hash } = await hashSenha(String(d.senha || ''), u.senha_salt);
    if (!iguais(hash, u.senha_hash)) throw falha;
    if (!u.ativo) throw erro(403, 'Usuário desativado. Fale com o seu gestor.');
    return json({ ok: true }, 200, { 'set-cookie': await criarSessao(DB, u.id) });
  }

  if (method === 'POST' && path === '/logout') {
    const token = lerCookie(request, COOKIE);
    if (token) await DB.prepare('DELETE FROM sessoes WHERE token = ?').bind(token).run();
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0` });
  }

  if (method === 'GET' && path === '/me') {
    const u = await usuarioLogado(request, DB);
    if (!u) return json({ usuario: null });
    const { permissoes, ...resto } = u;
    return json({ usuario: { ...resto, permissoes: permissoesDe(u), limites: PLANOS[u.plano] || null } });
  }

  if (method === 'POST' && path === '/senha') {
    const u = await usuarioLogado(request, DB);
    if (!u) throw erro(401, 'Faça login novamente.');
    const d = await corpo(request);
    const atual = await DB.prepare('SELECT senha_hash, senha_salt FROM usuarios WHERE id = ?').bind(u.id).first();
    const { hash: hA } = await hashSenha(String(d.atual || ''), atual.senha_salt);
    if (!iguais(hA, atual.senha_hash)) throw erro(400, 'A senha atual está errada.');
    validarSenha(d.nova);
    if (d.nova === d.atual) throw erro(400, 'A nova senha precisa ser diferente da atual.');
    const { hash, salt } = await hashSenha(d.nova);
    await DB.prepare('UPDATE usuarios SET senha_hash = ?, senha_salt = ?, trocar_senha = 0 WHERE id = ?').bind(hash, salt, u.id).run();
    return json({ ok: true });
  }

  // ===== ADM: empresas =====
  if (method === 'GET' && path === '/empresas') {
    await contexto(request, DB, ['adm']);
    const r = await DB.prepare(`
      SELECT e.*,
        (SELECT COUNT(*) FROM usuarios u WHERE u.empresa_id = e.id AND u.perfil = 'colaborador' AND u.ativo = 1) AS colaboradores,
        (SELECT COUNT(*) FROM usuarios u WHERE u.empresa_id = e.id AND u.perfil IN ('gestor','master') AND u.ativo = 1) AS gestores,
        (SELECT COUNT(*) FROM viagens v WHERE v.empresa_id = e.id AND v.status <> 'cancelada') AS viagens
      FROM empresas e ORDER BY e.nome`).all();
    return json({ empresas: r.results, planos: PLANOS });
  }
  if (method === 'POST' && path === '/empresas') {
    await contexto(request, DB, ['adm']);
    const d = await corpo(request);
    const nome = texto(d.nome);
    if (!nome) throw erro(400, 'Informe o nome da empresa.');
    const e = await DB.prepare('INSERT INTO empresas (nome, plano) VALUES (?, ?) RETURNING id').bind(nome, PLANOS[d.plano] ? d.plano : 'basico').first();
    return json({ ok: true, id: e.id });
  }
  if ((m = path.match(/^\/empresas\/(\d+)$/)) && method === 'PUT') {
    await contexto(request, DB, ['adm']);
    const d = await corpo(request);
    const nome = texto(d.nome);
    if (!nome) throw erro(400, 'Informe o nome da empresa.');
    await DB.prepare('UPDATE empresas SET nome = ?, plano = ? WHERE id = ?').bind(nome, PLANOS[d.plano] ? d.plano : 'basico', Number(m[1])).run();
    return json({ ok: true });
  }

  // ===== veículos =====
  if (method === 'GET' && path === '/veiculos') {
    const c = await contexto(request, DB);
    if (url.searchParams.get('todos') && pode(c.u, 'painel')) {
      const r = await DB.prepare(`SELECT ve.*, u.nome AS dono,
          (SELECT MAX(km_final) FROM viagens v WHERE v.veiculo_id = ve.id AND v.status <> 'cancelada' AND v.excluida = 0) AS ultimo_km,
          (SELECT COUNT(*) FROM viagens v WHERE v.veiculo_id = ve.id AND v.status <> 'cancelada' AND v.excluida = 0) AS viagens
        FROM veiculos ve JOIN usuarios u ON u.id = ve.usuario_id
        WHERE ve.empresa_id = ? ${veMaster(c.u.perfil) ? '' : `AND u.perfil <> 'master'`} ${c.u.perfil === 'adm' ? '' : 'AND ve.excluido = 0'}
        ORDER BY ve.excluido, ve.ativo DESC, ve.placa`).bind(exigirEmpresa(c)).all();
      return json({ veiculos: r.results });
    }
    if (c.u.perfil === 'adm') return json({ veiculos: [] });
    return json({ veiculos: await meusVeiculos(DB, c.u.id, true) });
  }
  if (method === 'POST' && path === '/veiculos') {
    const c = await contexto(request, DB, VIAJANTES);
    const d = await corpo(request);
    const dados = dadosVeiculo(d);
    const existe = await DB.prepare('SELECT id, excluido FROM veiculos WHERE usuario_id = ? AND placa = ?').bind(c.u.id, dados.placa).first();
    if (existe && !existe.excluido) throw erro(400, 'Você já cadastrou um veículo com essa placa.');
    if (existe) {
      await DB.prepare('UPDATE veiculos SET marca = ?, modelo = ?, ano = ?, ativo = 1, excluido = 0 WHERE id = ?').bind(dados.marca, dados.modelo, dados.ano, existe.id).run();
      return json({ ok: true });
    }
    await DB.prepare('INSERT INTO veiculos (empresa_id, usuario_id, marca, modelo, ano, placa) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(c.u.empresa_id, c.u.id, dados.marca, dados.modelo, dados.ano, dados.placa).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/veiculos\/(\d+)$/)) && method === 'PUT') {
    const c = await contexto(request, DB);
    const ve = await DB.prepare('SELECT ve.*, u.perfil AS dono_perfil FROM veiculos ve JOIN usuarios u ON u.id = ve.usuario_id WHERE ve.id = ? AND ve.excluido = 0').bind(Number(m[1])).first();
    const dono = ve && ve.usuario_id === c.u.id;
    const gestao = ve && pode(c.u, 'veiculos') && (c.u.perfil === 'adm' || ve.empresa_id === c.u.empresa_id)
      && (veMaster(c.u.perfil) || ve.dono_perfil !== 'master');
    if (!dono && !gestao) throw erro(404, 'Veículo não encontrado.');
    const d = await corpo(request);
    const dados = d.placa !== undefined ? dadosVeiculo(d) : ve;
    if (dados.placa !== ve.placa && await DB.prepare('SELECT id FROM veiculos WHERE usuario_id = ? AND placa = ? AND id <> ?').bind(ve.usuario_id, dados.placa, ve.id).first())
      throw erro(400, 'Já existe um veículo com essa placa.');
    await DB.prepare('UPDATE veiculos SET marca = ?, modelo = ?, ano = ?, placa = ?, ativo = ? WHERE id = ?')
      .bind(dados.marca, dados.modelo, dados.ano, dados.placa, d.ativo !== undefined ? (d.ativo ? 1 : 0) : ve.ativo, ve.id).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/veiculos\/(\d+)$/)) && method === 'DELETE') {
    const c = await contexto(request, DB);
    const ve = await DB.prepare('SELECT ve.*, u.perfil AS dono_perfil FROM veiculos ve JOIN usuarios u ON u.id = ve.usuario_id WHERE ve.id = ? AND ve.excluido = 0').bind(Number(m[1])).first();
    const dono = ve && ve.usuario_id === c.u.id;
    const gestao = ve && pode(c.u, 'veiculos') && (c.u.perfil === 'adm' || ve.empresa_id === c.u.empresa_id) && (veMaster(c.u.perfil) || ve.dono_perfil !== 'master');
    if (!dono && !gestao) throw erro(404, 'Veículo não encontrado.');
    const presas = await DB.prepare(`SELECT COUNT(*) AS n FROM viagens WHERE veiculo_id = ? AND excluida = 0 AND status IN ('fechada','paga')`).bind(ve.id).first();
    if (presas.n) throw erro(400, `Esse veículo tem ${presas.n} viagem(ns) em fechamento. Cancele o fechamento antes de excluir.`);
    await DB.batch([
      DB.prepare(`UPDATE viagens SET excluida = 1, excluida_por = ?, excluida_em = datetime('now') WHERE veiculo_id = ? AND excluida = 0`).bind(c.u.id, ve.id),
      DB.prepare(`UPDATE veiculos SET excluido = 1, ativo = 0 WHERE id = ?`).bind(ve.id),
    ]);
    return json({ ok: true });
  }

  if ((m = path.match(/^\/viagens\/(\d+)$/)) && method === 'DELETE') {
    const c = await contexto(request, DB);
    const v = await DB.prepare(`SELECT v.*, u.perfil AS dono_perfil FROM viagens v JOIN usuarios u ON u.id = v.usuario_id WHERE v.id = ? AND v.excluida = 0`).bind(Number(m[1])).first();
    const dono = v && v.usuario_id === c.u.id;
    const gestao = v && pode(c.u, 'cancelar_viagem') && (c.u.perfil === 'adm' || v.empresa_id === c.u.empresa_id) && (veMaster(c.u.perfil) || v.dono_perfil !== 'master');
    if (!dono && !gestao) throw erro(404, 'Viagem não encontrada.');
    if (['fechada', 'paga'].includes(v.status)) throw erro(400, 'Essa viagem está num fechamento. Cancele o fechamento antes de excluir.');
    await DB.prepare(`UPDATE viagens SET excluida = 1, excluida_por = ?, excluida_em = datetime('now') WHERE id = ?`).bind(c.u.id, v.id).run();
    return json({ ok: true });
  }

  // ===== motivos =====
  if (method === 'GET' && path === '/motivos') {
    const c = await contexto(request, DB);
    const emp = exigirEmpresa(c);
    await garantirMotivos(DB, emp);
    const todos = url.searchParams.get('todos') && pode(c.u, 'painel');
    const r = await DB.prepare(`SELECT * FROM motivos WHERE empresa_id = ? ${todos ? '' : 'AND ativo = 1'} ORDER BY ativo DESC, ordem, nome`).bind(emp).all();
    return json({ motivos: r.results });
  }
  if (method === 'POST' && path === '/motivos') {
    const c = await contexto(request, DB); exigir(c, 'motivos');
    const emp = exigirEmpresa(c);
    const d = await corpo(request);
    const nome = texto(d.nome, 60).toUpperCase();
    if (nome.length < 3) throw erro(400, 'Informe o nome do motivo.');
    if (await DB.prepare('SELECT id FROM motivos WHERE empresa_id = ? AND nome = ?').bind(emp, nome).first()) throw erro(400, 'Esse motivo já existe.');
    await DB.prepare('INSERT INTO motivos (empresa_id, nome, exige_obs, ordem) VALUES (?, ?, ?, 90)').bind(emp, nome, d.exige_obs ? 1 : 0).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/motivos\/(\d+)$/)) && method === 'PUT') {
    const c = await contexto(request, DB); exigir(c, 'motivos');
    const emp = exigirEmpresa(c);
    const mo = await DB.prepare('SELECT * FROM motivos WHERE id = ? AND empresa_id = ?').bind(Number(m[1]), emp).first();
    if (!mo) throw erro(404, 'Motivo não encontrado.');
    const d = await corpo(request);
    const nome = d.nome !== undefined ? texto(d.nome, 60).toUpperCase() : mo.nome;
    if (nome.length < 3) throw erro(400, 'Informe o nome do motivo.');
    await DB.prepare('UPDATE motivos SET nome = ?, exige_obs = ?, ativo = ? WHERE id = ?')
      .bind(nome, d.exige_obs !== undefined ? (d.exige_obs ? 1 : 0) : mo.exige_obs, d.ativo !== undefined ? (d.ativo ? 1 : 0) : mo.ativo, mo.id).run();
    return json({ ok: true });
  }

  // ===== valor do km da empresa =====
  if (method === 'GET' && path === '/config') {
    const c = await contexto(request, DB); exigir(c, 'painel');
    const e = await DB.prepare('SELECT id, nome, plano, custo_km FROM empresas WHERE id = ?').bind(exigirEmpresa(c)).first();
    return json({ empresa: e });
  }
  if (method === 'PUT' && path === '/config') {
    const c = await contexto(request, DB); exigir(c, 'valor_km');
    const d = await corpo(request);
    const valor = valorDinheiro(d.valor_km);
    if (!(valor > 0)) throw erro(400, 'Informe um valor maior que zero.');
    await DB.prepare('UPDATE empresas SET custo_km = ? WHERE id = ?').bind(valor, exigirEmpresa(c)).run();
    return json({ ok: true });
  }

  // ===== usuários =====
  if (method === 'GET' && path === '/usuarios') {
    const c = await contexto(request, DB); exigir(c, 'painel');
    const emp = exigirEmpresa(c);
    const perfis = perfisVisiveis(c.u.perfil);
    const r = await DB.prepare(`
      SELECT id, nome, login, perfil, permissoes, excluido, cargo, telefone, uf, cidade, valor_km, ativo, trocar_senha, ultimo_acesso, criado_em,
        (SELECT COUNT(*) FROM viagens v WHERE v.usuario_id = usuarios.id AND v.status = 'andamento') AS em_viagem,
        (SELECT COUNT(*) FROM viagens v WHERE v.usuario_id = usuarios.id AND v.status = 'pendente') AS pendentes
      FROM usuarios WHERE empresa_id = ? ${c.u.perfil === 'adm' ? '' : 'AND excluido = 0'} AND perfil IN (${perfis.map(() => '?').join(',')})
      ORDER BY excluido, ativo DESC, CASE perfil WHEN 'master' THEN 0 WHEN 'gestor' THEN 1 WHEN 'financeiro' THEN 2 ELSE 3 END, nome`)
      .bind(emp, ...perfis).all();
    const usuarios = r.results.map(({ permissoes, ...x }) => ({ ...x, permissoes: permissoesDe({ ...x, permissoes }), personalizado: !!(permissoes && permissoes !== '{}') }));
    return json({ usuarios, limites: await planoDaEmpresa(DB, emp), podeGerenciar: perfisGerenciaveis(c.u),
      podePermissoes: veMaster(c.u.perfil), catalogo: PERMISSOES, padroes: PADRAO });
  }

  if (method === 'POST' && path === '/usuarios') {
    const c = await contexto(request, DB);
    const emp = exigirEmpresa(c);
    const d = await corpo(request);
    const perfil = d.perfil || 'colaborador';
    if (!perfisGerenciaveis(c.u).includes(perfil)) throw erro(403, 'Você não pode cadastrar esse perfil.');
    const nome = texto(d.nome), login = texto(d.login, 40);
    if (!nome) throw erro(400, 'Informe o nome.');
    validarLogin(login); validarSenha(d.senha);
    const valorKm = valorDinheiro(d.valor_km);
    const { uf, cidade } = localDe(d);
    await verificarLimite(DB, emp, perfil);
    if (await DB.prepare('SELECT id FROM usuarios WHERE login = ?').bind(login).first()) throw erro(400, 'Esse login já está em uso. Escolha outro.');
    const { hash, salt } = await hashSenha(d.senha);
    await DB.prepare(`INSERT INTO usuarios (empresa_id, nome, login, senha_hash, senha_salt, perfil, cargo, telefone, uf, cidade, valor_km, trocar_senha)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .bind(emp, nome, login, hash, salt, perfil, texto(d.cargo) || null, texto(d.telefone, 30) || null, uf, cidade, valorKm).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/usuarios\/(\d+)$/)) && method === 'PUT') {
    const c = await contexto(request, DB);
    const emp = exigirEmpresa(c);
    const alvo = await DB.prepare('SELECT * FROM usuarios WHERE id = ? AND empresa_id = ?').bind(Number(m[1]), emp).first();
    if (!alvo || !perfisGerenciaveis(c.u).includes(alvo.perfil)) throw erro(404, 'Usuário não encontrado.');
    const d = await corpo(request);
    const nome = d.nome !== undefined ? texto(d.nome) : alvo.nome;
    if (!nome) throw erro(400, 'Informe o nome.');
    const cargo = d.cargo !== undefined ? (texto(d.cargo) || null) : alvo.cargo;
    const telefone = d.telefone !== undefined ? (texto(d.telefone, 30) || null) : alvo.telefone;
    const { uf, cidade } = d.uf !== undefined || d.cidade !== undefined ? localDe(d) : alvo;
    const valorKm = d.valor_km !== undefined ? valorDinheiro(d.valor_km) : alvo.valor_km;
    let perfilNovo = alvo.perfil;
    if (d.perfil !== undefined && d.perfil !== alvo.perfil) {
      if (!['master', 'adm'].includes(c.u.perfil)) throw erro(403, 'Só o usuário master pode mudar o perfil.');
      if (!perfisGerenciaveis(c.u).includes(d.perfil)) throw erro(400, 'Perfil inválido.');
      if (alvo.id === c.u.id) throw erro(400, 'Você não pode mudar o seu próprio perfil.');
      if (alvo.ativo) await verificarLimite(DB, emp, d.perfil);
      perfilNovo = d.perfil;
    }
    let ativo = alvo.ativo;
    if (d.ativo !== undefined) {
      ativo = d.ativo ? 1 : 0;
      if (ativo && !alvo.ativo) await verificarLimite(DB, emp, perfilNovo);
      if (!ativo && alvo.id === c.u.id) throw erro(400, 'Você não pode desativar a si mesmo.');
    }
    const ops = [DB.prepare(`UPDATE usuarios SET nome = ?, cargo = ?, telefone = ?, uf = ?, cidade = ?, valor_km = ?, ativo = ?, perfil = ?,
        permissoes = CASE WHEN perfil = ? THEN permissoes ELSE NULL END WHERE id = ?`)
      .bind(nome, cargo, telefone, uf, cidade, valorKm, ativo, perfilNovo, perfilNovo, alvo.id)];
    if (!ativo) ops.push(DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(alvo.id));
    await DB.batch(ops);
    return json({ ok: true });
  }

  if ((m = path.match(/^\/usuarios\/(\d+)$/)) && method === 'DELETE') {
    const c = await contexto(request, DB);
    const emp = exigirEmpresa(c);
    const alvo = await DB.prepare('SELECT * FROM usuarios WHERE id = ? AND empresa_id = ? AND excluido = 0').bind(Number(m[1]), emp).first();
    if (!alvo || !perfisGerenciaveis(c.u).includes(alvo.perfil)) throw erro(404, 'Usuário não encontrado.');
    if (alvo.id === c.u.id) throw erro(400, 'Você não pode excluir a si mesmo.');
    // nada é apagado de verdade: some para todos, mas o ADM continua vendo
    await DB.batch([
      DB.prepare('UPDATE usuarios SET excluido = 1, ativo = 0 WHERE id = ?').bind(alvo.id),
      DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(alvo.id),
    ]);
    return json({ ok: true });
  }

  if ((m = path.match(/^\/usuarios\/(\d+)\/permissoes$/)) && method === 'PUT') {
    const c = await contexto(request, DB, ['master', 'adm']);
    const emp = exigirEmpresa(c);
    const alvo = await DB.prepare(`SELECT * FROM usuarios WHERE id = ? AND empresa_id = ? AND excluido = 0 AND perfil IN ('gestor','financeiro','colaborador')`).bind(Number(m[1]), emp).first();
    if (!alvo) throw erro(404, 'Usuário não encontrado.');
    const d = await corpo(request);
    let valor = null;
    if (!d.padrao) {
      const padrao = PADRAO[alvo.perfil];
      const dif = {};
      for (const k of Object.keys(PERMISSOES)) {
        if (typeof d.permissoes?.[k] === 'boolean' && d.permissoes[k] !== padrao[k]) dif[k] = d.permissoes[k];
      }
      valor = Object.keys(dif).length ? JSON.stringify(dif) : null;
    }
    await DB.prepare('UPDATE usuarios SET permissoes = ? WHERE id = ?').bind(valor, alvo.id).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/usuarios\/(\d+)\/senha$/)) && method === 'POST') {
    const c = await contexto(request, DB);
    const emp = exigirEmpresa(c);
    const alvo = await DB.prepare('SELECT * FROM usuarios WHERE id = ? AND empresa_id = ?').bind(Number(m[1]), emp).first();
    if (!alvo || !perfisGerenciaveis(c.u).includes(alvo.perfil)) throw erro(404, 'Usuário não encontrado.');
    const d = await corpo(request);
    validarSenha(d.senha);
    const { hash, salt } = await hashSenha(d.senha);
    await DB.batch([
      DB.prepare('UPDATE usuarios SET senha_hash = ?, senha_salt = ?, trocar_senha = 1 WHERE id = ?').bind(hash, salt, alvo.id),
      DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(alvo.id),
    ]);
    return json({ ok: true });
  }

  // ===== viagens =====
  if (method === 'GET' && path === '/viagens') {
    const c = await contexto(request, DB);
    const filtros = [], args = [];
    if (!pode(c.u, 'painel') || (url.searchParams.get('minhas') && c.u.perfil !== 'adm')) { filtros.push('v.usuario_id = ?'); args.push(c.u.id); }
    else {
      filtros.push('v.empresa_id = ?'); args.push(exigirEmpresa(c));
      if (!veMaster(c.u.perfil)) filtros.push(`u.perfil <> 'master'`);
      const usuario = Number(url.searchParams.get('usuario'));
      if (usuario) { filtros.push('v.usuario_id = ?'); args.push(usuario); }
    }
    if (c.u.perfil !== 'adm') filtros.push('v.excluida = 0');
    filtrosViagem(url, filtros, args);
    const r = await DB.prepare(`${SQL_VIAGEM} WHERE ${filtros.join(' AND ')} ORDER BY v.inicio DESC LIMIT 1000`).bind(...args).all();
    return json({ viagens: r.results });
  }

  if (method === 'GET' && path === '/viagens/andamento') {
    const c = await contexto(request, DB, VIAJANTES);
    const v = await DB.prepare(`${SQL_VIAGEM} WHERE v.usuario_id = ? AND v.status = 'andamento' AND v.excluida = 0 ORDER BY v.id DESC LIMIT 1`).bind(c.u.id).first();
    const ult = await DB.prepare(`SELECT km_final FROM viagens WHERE usuario_id = ? AND km_final IS NOT NULL AND status <> 'cancelada' AND excluida = 0 ORDER BY fim DESC LIMIT 1`).bind(c.u.id).first();
    const veiculos = await meusVeiculos(DB, c.u.id);
    return json({ viagem: v || null, ultimo_km: ult ? ult.km_final : null, veiculos });
  }

  if (method === 'POST' && path === '/viagens') {
    const c = await contexto(request, DB, VIAJANTES);
    if (await DB.prepare(`SELECT id FROM viagens WHERE usuario_id = ? AND status = 'andamento' AND excluida = 0`).bind(c.u.id).first())
      throw erro(400, 'Você já tem uma viagem em andamento. Finalize ela primeiro.');
    const d = await corpo(request);
    const km = numero(d.km_inicial);
    if (km === null || Number.isNaN(km) || km < 0) throw erro(400, 'Informe o km inicial do hodômetro.');
    const destino = texto(d.destino, 120);
    if (!destino) throw erro(400, 'Informe o local / destino da viagem.');
    const inicio = dataHoraUTC(d.inicio, 'início');
    const vei = await DB.prepare('SELECT * FROM veiculos WHERE id = ? AND usuario_id = ? AND ativo = 1 AND excluido = 0').bind(Number(d.veiculo_id), c.u.id).first();
    if (!vei) throw erro(400, 'Selecione o veículo da viagem (cadastre em "Meus veículos").');
    await garantirMotivos(DB, c.u.empresa_id);
    const mot = await DB.prepare('SELECT * FROM motivos WHERE id = ? AND empresa_id = ? AND ativo = 1').bind(Number(d.motivo_id), c.u.empresa_id).first();
    if (!mot) throw erro(400, 'Selecione o motivo da viagem.');
    const observacao = texto(d.observacao, 1000);
    validarObs(observacao, mot.exige_obs);
    const foto = await salvarFoto(env, d.foto, c.u, 'inicial');
    await DB.prepare(`INSERT INTO viagens (empresa_id, usuario_id, status, sistema, destino, motivo_id, motivo, finalidade, observacao, km_inicial, inicio, foto_ini, veiculo_id, veiculo, placa)
      VALUES (?, ?, 'andamento', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(c.u.empresa_id, c.u.id, SISTEMAS.includes(d.sistema) ? d.sistema : 'proprio', destino, mot.id, mot.nome, texto(d.finalidade, 300) || null,
        observacao || null, km, inicio, foto, vei.id, nomeVeiculo(vei), vei.placa).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/viagens\/(\d+)\/finalizar$/)) && method === 'POST') {
    const c = await contexto(request, DB, VIAJANTES);
    const v = await DB.prepare(`SELECT * FROM viagens WHERE id = ? AND usuario_id = ? AND status = 'andamento' AND excluida = 0`).bind(Number(m[1]), c.u.id).first();
    if (!v) throw erro(404, 'Viagem em andamento não encontrada.');
    const d = await corpo(request);
    const km = numero(d.km_final);
    if (km === null || Number.isNaN(km)) throw erro(400, 'Informe o km final do hodômetro.');
    if (km < v.km_inicial) throw erro(400, `O km final não pode ser menor que o inicial (${v.km_inicial}).`);
    const fim = dataHoraUTC(d.fim, 'chegada');
    if (fim < v.inicio) throw erro(400, 'A chegada não pode ser antes da saída.');
    const foto = await salvarFoto(env, d.foto, c.u, 'final');
    const obs = d.observacao !== undefined ? (texto(d.observacao, 1000) || null) : v.observacao;
    const mot = v.motivo_id ? await DB.prepare('SELECT exige_obs FROM motivos WHERE id = ?').bind(v.motivo_id).first() : null;
    validarObs(obs, mot && mot.exige_obs);
    await DB.prepare(`UPDATE viagens SET status = 'pendente', km_final = ?, fim = ?, foto_fim = ?, observacao = ? WHERE id = ?`).bind(km, fim, foto, obs, v.id).run();
    return json({ ok: true, km_rodado: arred(km - v.km_inicial) });
  }

  if ((m = path.match(/^\/viagens\/(\d+)\/cancelar$/)) && method === 'POST') {
    const c = await contexto(request, DB, [...VIAJANTES, 'adm']);
    const id = Number(m[1]);
    let v = await DB.prepare(`SELECT * FROM viagens WHERE id = ? AND usuario_id = ? AND status = 'andamento'`).bind(id, c.u.id).first();
    if (!v && !pode(c.u, 'cancelar_viagem')) throw erro(400, 'Só dá para cancelar uma viagem sua em andamento.');
    if (!v) {
      v = await DB.prepare(`SELECT * FROM viagens WHERE id = ? AND empresa_id = ? AND status IN ('andamento','pendente')`).bind(id, exigirEmpresa(c)).first();
      if (!v) throw erro(400, 'Só dá para cancelar viagens em andamento ou com pagamento pendente (sem fechamento).');
    }
    await DB.prepare(`UPDATE viagens SET status = 'cancelada', cancelada_em = datetime('now') WHERE id = ?`).bind(v.id).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/viagens\/(\d+)\/foto\/(ini|fim)$/)) && method === 'GET') {
    const u = await usuarioLogado(request, DB);
    if (!u) throw erro(401, 'Faça login novamente.');
    const v = await DB.prepare('SELECT empresa_id, usuario_id, foto_ini, foto_fim FROM viagens WHERE id = ?').bind(Number(m[1])).first();
    const permitido = v && (u.perfil === 'adm' || (u.perfil === 'colaborador' ? v.usuario_id === u.id : v.empresa_id === u.empresa_id));
    const chave = v && (m[2] === 'ini' ? v.foto_ini : v.foto_fim);
    if (!permitido || !chave) throw erro(404, 'Foto não encontrada.');
    if (!env.FOTOS) throw erro(500, 'Armazenamento de fotos (R2) não configurado.');
    const obj = await env.FOTOS.get(chave);
    if (!obj) throw erro(404, 'Foto não encontrada.');
    return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
  }

  // ===== fechamentos =====
  if (method === 'POST' && path === '/fechamentos') {
    const c = await contexto(request, DB); exigir(c, 'fechamento');
    const emp = exigirEmpresa(c);
    const d = await corpo(request);
    const ids = [...new Set((d.viagens || []).map(Number).filter(Boolean))];
    if (!ids.length) throw erro(400, 'Selecione pelo menos uma viagem.');
    if (ids.length > 500) throw erro(400, 'Selecione no máximo 500 viagens por vez.');
    const r = await DB.prepare(`SELECT v.*, u.nome AS colaborador FROM viagens v JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.empresa_id = ? AND v.id IN (${ids.map(() => '?').join(',')})`).bind(emp, ...ids).all();
    const viagens = r.results;
    if (viagens.length !== ids.length) throw erro(400, 'Alguma viagem selecionada não foi encontrada.');
    const naoPendentes = viagens.filter(v => v.status !== 'pendente' || v.excluida);
    if (naoPendentes.length) throw erro(400, 'Só viagens com "pagamento pendente" podem entrar num fechamento.');
    // um fechamento por motorista
    const porMotorista = new Map();
    for (const v of viagens) {
      if (!porMotorista.has(v.usuario_id)) porMotorista.set(v.usuario_id, []);
      porMotorista.get(v.usuario_id).push(v);
    }
    const empresa = await DB.prepare('SELECT custo_km FROM empresas WHERE id = ?').bind(emp).first();
    const valorInformado = d.valor_km !== undefined && d.valor_km !== '' ? valorDinheiro(d.valor_km) : empresa.custo_km;
    if (!(valorInformado > 0)) throw erro(400, 'Informe o valor do km rodado para o fechamento.');
    const ult = await DB.prepare('SELECT COALESCE(MAX(numero), 999) AS n FROM fechamentos WHERE empresa_id = ?').bind(emp).first();
    let numeroF = ult.n;
    const ops = [], criados = [];
    for (const [usuarioId, lista] of porMotorista) {
      numeroF++;
      const valorKm = valorInformado;
      let totalKm = 0, totalValor = 0;
      for (const v of lista) {
        const kmV = arred(v.km_final - v.km_inicial);
        totalKm += kmV; totalValor += arred(kmV * valorKm);
      }
      const inicios = lista.map(v => v.inicio).sort();
      ops.push(DB.prepare(`INSERT INTO fechamentos (empresa_id, numero, usuario_id, status, qtd_viagens, total_km, total_valor, periodo_ini, periodo_fim, criado_por)
        VALUES (?, ?, ?, 'fechado', ?, ?, ?, ?, ?, ?)`)
        .bind(emp, numeroF, usuarioId, lista.length, arred(totalKm), arred(totalValor), inicios[0], inicios[inicios.length - 1], c.u.id));
      for (const v of lista) {
        ops.push(DB.prepare(`UPDATE viagens SET status = 'fechada', valor_km = ?, valor = ROUND((km_final - km_inicial) * ?, 2),
          fechamento_id = (SELECT id FROM fechamentos WHERE empresa_id = ? AND numero = ?) WHERE id = ? AND status = 'pendente' AND excluida = 0`)
          .bind(valorKm, valorKm, emp, numeroF, v.id));
      }
      criados.push({ numero: numeroF, colaborador: lista[0].colaborador, viagens: lista.length, km: arred(totalKm), valor: arred(totalValor) });
    }
    await DB.batch(ops);
    return json({ ok: true, fechamentos: criados });
  }

  if (method === 'GET' && path === '/fechamentos') {
    const c = await contexto(request, DB); exigir(c, 'painel');
    const emp = exigirEmpresa(c);
    const filtros = ['f.empresa_id = ?'], args = [emp];
    if (!veMaster(c.u.perfil)) filtros.push(`u.perfil <> 'master'`);
    const status = url.searchParams.get('status');
    if (['fechado', 'pago', 'cancelado'].includes(status)) { filtros.push('f.status = ?'); args.push(status); }
    else filtros.push(`f.status <> 'cancelado'`);
    const usuario = Number(url.searchParams.get('usuario'));
    if (usuario) { filtros.push('f.usuario_id = ?'); args.push(usuario); }
    const r = await DB.prepare(`
      SELECT f.*, u.nome AS colaborador, cp.nome AS criado_por_nome, cp.perfil AS criado_por_perfil, pp.nome AS pago_por_nome, pp.perfil AS pago_por_perfil
        FROM fechamentos f
        JOIN usuarios u ON u.id = f.usuario_id
        LEFT JOIN usuarios cp ON cp.id = f.criado_por
        LEFT JOIN usuarios pp ON pp.id = f.pago_por
       WHERE ${filtros.join(' AND ')} ORDER BY f.numero DESC LIMIT 500`).bind(...args).all();
    return json({ fechamentos: r.results.map(f => esconderAdm(f, c.u.perfil)) });
  }

  if ((m = path.match(/^\/fechamentos\/(\d+)$/)) && method === 'GET') {
    const c = await contexto(request, DB); exigir(c, 'painel');
    const emp = exigirEmpresa(c);
    const f = await DB.prepare(`
      SELECT f.*, u.nome AS colaborador, u.perfil AS colaborador_perfil, u.cargo, e.nome AS empresa, cp.nome AS criado_por_nome, cp.perfil AS criado_por_perfil,
             pp.nome AS pago_por_nome, pp.perfil AS pago_por_perfil
        FROM fechamentos f JOIN usuarios u ON u.id = f.usuario_id JOIN empresas e ON e.id = f.empresa_id
        LEFT JOIN usuarios cp ON cp.id = f.criado_por LEFT JOIN usuarios pp ON pp.id = f.pago_por
       WHERE f.id = ? AND f.empresa_id = ?`).bind(Number(m[1]), emp).first();
    if (!f || (!veMaster(c.u.perfil) && f.colaborador_perfil === 'master')) throw erro(404, 'Fechamento não encontrado.');
    const v = await DB.prepare(`${SQL_VIAGEM} WHERE v.fechamento_id = ? ORDER BY v.inicio`).bind(f.id).all();
    return json({ fechamento: esconderAdm(f, c.u.perfil), viagens: v.results });
  }

  if ((m = path.match(/^\/fechamentos\/(\d+)\/(pagar|desfazer-pagamento|cancelar)$/)) && method === 'POST') {
    const acao = m[2];
    const c = await contexto(request, DB);
    exigir(c, acao === 'cancelar' ? 'fechamento' : 'pagamento');
    const emp = exigirEmpresa(c);
    const f = await DB.prepare('SELECT * FROM fechamentos WHERE id = ? AND empresa_id = ?').bind(Number(m[1]), emp).first();
    if (!f) throw erro(404, 'Fechamento não encontrado.');
    if (acao === 'pagar') {
      if (f.status !== 'fechado') throw erro(400, 'Esse fechamento não está aguardando pagamento.');
      const d = await corpo(request);
      const pagoEm = d.pago_em && /^\d{4}-\d{2}-\d{2}$/.test(d.pago_em) ? `${d.pago_em} 15:00:00` : null;
      await DB.batch([
        DB.prepare(`UPDATE fechamentos SET status = 'pago', pago_por = ?, pago_em = COALESCE(?, datetime('now')) WHERE id = ?`).bind(c.u.id, pagoEm, f.id),
        DB.prepare(`UPDATE viagens SET status = 'paga' WHERE fechamento_id = ?`).bind(f.id),
      ]);
    } else if (acao === 'desfazer-pagamento') {
      if (f.status !== 'pago') throw erro(400, 'Esse fechamento não está pago.');
      await DB.batch([
        DB.prepare(`UPDATE fechamentos SET status = 'fechado', pago_por = NULL, pago_em = NULL WHERE id = ?`).bind(f.id),
        DB.prepare(`UPDATE viagens SET status = 'fechada' WHERE fechamento_id = ?`).bind(f.id),
      ]);
    } else {
      if (f.status !== 'fechado') throw erro(400, f.status === 'pago' ? 'Fechamento já pago: desfaça o pagamento antes de cancelar.' : 'Fechamento já cancelado.');
      await DB.batch([
        DB.prepare(`UPDATE fechamentos SET status = 'cancelado', cancelado_por = ?, cancelado_em = datetime('now') WHERE id = ?`).bind(c.u.id, f.id),
        DB.prepare(`UPDATE viagens SET status = 'pendente', fechamento_id = NULL, valor_km = NULL, valor = NULL WHERE fechamento_id = ?`).bind(f.id),
      ]);
    }
    return json({ ok: true });
  }

  throw erro(404, 'Rota não encontrada.');
}

// foto do hodômetro: chega do navegador já reduzida (JPEG, até 250 KB)
const MAX_FOTO = 250 * 1024;
async function salvarFoto(env, dataUrl, u, qual) {
  if (!dataUrl) throw erro(400, `Tire a foto do hodômetro (km ${qual}).`);
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw erro(400, 'Foto inválida. Tente tirar de novo.');
  const bin = atob(m[1]);
  if (bin.length > MAX_FOTO + 1024) throw erro(400, 'Foto muito grande (máximo 250 KB).');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) throw erro(400, 'Foto inválida. Tente tirar de novo.');
  if (!env.FOTOS) throw erro(500, 'Armazenamento de fotos (R2) não configurado.');
  const chave = `e${u.empresa_id}/u${u.id}/${new Date().toISOString().slice(0, 10)}-${qual}-${crypto.randomUUID()}.jpg`;
  await env.FOTOS.put(chave, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  return chave;
}

// ---------- veículos ----------
function nomeVeiculo(v) { return `${v.marca} ${v.modelo}${v.ano ? ' ' + v.ano : ''}`; }
function dadosVeiculo(d) {
  const marca = texto(d.marca, 40).toUpperCase(), modelo = texto(d.modelo, 60).toUpperCase();
  const placa = texto(d.placa, 10).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ano = d.ano ? Number(d.ano) : null;
  if (!marca || !modelo) throw erro(400, 'Informe a marca e o modelo do veículo.');
  if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa)) throw erro(400, 'Placa inválida. Use o formato ABC1234 ou ABC1D23.');
  const anoAtual = new Date().getFullYear();
  if (ano !== null && (!Number.isInteger(ano) || ano < 1950 || ano > anoAtual + 1)) throw erro(400, 'Ano do veículo inválido.');
  return { marca, modelo, ano, placa };
}
async function meusVeiculos(DB, usuarioId, incluirInativos = false) {
  const r = await DB.prepare(`SELECT ve.*,
      (SELECT km_final FROM viagens v WHERE v.veiculo_id = ve.id AND v.km_final IS NOT NULL AND v.status <> 'cancelada' AND v.excluida = 0 ORDER BY v.fim DESC LIMIT 1) AS ultimo_km
    FROM veiculos ve WHERE ve.usuario_id = ? AND ve.excluido = 0 ${incluirInativos ? '' : 'AND ve.ativo = 1'} ORDER BY ve.ativo DESC, ve.id`).bind(usuarioId).all();
  return r.results;
}

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
function localDe(d) {
  const uf = texto(d.uf, 2).toUpperCase();
  const cidade = texto(d.cidade, 80);
  if (!UFS.includes(uf)) throw erro(400, 'Selecione a UF.');
  if (!cidade) throw erro(400, 'Informe a cidade.');
  return { uf, cidade };
}

// o ADM fica invisível para os outros perfis
function esconderAdm(f, perfil) {
  if (perfil === 'adm') return f;
  const r = { ...f };
  if (r.criado_por_perfil === 'adm') r.criado_por_nome = 'Sistema';
  if (r.pago_por_perfil === 'adm') r.pago_por_nome = 'Sistema';
  if (perfil !== 'master') {
    if (r.criado_por_perfil === 'master') r.criado_por_nome = 'Gestão';
    if (r.pago_por_perfil === 'master') r.pago_por_nome = 'Gestão';
  }
  delete r.criado_por_perfil; delete r.pago_por_perfil; delete r.colaborador_perfil;
  return r;
}

async function verificarLimite(DB, emp, perfil) {
  const limites = await planoDaEmpresa(DB, emp);
  if (perfil === 'colaborador' || perfil === 'gestor') {
    const r = await DB.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE empresa_id = ? AND perfil = ? AND ativo = 1 AND excluido = 0`).bind(emp, perfil).first();
    const lim = perfil === 'colaborador' ? limites.colaboradores : limites.gestores;
    if (r.n >= lim) throw erro(400, `O plano permite ${lim} ${perfil === 'colaborador' ? 'prestadores' : 'gestores'} ativos. Desative alguém ou mude de plano.`);
  }
}

export async function onRequest({ request, env, params }) {
  const path = '/' + [].concat(params.path || []).join('/');
  try {
    return await rotear(request.method, path, request, env);
  } catch (e) {
    if (e instanceof HttpErro) return json({ erro: e.message }, e.status);
    return json({ erro: 'Erro interno: ' + e.message }, 500);
  }
}
