// StratKm - API (Cloudflare Pages Functions + D1)
// Binding obrigatório no Pages: D1 com o nome "DB"

const LIMITE_COLABORADORES = { basico: 5, pro: 15, ultimate: 100 };
const DIAS_SESSAO = 30;
const COOKIE = 'sk_sessao';

class HttpErro extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function json(dados, status = 200, headers = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

async function corpo(request) {
  try { return await request.json(); } catch { throw new HttpErro(400, 'Dados inválidos.'); }
}

function texto(v, max = 120) {
  return (v ?? '').toString().trim().slice(0, max);
}

function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

// ---------- senha (PBKDF2) ----------
const ITERACOES = 100000;

function paraHex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function deHex(hex) {
  return new Uint8Array(hex.match(/.{2}/g).map(h => parseInt(h, 16)));
}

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

function validarSenha(senha) {
  if (!senha || senha.length < 6) throw new HttpErro(400, 'A senha precisa ter pelo menos 6 caracteres.');
}

function validarLogin(login) {
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(login))
    throw new HttpErro(400, 'Login inválido: use de 3 a 40 letras, números, ponto, traço ou sublinhado (sem espaço).');
}

// ---------- sessão ----------
function lerCookie(request, nome) {
  const c = request.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|; )' + nome + '=([^;]+)'));
  return m ? m[1] : null;
}

async function criarSessao(env, usuarioId) {
  const token = paraHex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare(`INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, datetime('now', ?))`)
    .bind(token, usuarioId, `+${DIAS_SESSAO} days`).run();
  await env.DB.prepare(`UPDATE usuarios SET ultimo_acesso = datetime('now') WHERE id = ?`).bind(usuarioId).run();
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${DIAS_SESSAO * 86400}`;
}

async function usuarioLogado(request, env) {
  const token = lerCookie(request, COOKIE);
  if (!token) return null;
  return await env.DB.prepare(`
    SELECT u.id, u.empresa_id, u.nome, u.login, u.perfil, u.cargo, u.trocar_senha,
           e.nome AS empresa, e.plano
      FROM sessoes s
      JOIN usuarios u ON u.id = s.usuario_id
      JOIN empresas e ON e.id = u.empresa_id
     WHERE s.token = ? AND s.expira_em > datetime('now') AND u.ativo = 1`).bind(token).first();
}

async function exigirLogin(request, env, perfil) {
  const u = await usuarioLogado(request, env);
  if (!u) throw new HttpErro(401, 'Faça login novamente.');
  if (perfil && u.perfil !== perfil) throw new HttpErro(403, 'Sem permissão para isso.');
  return u;
}

// ---------- rotas ----------
async function rotear(method, path, request, env) {
  const DB = env.DB;
  if (!DB) throw new HttpErro(500, 'Banco D1 não ligado: crie o binding "DB" no Cloudflare Pages.');
  let m;

  // situação do sistema (se já tem gestor cadastrado)
  if (method === 'GET' && path === '/status') {
    const r = await DB.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
    return json({ configurado: r.n > 0 });
  }

  // primeiro acesso: cria a empresa e o gestor
  if (method === 'POST' && path === '/setup') {
    const r = await DB.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
    if (r.n > 0) throw new HttpErro(403, 'O sistema já foi configurado.');
    const d = await corpo(request);
    const empresa = texto(d.empresa), nome = texto(d.nome), login = texto(d.login, 40);
    const plano = LIMITE_COLABORADORES[d.plano] ? d.plano : 'basico';
    if (!empresa || !nome) throw new HttpErro(400, 'Preencha o nome da empresa e o seu nome.');
    validarLogin(login); validarSenha(d.senha);
    const e = await DB.prepare('INSERT INTO empresas (nome, plano) VALUES (?, ?) RETURNING id').bind(empresa, plano).first();
    const { hash, salt } = await hashSenha(d.senha);
    const u = await DB.prepare(`INSERT INTO usuarios (empresa_id, nome, login, senha_hash, senha_salt, perfil)
      VALUES (?, ?, ?, ?, ?, 'gestor') RETURNING id`).bind(e.id, nome, login, hash, salt).first();
    const cookie = await criarSessao(env, u.id);
    return json({ ok: true }, 200, { 'set-cookie': cookie });
  }

  if (method === 'POST' && path === '/login') {
    const d = await corpo(request);
    const login = texto(d.login, 40);
    const u = await DB.prepare('SELECT id, senha_hash, senha_salt, ativo FROM usuarios WHERE login = ?').bind(login).first();
    const erro = new HttpErro(401, 'Login ou senha incorretos.');
    if (!u) { await hashSenha(d.senha || 'x'); throw erro; } // mesmo tempo de resposta
    const { hash } = await hashSenha(String(d.senha || ''), u.senha_salt);
    if (!iguais(hash, u.senha_hash)) throw erro;
    if (!u.ativo) throw new HttpErro(403, 'Usuário desativado. Fale com o seu gestor.');
    const cookie = await criarSessao(env, u.id);
    return json({ ok: true }, 200, { 'set-cookie': cookie });
  }

  if (method === 'POST' && path === '/logout') {
    const token = lerCookie(request, COOKIE);
    if (token) await DB.prepare('DELETE FROM sessoes WHERE token = ?').bind(token).run();
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0` });
  }

  if (method === 'GET' && path === '/me') {
    const u = await usuarioLogado(request, env);
    if (!u) return json({ usuario: null });
    return json({ usuario: { ...u, limite: LIMITE_COLABORADORES[u.plano] } });
  }

  // trocar a própria senha
  if (method === 'POST' && path === '/senha') {
    const u = await exigirLogin(request, env);
    const d = await corpo(request);
    const atual = await DB.prepare('SELECT senha_hash, senha_salt FROM usuarios WHERE id = ?').bind(u.id).first();
    const { hash: hAtual } = await hashSenha(String(d.atual || ''), atual.senha_salt);
    if (!iguais(hAtual, atual.senha_hash)) throw new HttpErro(400, 'A senha atual está errada.');
    validarSenha(d.nova);
    if (d.nova === d.atual) throw new HttpErro(400, 'A nova senha precisa ser diferente da atual.');
    const { hash, salt } = await hashSenha(d.nova);
    await DB.prepare('UPDATE usuarios SET senha_hash = ?, senha_salt = ?, trocar_senha = 0 WHERE id = ?').bind(hash, salt, u.id).run();
    return json({ ok: true });
  }

  // ===== GESTOR: colaboradores =====
  if (method === 'GET' && path === '/colaboradores') {
    const u = await exigirLogin(request, env, 'gestor');
    const r = await DB.prepare(`
      SELECT id, nome, login, cargo, telefone, ativo, trocar_senha, ultimo_acesso, criado_em,
             (SELECT COUNT(*) FROM viagens v WHERE v.usuario_id = usuarios.id AND v.status = 'aberta') AS viagem_aberta
        FROM usuarios WHERE empresa_id = ? AND perfil = 'colaborador' ORDER BY ativo DESC, nome`).bind(u.empresa_id).all();
    return json({ colaboradores: r.results, limite: LIMITE_COLABORADORES[u.plano] });
  }

  if (method === 'POST' && path === '/colaboradores') {
    const u = await exigirLogin(request, env, 'gestor');
    const d = await corpo(request);
    const nome = texto(d.nome), login = texto(d.login, 40);
    if (!nome) throw new HttpErro(400, 'Informe o nome do colaborador.');
    validarLogin(login); validarSenha(d.senha);
    const ativos = await DB.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE empresa_id = ? AND perfil = 'colaborador' AND ativo = 1`).bind(u.empresa_id).first();
    const limite = LIMITE_COLABORADORES[u.plano];
    if (ativos.n >= limite) throw new HttpErro(400, `Seu plano permite ${limite} colaboradores ativos. Desative alguém ou mude de plano.`);
    const existe = await DB.prepare('SELECT id FROM usuarios WHERE login = ?').bind(login).first();
    if (existe) throw new HttpErro(400, 'Esse login já está em uso. Escolha outro.');
    const { hash, salt } = await hashSenha(d.senha);
    await DB.prepare(`INSERT INTO usuarios (empresa_id, nome, login, senha_hash, senha_salt, perfil, cargo, telefone, trocar_senha)
      VALUES (?, ?, ?, ?, ?, 'colaborador', ?, ?, 1)`)
      .bind(u.empresa_id, nome, login, hash, salt, texto(d.cargo) || null, texto(d.telefone, 30) || null).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/colaboradores\/(\d+)$/)) && method === 'PUT') {
    const u = await exigirLogin(request, env, 'gestor');
    const id = Number(m[1]);
    const c = await DB.prepare(`SELECT * FROM usuarios WHERE id = ? AND empresa_id = ? AND perfil = 'colaborador'`).bind(id, u.empresa_id).first();
    if (!c) throw new HttpErro(404, 'Colaborador não encontrado.');
    const d = await corpo(request);
    const nome = d.nome !== undefined ? texto(d.nome) : c.nome;
    if (!nome) throw new HttpErro(400, 'Informe o nome do colaborador.');
    const cargo = d.cargo !== undefined ? (texto(d.cargo) || null) : c.cargo;
    const telefone = d.telefone !== undefined ? (texto(d.telefone, 30) || null) : c.telefone;
    let ativo = c.ativo;
    if (d.ativo !== undefined) {
      ativo = d.ativo ? 1 : 0;
      if (ativo && !c.ativo) {
        const ativos = await DB.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE empresa_id = ? AND perfil = 'colaborador' AND ativo = 1`).bind(u.empresa_id).first();
        if (ativos.n >= LIMITE_COLABORADORES[u.plano]) throw new HttpErro(400, 'Limite de colaboradores ativos do plano atingido.');
      }
    }
    await DB.prepare('UPDATE usuarios SET nome = ?, cargo = ?, telefone = ?, ativo = ? WHERE id = ?').bind(nome, cargo, telefone, ativo, id).run();
    if (!ativo) await DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(id).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/colaboradores\/(\d+)\/senha$/)) && method === 'POST') {
    const u = await exigirLogin(request, env, 'gestor');
    const id = Number(m[1]);
    const c = await DB.prepare(`SELECT id FROM usuarios WHERE id = ? AND empresa_id = ? AND perfil = 'colaborador'`).bind(id, u.empresa_id).first();
    if (!c) throw new HttpErro(404, 'Colaborador não encontrado.');
    const d = await corpo(request);
    validarSenha(d.senha);
    const { hash, salt } = await hashSenha(d.senha);
    await DB.prepare('UPDATE usuarios SET senha_hash = ?, senha_salt = ?, trocar_senha = 1 WHERE id = ?').bind(hash, salt, id).run();
    await DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(id).run();
    return json({ ok: true });
  }

  // ===== VIAGENS =====
  if (method === 'GET' && path === '/viagens') {
    const u = await exigirLogin(request, env);
    const url = new URL(request.url);
    const mes = url.searchParams.get('mes'); // AAAA-MM
    const filtros = ['v.empresa_id = ?'];
    const args = [u.empresa_id];
    if (u.perfil === 'colaborador') { filtros.push('v.usuario_id = ?'); args.push(u.id); }
    else if (url.searchParams.get('usuario')) { filtros.push('v.usuario_id = ?'); args.push(Number(url.searchParams.get('usuario'))); }
    if (mes && /^\d{4}-\d{2}$/.test(mes)) { filtros.push(`strftime('%Y-%m', v.aberta_em, '-3 hours') = ?`); args.push(mes); }
    const limite = u.perfil === 'colaborador' && !mes ? 'LIMIT 30' : 'LIMIT 2000';
    const r = await DB.prepare(`
      SELECT v.*, u.nome AS colaborador,
             CASE WHEN v.km_final IS NOT NULL THEN v.km_final - v.km_inicial END AS km_rodado
        FROM viagens v JOIN usuarios u ON u.id = v.usuario_id
       WHERE ${filtros.join(' AND ')}
       ORDER BY v.aberta_em DESC ${limite}`).bind(...args).all();
    return json({ viagens: r.results });
  }

  if (method === 'GET' && path === '/viagens/aberta') {
    const u = await exigirLogin(request, env, 'colaborador');
    const v = await DB.prepare(`SELECT * FROM viagens WHERE usuario_id = ? AND status = 'aberta' ORDER BY id DESC LIMIT 1`).bind(u.id).first();
    return json({ viagem: v || null });
  }

  if (method === 'POST' && path === '/viagens/abrir') {
    const u = await exigirLogin(request, env, 'colaborador');
    if (u.trocar_senha) throw new HttpErro(403, 'Troque sua senha antes de continuar.');
    const aberta = await DB.prepare(`SELECT id FROM viagens WHERE usuario_id = ? AND status = 'aberta'`).bind(u.id).first();
    if (aberta) throw new HttpErro(400, 'Você já tem uma viagem aberta. Feche ela primeiro.');
    const d = await corpo(request);
    const km = numero(d.km_inicial);
    if (km === null || Number.isNaN(km) || km < 0) throw new HttpErro(400, 'Informe o km inicial do painel.');
    const destino = ['proprio', 'agrovelix', 'logbio'].includes(d.destino) ? d.destino : 'proprio';
    const finalidade = texto(d.finalidade, 300);
    if (!finalidade) throw new HttpErro(400, 'Informe a finalidade da viagem.');
    const lat = numero(d.lat), lng = numero(d.lng);
    await DB.prepare(`INSERT INTO viagens (empresa_id, usuario_id, destino, finalidade, km_inicial, lat_ini, lng_ini)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(u.empresa_id, u.id, destino, finalidade, km,
        Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/viagens\/(\d+)\/fechar$/)) && method === 'POST') {
    const u = await exigirLogin(request, env, 'colaborador');
    const v = await DB.prepare(`SELECT * FROM viagens WHERE id = ? AND usuario_id = ? AND status = 'aberta'`).bind(Number(m[1]), u.id).first();
    if (!v) throw new HttpErro(404, 'Viagem aberta não encontrada.');
    const d = await corpo(request);
    const km = numero(d.km_final);
    if (km === null || Number.isNaN(km)) throw new HttpErro(400, 'Informe o km final do painel.');
    if (km < v.km_inicial) throw new HttpErro(400, `O km final não pode ser menor que o inicial (${v.km_inicial}).`);
    const lat = numero(d.lat), lng = numero(d.lng);
    await DB.prepare(`UPDATE viagens SET status = 'fechada', km_final = ?, lat_fim = ?, lng_fim = ?, fechada_em = datetime('now') WHERE id = ?`)
      .bind(km, Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null, v.id).run();
    return json({ ok: true });
  }

  throw new HttpErro(404, 'Rota não encontrada.');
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
