// LogKm v2 - front-end
const app = document.getElementById('app');
const FUSO = 'America/Sao_Paulo';
let eu = null;
let empresaSel = null; // ADM: empresa em que está trabalhando

const SISTEMAS = { proprio: 'LogKm', agrovelix: 'AgroVelix', logbio: 'LogBio+' };
const PERFIS = { adm: 'ADM', master: 'Master', gestor: 'Gestor', financeiro: 'Financeiro', colaborador: 'Prestador' };
const STATUS = {
  andamento: ['Em andamento', 'info'],
  pendente: ['Pagamento pendente', 'alerta'],
  fechada: ['Viagem fechada', 'roxo'],
  paga: ['Viagem paga', 'ok'],
  cancelada: ['Cancelada', 'off'],
};
const STATUS_FECH = { fechado: ['Aguardando pagamento', 'roxo'], pago: ['Pago', 'ok'], cancelado: ['Cancelado', 'off'] };
const UFS = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };

// ================= utilidades =================
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const km = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const reais = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const paraData = s => new Date(s.replace(' ', 'T') + 'Z');
function dataHora(s) {
  if (!s) return '—';
  return paraData(s).toLocaleString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function soData(s) {
  if (!s) return '—';
  return paraData(s).toLocaleDateString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric' });
}
// partes da data/hora atual em Brasília
function agoraBrasilia() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  const hora = p.hour === '24' ? '00' : p.hour;
  return { data: `${p.year}-${p.month}-${p.day}`, local: `${p.year}-${p.month}-${p.day}T${hora}:${p.minute}` };
}
// valor de <input type=datetime-local> (horário de Brasília) -> ISO
const localParaISO = v => v ? new Date(v + ':00-03:00').toISOString() : null;
function duracao(desde) {
  const min = Math.max(0, Math.floor((Date.now() - paraData(desde)) / 60000));
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}
function primeiroDiaMes() { return agoraBrasilia().data.slice(0, 8) + '01'; }
function numBR(v) { const n = Number(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; }
const selo = (mapa, chave) => { const [t, c] = mapa[chave] || [chave, 'off']; return `<span class="selo ${c}">${esc(t)}</span>`; };

function aviso(msg, erro = false) {
  const a = document.getElementById('aviso');
  a.textContent = msg;
  a.className = 'aviso' + (erro ? ' erro' : '');
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => a.classList.add('oculto'), 4000);
}

async function api(caminho, opcoes = {}) {
  const headers = {};
  if (opcoes.body) headers['content-type'] = 'application/json';
  if (eu && eu.perfil === 'adm' && empresaSel) headers['x-empresa'] = String(empresaSel);
  const r = await fetch('/api' + caminho, {
    method: opcoes.method || (opcoes.body ? 'POST' : 'GET'),
    headers, body: opcoes.body ? JSON.stringify(opcoes.body) : undefined, credentials: 'same-origin',
  });
  let dados = {};
  try { dados = await r.json(); } catch {}
  if (r.status === 401 && !['/login', '/senha'].includes(caminho)) { iniciar(); throw new Error(dados.erro || 'Sessão expirada.'); }
  if (!r.ok) throw new Error(dados.erro || 'Erro ao comunicar com o servidor.');
  return dados;
}

async function enviarForm(form, acao) {
  const btn = form.querySelector('button[type=submit]');
  const erro = form.querySelector('.erro-form');
  if (erro) erro.textContent = '';
  btn.disabled = true;
  try { await acao(Object.fromEntries(new FormData(form))); }
  catch (e) { if (erro) erro.textContent = e.message; else aviso(e.message, true); }
  finally { btn.disabled = false; }
}

function modal(html, { botao, acao, largo = false, semBotoes = false } = {}) {
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `<form class="cartao ${largo ? 'largo' : ''}">${html}
    ${semBotoes ? '' : `<button class="btn cheio" type="submit">${esc(botao || 'Salvar')}</button>`}
    <button class="btn cinza cheio nao-imprimir" type="button" data-fechar>${semBotoes ? 'Fechar' : 'Cancelar'}</button>
    <div class="erro-form"></div></form>`;
  document.body.appendChild(fundo);
  const f = fundo.querySelector('form');
  const fechar = () => { fundo.remove(); document.body.classList.remove('imprimindo'); };
  fundo.querySelector('[data-fechar]').onclick = fechar;
  fundo.onclick = ev => { if (ev.target === fundo) fechar(); };
  f.onsubmit = ev => { ev.preventDefault(); if (acao) enviarForm(f, async d => { await acao(d); fechar(); }); };
  f.querySelector('input:not([type=hidden])')?.focus();
  return { fundo, fechar };
}

const opcoesUF = sel => `<option value="">UF</option>` + Object.keys(UFS).map(u => `<option ${u === sel ? 'selected' : ''}>${u}</option>`).join('');

// ================= fotos do hodômetro =================
const MAX_FOTO = 250 * 1024;
function carregarImagem(arquivo) {
  return new Promise((ok, falha) => {
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('Não foi possível abrir a foto. Tente de novo.')); };
    img.src = url;
  });
}
const paraBlob = (canvas, q) => new Promise(ok => canvas.toBlob(ok, 'image/jpeg', q));
// reduz a foto até ficar com no máximo 250 KB
async function comprimirFoto(arquivo) {
  const img = await carregarImagem(arquivo);
  let lado = 1600;
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    const escala = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * escala); c.height = Math.round(img.naturalHeight * escala);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.72, 0.62, 0.52, 0.42]) {
      const blob = await paraBlob(c, q);
      if (blob && blob.size <= MAX_FOTO) {
        const dataUrl = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
        return { dataUrl, tamanho: blob.size };
      }
    }
    lado = Math.round(lado * 0.75);
  }
  throw new Error('Não foi possível reduzir a foto. Tente outra.');
}
function campoFoto(nome, rotulo) {
  return `<label>${rotulo}</label>
    <label class="foto-btn" id="btn-${nome}"><span>📷</span><span class="txt">Tirar foto do hodômetro</span>
      <input class="foto-input" type="file" accept="image/*" capture="environment" data-foto="${nome}"></label>
    <div class="previa-foto oculto" id="previa-${nome}"><img alt=""><span></span></div>
    <input type="hidden" name="${nome}">`;
}
function ligarFotos(form) {
  form.querySelectorAll('[data-foto]').forEach(inp => inp.onchange = async () => {
    const nome = inp.dataset.foto, oculto = form.querySelector(`[name=${nome}]`), previa = document.getElementById('previa-' + nome);
    const btn = document.getElementById('btn-' + nome);
    oculto.value = ''; previa.classList.add('oculto'); btn.classList.remove('ok');
    const arq = inp.files[0]; if (!arq) return;
    previa.classList.remove('oculto'); previa.querySelector('span').textContent = 'Reduzindo foto…'; previa.querySelector('img').removeAttribute('src');
    try {
      const { dataUrl, tamanho } = await comprimirFoto(arq);
      oculto.value = dataUrl;
      previa.querySelector('img').src = dataUrl;
      previa.querySelector('span').textContent = `Foto pronta · ${Math.round(tamanho / 1024)} KB`;
      btn.classList.add('ok'); btn.querySelector('.txt').textContent = 'Foto ok · tirar outra';
    } catch (e) { previa.querySelector('span').textContent = e.message; inp.value = ''; }
  });
}
function fotoLinks(v) {
  const l = [];
  if (v.foto_ini) l.push(`<a href="#" data-foto-ver="${v.id}/ini">📷 saída</a>`);
  if (v.foto_fim) l.push(`<a href="#" data-foto-ver="${v.id}/fim">📷 chegada</a>`);
  return l.join(' ');
}
document.addEventListener('click', ev => {
  const a = ev.target.closest('[data-foto-ver]');
  if (!a) return;
  ev.preventDefault();
  const [id, tipo] = a.dataset.fotoVer.split('/');
  modal(`<h2>Hodômetro · ${tipo === 'ini' ? 'saída' : 'chegada'}</h2>
    <img src="/api/viagens/${id}/foto/${tipo}" alt="Foto do hodômetro" style="width:100%;border-radius:10px;background:#eee;min-height:120px">`, { semBotoes: true });
});

// ================= relógio e previsão do tempo =================
setInterval(() => document.querySelectorAll('[data-relogio]').forEach(atualizarRelogio), 1000);
function atualizarRelogio(el) {
  const agora = new Date();
  const hora = agora.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const data = agora.toLocaleDateString('pt-BR', { timeZone: FUSO, weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  el.querySelector('.hora').textContent = hora;
  el.querySelector('.data').textContent = data.charAt(0).toUpperCase() + data.slice(1);
}

const TEMPO = {
  0: ['☀️', 'Céu limpo'], 1: ['🌤️', 'Poucas nuvens'], 2: ['⛅', 'Parcialmente nublado'], 3: ['☁️', 'Nublado'],
  45: ['🌫️', 'Neblina'], 48: ['🌫️', 'Neblina'], 51: ['🌦️', 'Garoa fraca'], 53: ['🌦️', 'Garoa'], 55: ['🌦️', 'Garoa forte'],
  56: ['🌧️', 'Garoa congelante'], 57: ['🌧️', 'Garoa congelante'], 61: ['🌧️', 'Chuva fraca'], 63: ['🌧️', 'Chuva'], 65: ['🌧️', 'Chuva forte'],
  66: ['🌧️', 'Chuva congelante'], 67: ['🌧️', 'Chuva congelante'], 71: ['🌨️', 'Neve fraca'], 73: ['🌨️', 'Neve'], 75: ['🌨️', 'Neve forte'], 77: ['🌨️', 'Neve'],
  80: ['🌦️', 'Pancadas de chuva'], 81: ['🌧️', 'Pancadas de chuva'], 82: ['⛈️', 'Pancadas fortes'], 85: ['🌨️', 'Neve'], 86: ['🌨️', 'Neve'],
  95: ['⛈️', 'Trovoadas'], 96: ['⛈️', 'Trovoadas com granizo'], 99: ['⛈️', 'Trovoadas com granizo'],
};

function lerCache(chave) {
  try { const c = JSON.parse(localStorage.getItem(chave)); if (c && c.ate > Date.now()) return c.dados; } catch {}
  return null;
}
function gravarCache(chave, dados, minutos) {
  try { localStorage.setItem(chave, JSON.stringify({ ate: Date.now() + minutos * 60000, dados })); } catch {}
}

async function coordenadas(uf, cidade) {
  const chave = `geo:${uf}:${cidade}`.toLowerCase();
  const c = lerCache(chave);
  if (c) return c;
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cidade)}&count=20&language=pt&countryCode=BR`);
  const d = await r.json();
  const nomeUF = UFS[uf];
  const sem = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const achado = (d.results || []).find(x => sem(x.admin1) === sem(nomeUF)) || null;
  const res = achado ? { lat: achado.latitude, lng: achado.longitude, nome: achado.name } : null;
  gravarCache(chave, res, 60 * 24 * 30);
  return res;
}

async function previsao(uf, cidade) {
  const chave = `tempo:${uf}:${cidade}`.toLowerCase();
  const c = lerCache(chave);
  if (c) return c;
  const geo = await coordenadas(uf, cidade);
  if (!geo) return { erro: `Cidade "${cidade}/${uf}" não encontrada para a previsão.` };
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${geo.lat}&longitude=${geo.lng}` +
    `&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=${encodeURIComponent(FUSO)}&forecast_days=1`);
  const d = await r.json();
  const res = {
    cidade: geo.nome, uf,
    temp: Math.round(d.current.temperature_2m), codigo: d.current.weather_code,
    vento: Math.round(d.current.wind_speed_10m), umidade: d.current.relative_humidity_2m,
    max: Math.round(d.daily.temperature_2m_max[0]), min: Math.round(d.daily.temperature_2m_min[0]),
    chuva: d.daily.precipitation_probability_max[0],
  };
  gravarCache(chave, res, 20);
  return res;
}

function painelDia(compacto = false) {
  const html = `
  <div class="painel-dia ${compacto ? 'compacto' : ''}" data-relogio>
    <div>
      <div class="data"></div>
      <div class="hora"></div>
      <div class="fuso">Horário de Brasília</div>
    </div>
    <div class="clima" id="clima"><div class="det">${eu.cidade ? 'Carregando previsão…' : ''}</div></div>
  </div>`;
  setTimeout(async () => {
    const el = document.querySelector('[data-relogio]');
    if (el) atualizarRelogio(el);
    const alvo = document.getElementById('clima');
    if (!alvo || !eu.cidade || !eu.uf) return;
    try {
      const t = await previsao(eu.uf, eu.cidade);
      if (t.erro) { alvo.innerHTML = `<div class="det">${esc(t.erro)}</div>`; return; }
      const [ico, desc] = TEMPO[t.codigo] || ['🌡️', ''];
      alvo.innerHTML = `
        <div>
          <div class="temp">${t.temp}°C</div>
          <div class="desc">${esc(desc)}</div>
          <div class="det">${esc(t.cidade)}/${esc(t.uf)} · máx ${t.max}° mín ${t.min}°${t.chuva != null ? ` · chuva ${t.chuva}%` : ''}</div>
        </div>
        <div class="icone">${ico}</div>`;
    } catch { alvo.innerHTML = '<div class="det">Previsão indisponível no momento.</div>'; }
  }, 0);
  return html;
}

// ================= início =================
async function iniciar() {
  document.getElementById('topoUsuario').classList.add('oculto');
  try {
    const { usuario } = await api('/me');
    eu = usuario;
    if (!eu) {
      const { configurado } = await api('/status');
      return configurado ? telaLogin() : telaSetup();
    }
    document.getElementById('topoNome').textContent = eu.perfil === 'adm' ? eu.nome : `${eu.nome} · ${eu.empresa || ''}`;
    document.getElementById('topoUsuario').classList.remove('oculto');
    if (eu.trocar_senha) return telaTrocarSenha(true);
    if (eu.perfil === 'adm') await prepararSeletorEmpresa();
    irInicio();
  } catch (e) {
    app.innerHTML = `<div class="cartao estreito"><h2>Não foi possível abrir</h2><p class="sub">${esc(e.message)}</p>
      <button class="btn" onclick="iniciar()">Tentar de novo</button></div>`;
  }
}

function irInicio() {
  window.scrollTo(0, 0);
  if (!eu) return iniciar();
  if (eu.trocar_senha) return telaTrocarSenha(true);
  if (eu.perfil === 'adm') { abaPainel = abaPainel || 'viagens'; return telaPainel(); }
  return telaInicioMotorista();
}

document.getElementById('marca').onclick = ev => { ev.preventDefault(); irInicio(); };
document.getElementById('btnSair').onclick = async () => {
  try { await api('/logout', { method: 'POST' }); } catch {}
  eu = null; empresaSel = null; abaPainel = null; iniciar();
};

async function prepararSeletorEmpresa() {
  const sel = document.getElementById('seletorEmpresa');
  const { empresas } = await api('/empresas');
  try { empresaSel = Number(localStorage.getItem('logkm:empresa')) || null; } catch {}
  if (!empresas.find(e => e.id === empresaSel)) empresaSel = empresas[0]?.id || null;
  sel.innerHTML = empresas.map(e => `<option value="${e.id}" ${e.id === empresaSel ? 'selected' : ''}>${esc(e.nome)}</option>`).join('');
  sel.classList.toggle('oculto', !empresas.length);
  sel.onchange = () => {
    empresaSel = Number(sel.value);
    try { localStorage.setItem('logkm:empresa', empresaSel); } catch {}
    telaPainel();
  };
}

// ================= acesso =================
function telaSetup() {
  app.innerHTML = `
  <form class="cartao estreito" id="fSetup">
    <h2>Primeiro acesso</h2>
    <p class="sub">Cadastre a empresa e o gestor responsável.</p>
    <label>Nome da empresa</label><input name="empresa" required>
    <label>Plano</label>
    <select name="plano">
      <option value="basico">Básico · 1 gestor + 5 prestadores</option>
      <option value="pro">Pro · 2 gestores + 15 prestadores</option>
      <option value="ultimate">Ultimate · 5 gestores + 100 prestadores</option>
    </select>
    <label>Seu nome</label><input name="nome" required>
    <label>Login</label><input name="login" required autocapitalize="off" autocomplete="username">
    <label>Senha</label><input name="senha" type="password" required minlength="6" autocomplete="new-password">
    <label>Repita a senha</label><input name="senha2" type="password" required minlength="6" autocomplete="new-password">
    <button class="btn cheio" type="submit">Criar e entrar</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fSetup');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    if (d.senha !== d.senha2) throw new Error('As senhas não conferem.');
    await api('/setup', { body: d }); iniciar();
  }); };
}

function telaLogin() {
  app.innerHTML = `
  <form class="cartao estreito" id="fLogin">
    <div style="text-align:center;margin-bottom:6px"><img src="/logo.svg" width="72" height="72" alt="LogKm" style="border-radius:16px"></div>
    <h2 style="text-align:center">Entrar no LogKm</h2>
    <p class="sub" style="text-align:center">Use o login e a senha fornecidos pelo seu gestor.</p>
    <label>Login</label><input name="login" required autocapitalize="off" autocomplete="username">
    <label>Senha</label><input name="senha" type="password" required autocomplete="current-password">
    <button class="btn cheio" type="submit">Entrar</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fLogin');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => { await api('/login', { body: d }); iniciar(); }); };
}

function telaTrocarSenha(obrigatorio) {
  app.innerHTML = `
  <form class="cartao estreito" id="fSenha">
    <h2>${obrigatorio ? 'Crie a sua senha' : 'Trocar senha'}</h2>
    <p class="sub">${obrigatorio ? 'Por segurança, troque a senha provisória que você recebeu.' : ''}</p>
    <label>Senha atual${obrigatorio ? ' (provisória)' : ''}</label><input name="atual" type="password" required autocomplete="current-password">
    <label>Nova senha</label><input name="nova" type="password" required minlength="6" autocomplete="new-password">
    <label>Repita a nova senha</label><input name="nova2" type="password" required minlength="6" autocomplete="new-password">
    <button class="btn cheio" type="submit">Salvar senha</button>
    ${obrigatorio ? '' : '<button class="btn cinza cheio" type="button" onclick="irInicio()">Voltar</button>'}
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fSenha');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    if (d.nova !== d.nova2) throw new Error('As senhas não conferem.');
    await api('/senha', { body: d }); aviso('Senha alterada.'); iniciar();
  }); };
}

// =====================================================
// MOTORISTA
// =====================================================
let estadoMotorista = null;

async function telaInicioMotorista() {
  app.innerHTML = painelDia() + '<div id="corpo"><div class="carregando">Carregando…</div></div>';
  let dados;
  try { dados = await api('/viagens/andamento'); } catch (e) { document.getElementById('corpo').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  estadoMotorista = dados;
  const v = dados.viagem;
  document.getElementById('corpo').innerHTML = `
    ${v ? `
    <div class="cartao viagem-andamento">
      <div class="linha-topo"><h2>Viagem em andamento</h2>${selo(STATUS, 'andamento')}</div>
      <div class="dados-viagem">
        <div><small>Local / destino</small><b>${esc(v.destino || '—')}</b></div>
        <div><small>Saída</small><b>${dataHora(v.inicio)}</b></div>
        <div><small>Km inicial</small><b>${km(v.km_inicial)}</b></div>
        <div><small>Tempo de viagem</small><b>${duracao(v.inicio)}</b></div>
        ${v.veiculo ? `<div style="grid-column:1/-1"><small>Veículo</small><b>${esc(v.veiculo)} · ${esc(v.placa)}</b></div>` : ''}
        ${v.motivo ? `<div style="grid-column:1/-1"><small>Motivo</small><b>${esc(v.motivo)}</b></div>` : ''}
      </div>
      ${v.observacao ? `<p class="dica">📝 ${esc(v.observacao)}</p>` : ''}
      <button class="btn vermelho cheio" id="btnFinalizar">Finalizar viagem</button>
      <button class="btn cinza cheio" id="btnCancelarViagem">Cancelar esta viagem</button>
    </div>` : ''}
    <div class="botoes-inicio">
      <button class="botao-grande nova" id="btnNova" ${v ? 'disabled style="opacity:.5"' : ''}><span class="ico">🚗</span>Nova viagem</button>
      <button class="botao-grande minhas" id="btnMinhas"><span class="ico">📋</span>Minhas viagens</button>
    </div>
    <button class="botao-grande veiculos" id="btnVeiculos"><span class="ico">🚙</span>Meus veículos${dados.veiculos.length ? ` · ${dados.veiculos.length}` : ' · cadastre o seu'}</button>
    ${pode.painel() ? `<button class="botao-grande gestao" id="btnGestao"><span class="ico">📊</span>Gestão · viagens, fechamentos e usuários</button>` : ''}
    <div style="text-align:center"><button class="btn-link escuro" onclick="telaTrocarSenha(false)">Trocar minha senha</button></div>`;
  document.getElementById('btnNova').onclick = () => v ? aviso('Finalize a viagem em andamento primeiro.', true) : telaNovaViagem();
  document.getElementById('btnMinhas').onclick = telaMinhasViagens;
  document.getElementById('btnVeiculos').onclick = telaMeusVeiculos;
  const bg = document.getElementById('btnGestao');
  if (bg) bg.onclick = () => { abaPainel = abaPainel || 'viagens'; telaPainel(); };
  if (v) {
    document.getElementById('btnFinalizar').onclick = () => telaFinalizar(v);
    document.getElementById('btnCancelarViagem').onclick = async () => {
      if (!confirm('Cancelar esta viagem? Use só se ela foi iniciada por engano.')) return;
      try { await api(`/viagens/${v.id}/cancelar`, { method: 'POST' }); aviso('Viagem cancelada.'); telaInicioMotorista(); }
      catch (e) { aviso(e.message, true); }
    };
  }
}

async function telaNovaViagem() {
  window.scrollTo(0, 0);
  const veiculos = estadoMotorista?.veiculos || [];
  if (!veiculos.length) {
    aviso('Cadastre o seu veículo antes de iniciar uma viagem.', true);
    return telaMeusVeiculos();
  }
  let ultimo = veiculos[0].ultimo_km;
  let motivos = [];
  try { motivos = (await api('/motivos')).motivos; } catch (e) { aviso(e.message, true); }
  app.innerHTML = `
  <form class="cartao medio" id="fNova">
    <h2>Nova viagem</h2>
    <p class="sub">Confira o hodômetro do carro antes de sair.</p>
    <label>Data e hora de saída</label>
    <input type="datetime-local" name="inicio" required value="${agoraBrasilia().local}" max="${agoraBrasilia().local}">
    <label>Veículo</label>
    <select name="veiculo_id" id="selVeiculo" required>
      ${veiculos.map(v => `<option value="${v.id}">${esc(v.marca)} ${esc(v.modelo)}${v.ano ? ' ' + v.ano : ''} · ${esc(v.placa)}</option>`).join('')}
    </select>
    <label>Km inicial (hodômetro)</label>
    <input name="km" id="campoKm" inputmode="decimal" required ${ultimo != null ? `placeholder="último km deste veículo: ${km(ultimo)}"` : ''}>
    ${campoFoto('foto', 'Foto do hodômetro (km inicial)')}
    <label>Local / destino</label>
    <input name="destino" required maxlength="120" placeholder="ex.: Granja Lago Azul, Castro">
    <label>Motivo da viagem</label>
    <select name="motivo_id" id="selMotivo" required>
      <option value="">Selecione o motivo</option>
      ${motivos.map(m => `<option value="${m.id}" data-exige="${m.exige_obs}">${esc(m.nome)}</option>`).join('')}
    </select>
    <label id="rotObs">Observação / justificativa (opcional)</label>
    <textarea name="observacao" id="campoObs" rows="2" maxlength="1000" placeholder="qualquer informação sobre a viagem"></textarea>
    <button class="btn verde cheio" type="submit">▶ Iniciar viagem</button>
    <button class="btn cinza cheio" type="button" onclick="irInicio()">Voltar</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fNova');
  ligarFotos(f);
  const selV = document.getElementById('selVeiculo');
  selV.onchange = () => {
    ultimo = veiculos.find(v => v.id === Number(selV.value))?.ultimo_km ?? null;
    document.getElementById('campoKm').placeholder = ultimo != null ? `último km deste veículo: ${km(ultimo)}` : '';
  };
  const selM = document.getElementById('selMotivo');
  const exige = () => selM.selectedOptions[0]?.dataset.exige === '1';
  selM.onchange = () => {
    document.getElementById('rotObs').textContent = exige() ? 'Observação / justificativa (obrigatória, mínimo 5 caracteres)' : 'Observação / justificativa (opcional)';
    document.getElementById('campoObs').required = exige();
    document.getElementById('campoObs').minLength = exige() ? 5 : 0;
  };
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    const kmIni = numBR(d.km);
    if (!Number.isFinite(kmIni) || kmIni < 0) throw new Error('Informe o km inicial do hodômetro.');
    if (!d.foto) throw new Error('Tire a foto do hodômetro (aguarde aparecer "Foto pronta").');
    if (!d.motivo_id) throw new Error('Selecione o motivo da viagem.');
    if (exige() && (d.observacao || '').trim().length < 5) throw new Error('Para "OUTROS", escreva a observação (mínimo 5 caracteres).');
    if (ultimo != null && kmIni < ultimo &&
      !confirm(`O km inicial (${km(kmIni)}) é menor que o último km registrado neste veículo (${km(ultimo)}).\n\nConfira o hodômetro. Continuar mesmo assim?`)) return;
    await api('/viagens', { body: { inicio: localParaISO(d.inicio), km_inicial: d.km, destino: d.destino, motivo_id: d.motivo_id, veiculo_id: d.veiculo_id, observacao: d.observacao, foto: d.foto } });
    aviso('Viagem iniciada. Boa viagem!');
    telaInicioMotorista();
  }); };
}

function telaFinalizar(v) {
  window.scrollTo(0, 0);
  app.innerHTML = `
  <form class="cartao medio" id="fFim">
    <h2>Finalizar viagem</h2>
    <p class="sub">${esc(v.destino || '')}${v.motivo ? ' · ' + esc(v.motivo) : ''} · saída ${dataHora(v.inicio)}</p>
    <small>Km inicial</small><div class="km-grande">${km(v.km_inicial)}</div>
    <label>Data e hora de chegada</label>
    <input type="datetime-local" name="fim" required value="${agoraBrasilia().local}" max="${agoraBrasilia().local}">
    <label>Km final (hodômetro do carro)</label>
    <input name="km" inputmode="decimal" required autofocus>
    <div class="calc-km"><small>Km total da viagem</small><b id="kmTotal">—</b></div>
    ${campoFoto('foto', 'Foto do hodômetro (km final)')}
    <label>Observação / justificativa ${v.motivo_exige_obs ? '(obrigatória, mínimo 5 caracteres)' : '(opcional)'}</label>
    <textarea name="observacao" rows="3" maxlength="1000" ${v.motivo_exige_obs ? 'required minlength="5"' : ''} placeholder="ex.: pedágio, desvio, problema no carro">${esc(v.observacao || '')}</textarea>
    <button class="btn vermelho cheio" type="submit">■ Finalizar viagem</button>
    <button class="btn cinza cheio" type="button" onclick="irInicio()">Voltar</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fFim');
  ligarFotos(f);
  const campo = f.querySelector('[name=km]');
  campo.oninput = () => {
    const n = numBR(campo.value);
    document.getElementById('kmTotal').textContent = Number.isFinite(n) && n >= v.km_inicial ? `${km(n - v.km_inicial)} km` : '—';
  };
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    if (!d.foto) throw new Error('Tire a foto do hodômetro (aguarde aparecer "Foto pronta").');
    if (v.motivo_exige_obs && (d.observacao || '').trim().length < 5) throw new Error('Para "OUTROS", escreva a observação (mínimo 5 caracteres).');
    const r = await api(`/viagens/${v.id}/finalizar`, { body: { km_final: d.km, fim: localParaISO(d.fim), foto: d.foto, observacao: d.observacao } });
    aviso(`Viagem finalizada: ${km(r.km_rodado)} km rodados.`);
    telaInicioMotorista();
  }); };
}

function telaMinhasViagens() {
  window.scrollTo(0, 0);
  app.innerHTML = `
  <div class="cartao">
    <div class="linha-topo"><h2>Minhas viagens</h2><button class="btn cinza peq" onclick="irInicio()">← Início</button></div>
    <div class="grade3">
      <div><label>De</label><input type="date" id="fDe" value="${primeiroDiaMes()}"></div>
      <div><label>Até</label><input type="date" id="fAte" value="${agoraBrasilia().data}"></div>
      <div><label>Local</label><input id="fLocal" placeholder="buscar local"></div>
      <div><label>Status</label><select id="fStatus">
        <option value="">Todas</option>${Object.entries(STATUS).map(([k, [t]]) => `<option value="${k}">${t}</option>`).join('')}
      </select></div>
    </div>
  </div>
  <div id="lista"></div>`;
  const carregar = async () => {
    const lista = document.getElementById('lista');
    lista.innerHTML = '<div class="carregando">Carregando…</div>';
    const q = new URLSearchParams({ de: fDe.value, ate: fAte.value, local: fLocal.value.trim(), status: fStatus.value });
    try {
      q.set('minhas', '1');
      const { viagens } = await api('/viagens?' + q);
      const validas = viagens.filter(v => v.km_rodado != null && v.status !== 'cancelada');
      const totalKm = validas.reduce((s, v) => s + v.km_rodado, 0);
      const recebido = viagens.filter(v => v.status === 'paga').reduce((s, v) => s + (v.valor || 0), 0);
      lista.innerHTML = `
      <div class="resumo cartao">
        <div><small>Viagens</small><b>${viagens.length}</b></div>
        <div><small>Km rodados</small><b>${km(totalKm)}</b></div>
        <div><small>Recebido</small><b>${reais(recebido)}</b></div>
      </div>
      ${viagens.length ? `<div class="lista-viagens">${viagens.map(v => `
        <div class="item-viagem">
          <div class="linha"><span class="destino">${esc(v.destino || 'Sem local')}</span><span class="km">${v.km_rodado != null ? km(v.km_rodado) + ' km' : '—'}</span></div>
          <div class="info">${dataHora(v.inicio)}${v.fim ? ' → ' + dataHora(v.fim) : ''} · km ${km(v.km_inicial)} → ${km(v.km_final)}</div>
          ${v.motivo ? `<div class="info"><b>${esc(v.motivo)}</b>${v.placa ? ` · 🚙 ${esc(v.placa)}` : ''}</div>` : ''}
          ${v.finalidade ? `<div class="info">${esc(v.finalidade)}</div>` : ''}
          ${v.observacao ? `<div class="info">📝 ${esc(v.observacao)}</div>` : ''}
          ${fotoLinks(v) ? `<div class="info">${fotoLinks(v)}</div>` : ''}
          <div class="linha" style="margin-top:8px">${selo(STATUS, v.status)}<span>${v.valor != null ? reais(v.valor) : ''}</span></div>
        </div>`).join('')}</div>` : '<div class="cartao vazio">Nenhuma viagem encontrada.</div>'}`;
    } catch (e) { lista.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
  };
  const fDe = document.getElementById('fDe'), fAte = document.getElementById('fAte'), fLocal = document.getElementById('fLocal'), fStatus = document.getElementById('fStatus');
  [fDe, fAte, fStatus].forEach(el => el.onchange = carregar);
  let t; fLocal.oninput = () => { clearTimeout(t); t = setTimeout(carregar, 400); };
  carregar();
}

function formVeiculo(v = {}) {
  return `
    <div class="grade">
      <div><label>Marca</label><input name="marca" required maxlength="40" value="${esc(v.marca || '')}" placeholder="ex.: FIAT"></div>
      <div><label>Modelo</label><input name="modelo" required maxlength="60" value="${esc(v.modelo || '')}" placeholder="ex.: STRADA"></div>
      <div><label>Ano</label><input name="ano" inputmode="numeric" maxlength="4" value="${esc(v.ano || '')}" placeholder="ex.: 2021"></div>
      <div><label>Placa</label><input name="placa" required maxlength="8" value="${esc(v.placa || '')}" placeholder="ABC1D23" style="text-transform:uppercase"></div>
    </div>`;
}

async function telaMeusVeiculos() {
  window.scrollTo(0, 0);
  app.innerHTML = '<div class="carregando">Carregando…</div>';
  let vs;
  try { vs = (await api('/veiculos')).veiculos; } catch (e) { app.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  app.innerHTML = `
  <div class="cartao medio">
    <div class="linha-topo"><h2>Meus veículos</h2><button class="btn cinza peq" onclick="irInicio()">← Início</button></div>
    ${vs.length ? `<div class="lista-viagens">${vs.map(v => `
      <div class="item-viagem" style="${v.ativo ? '' : 'opacity:.55'}">
        <div class="linha"><span class="destino">🚙 ${esc(v.marca)} ${esc(v.modelo)}${v.ano ? ' ' + v.ano : ''}</span><span class="selo info">${esc(v.placa)}</span></div>
        <div class="info">${v.ultimo_km != null ? `Último km registrado: <b>${km(v.ultimo_km)}</b>` : 'Ainda sem viagens'}${v.ativo ? '' : ' · inativo'}</div>
        <div class="acoes" style="margin-top:8px">
          <button class="btn cinza peq" data-editar="${v.id}">Editar</button>
          <button class="btn ${v.ativo ? 'cinza' : 'verde'} peq" data-ativo="${v.id}" data-valor="${v.ativo ? 0 : 1}">${v.ativo ? 'Desativar' : 'Ativar'}</button>
          <button class="btn vermelho peq" data-excluirv="${v.id}">Excluir</button>
        </div>
      </div>`).join('')}</div>` : '<p class="sub">Você ainda não cadastrou nenhum veículo.</p>'}
  </div>
  <form class="cartao medio" id="fVei">
    <h2>Cadastrar veículo</h2>
    ${formVeiculo()}
    <button class="btn verde cheio" type="submit">Salvar veículo</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fVei');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    await api('/veiculos', { body: d });
    aviso('Veículo cadastrado.');
    try { estadoMotorista = await api('/viagens/andamento'); } catch {}
    telaMeusVeiculos();
  }); };
  app.querySelectorAll('[data-ativo]').forEach(b => b.onclick = async () => {
    try { await api(`/veiculos/${b.dataset.ativo}`, { method: 'PUT', body: { ativo: b.dataset.valor === '1' } }); telaMeusVeiculos(); }
    catch (e) { aviso(e.message, true); }
  });
  app.querySelectorAll('[data-excluirv]').forEach(b => b.onclick = () => excluirVeiculo(vs.find(x => x.id === Number(b.dataset.excluirv)), telaMeusVeiculos));
  app.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => {
    const v = vs.find(x => x.id === Number(b.dataset.editar));
    modal(`<h2>Editar veículo</h2>${formVeiculo(v)}`, { acao: async d => { await api(`/veiculos/${v.id}`, { method: 'PUT', body: d }); aviso('Veículo salvo.'); telaMeusVeiculos(); } });
  });
}

async function excluirVeiculo(v, depois) {
  if (!confirm(`Excluir o veículo ${v.placa} (${v.marca} ${v.modelo})?\n\nTodas as viagens deste veículo também serão excluídas.\nViagens que já estão em fechamento impedem a exclusão.`)) return;
  try {
    await api(`/veiculos/${v.id}`, { method: 'DELETE' });
    aviso('Veículo e viagens excluídos.');
    try { estadoMotorista = await api('/viagens/andamento'); } catch {}
    depois();
  } catch (e) { aviso(e.message, true); }
}

async function abaVeiculos() {
  const alvo = document.getElementById('conteudo');
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';
  let vs;
  try { vs = (await api('/veiculos?todos=1')).veiculos; } catch (e) { alvo.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  const gerencia = pode.veiculos();
  alvo.innerHTML = `
  <div class="cartao">
    <h2>Veículos cadastrados</h2>
    <p class="sub">Cada usuário cadastra o próprio veículo em "Meus veículos", na tela inicial.</p>
    ${vs.length ? `<div class="rolar"><table class="tabela">
      <thead><tr><th>Placa</th><th>Veículo</th><th>Usuário</th><th class="num">Viagens</th><th class="num">Último km</th><th>Situação</th><th></th></tr></thead>
      <tbody>${vs.map(v => `<tr class="${v.ativo ? '' : 'inativo'}">
        <td><b>${esc(v.placa)}</b></td><td>${esc(v.marca)} ${esc(v.modelo)}${v.ano ? ' ' + v.ano : ''}</td><td>${esc(v.dono)}</td>
        <td class="num">${v.viagens}</td><td class="num">${km(v.ultimo_km)}</td>
        <td>${v.excluido ? '<span class="selo off" style="background:#fde8e6;color:#c0392b">Excluído</span>' : v.ativo ? '<span class="selo ok">Ativo</span>' : '<span class="selo off">Inativo</span>'}</td>
        <td>${gerencia && !v.excluido ? `<div class="acoes"><button class="btn cinza peq" data-editar="${v.id}">Editar</button>
          <button class="btn cinza peq" data-ativo="${v.id}" data-valor="${v.ativo ? 0 : 1}">${v.ativo ? 'Desativar' : 'Ativar'}</button>
          <button class="btn vermelho peq" data-excluirv="${v.id}">Excluir</button></div>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Nenhum veículo cadastrado ainda.</div>'}
  </div>`;
  alvo.querySelectorAll('[data-excluirv]').forEach(b => b.onclick = () => excluirVeiculo(vs.find(x => x.id === Number(b.dataset.excluirv)), abaVeiculos));
  alvo.querySelectorAll('[data-ativo]').forEach(b => b.onclick = async () => {
    try { await api(`/veiculos/${b.dataset.ativo}`, { method: 'PUT', body: { ativo: b.dataset.valor === '1' } }); abaVeiculos(); }
    catch (e) { aviso(e.message, true); }
  });
  alvo.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => {
    const v = vs.find(x => x.id === Number(b.dataset.editar));
    modal(`<h2>Editar veículo</h2><p class="sub">Usuário: ${esc(v.dono)}</p>${formVeiculo(v)}`, { acao: async d => { await api(`/veiculos/${v.id}`, { method: 'PUT', body: d }); aviso('Veículo salvo.'); abaVeiculos(); } });
  });
}

// =====================================================
// PAINEL: ADM, GESTOR, FINANCEIRO
// =====================================================
let abaPainel = null;
const pode = {
  painel: () => !!eu.permissoes?.painel,
  fechar: () => !!eu.permissoes?.fechamento,
  pagar: () => !!eu.permissoes?.pagamento,
  cancelarViagem: () => !!eu.permissoes?.cancelar_viagem,
  valorKm: () => !!eu.permissoes?.valor_km,
  motivos: () => !!eu.permissoes?.motivos,
  veiculos: () => !!eu.permissoes?.veiculos,
  mudarPerfil: () => ['master', 'adm'].includes(eu.perfil),
};

function telaPainel() {
  if (eu.perfil === 'adm' && !empresaSel) abaPainel = 'empresas';
  const abas = [
    ['viagens', 'Viagens'], ['fechamentos', 'Fechamentos'],
    ['usuarios', 'Usuários'], ['veiculos', 'Veículos'],
    ...(pode.valorKm() ? [['valorkm', 'Valor do km']] : []),
    ...(pode.motivos() ? [['motivos', 'Motivos']] : []),
    ...(eu.perfil === 'adm' ? [['empresas', 'Empresas']] : []),
    ['conta', 'Minha conta'],
  ];
  if (!abas.find(a => a[0] === abaPainel)) abaPainel = 'viagens';
  app.innerHTML = painelDia(true) + `
  <div class="abas">${abas.map(([k, t]) => `<button class="aba" data-aba="${k}">${t}</button>`).join('')}</div>
  <div id="conteudo"></div>`;
  app.querySelectorAll('.aba').forEach(b => b.onclick = () => { abaPainel = b.dataset.aba; mostrarAba(); });
  mostrarAba();
}

function mostrarAba() {
  document.querySelector('.barra-selecao')?.remove();
  app.querySelectorAll('.aba').forEach(b => b.classList.toggle('ativa', b.dataset.aba === abaPainel));
  if (eu.perfil === 'adm' && !empresaSel && abaPainel !== 'empresas' && abaPainel !== 'conta') {
    document.getElementById('conteudo').innerHTML = '<div class="cartao vazio">Cadastre ou selecione uma empresa.</div>';
    return;
  }
  ({ viagens: abaViagens, fechamentos: abaFechamentos, usuarios: abaUsuarios, veiculos: abaVeiculos, valorkm: abaValorKm, motivos: abaMotivos, empresas: abaEmpresas, conta: abaConta }[abaPainel] || abaViagens)();
}

async function listaMotoristas() {
  try { return (await api('/usuarios')).usuarios; } catch { return []; }
}

// ---------- viagens ----------
let motivosEmpresa = [];
async function abaViagens() {
  const alvo = document.getElementById('conteudo');
  const [motoristas, mot, vei] = await Promise.all([listaMotoristas(), api('/motivos?todos=1').catch(() => ({ motivos: [] })), api('/veiculos?todos=1').catch(() => ({ veiculos: [] }))]);
  motivosEmpresa = mot.motivos;
  const placas = [...new Map(vei.veiculos.map(v => [v.placa, `${v.placa} · ${v.marca} ${v.modelo}`])).entries()];
  alvo.innerHTML = `
  <div class="cartao">
    <div class="grade3">
      <div><label>Quem viajou</label><select id="fUsuario"><option value="">Todos</option>
        ${motoristas.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}</select></div>
      <div><label>Status</label><select id="fStatus"><option value="">Todas (menos canceladas)</option>
        ${Object.entries(STATUS).map(([k, [t]]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
      <div><label>De</label><input type="date" id="fDe" value="${primeiroDiaMes()}"></div>
      <div><label>Até</label><input type="date" id="fAte" value="${agoraBrasilia().data}"></div>
    </div>
    <div class="grade3">
      <div><label>Motivo</label><select id="fMotivo"><option value="">Todos</option>
        ${motivosEmpresa.map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}</select></div>
      <div><label>Veículo</label><select id="fPlaca"><option value="">Todos</option>
        ${placas.map(([p, t]) => `<option value="${esc(p)}">${esc(t)}</option>`).join('')}</select></div>
      <div style="grid-column:span 2"><label>Local / texto</label><input id="fLocal" placeholder="buscar por local ou observação"></div>
    </div>
  </div>
  <div id="listaViagens"></div>`;
  const ids = ['fUsuario', 'fStatus', 'fDe', 'fAte', 'fMotivo', 'fPlaca'];
  ids.forEach(i => document.getElementById(i).onchange = carregarViagensPainel);
  let t; document.getElementById('fLocal').oninput = () => { clearTimeout(t); t = setTimeout(carregarViagensPainel, 400); };
  carregarViagensPainel();
}

let viagensPainel = [];
const selecionadas = new Set();

async function carregarViagensPainel() {
  const lista = document.getElementById('listaViagens');
  if (!lista) return;
  lista.innerHTML = '<div class="carregando">Carregando…</div>';
  selecionadas.clear(); atualizarBarra();
  const q = new URLSearchParams({
    usuario: document.getElementById('fUsuario').value, status: document.getElementById('fStatus').value,
    de: document.getElementById('fDe').value, ate: document.getElementById('fAte').value, local: document.getElementById('fLocal').value.trim(),
    motivo: document.getElementById('fMotivo').value, placa: document.getElementById('fPlaca').value,
  });
  try {
    viagensPainel = (await api('/viagens?' + q)).viagens;
  } catch (e) { lista.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  const v = viagensPainel;
  const ativas = v.filter(x => !x.excluida);
  const soma = (st, campo) => ativas.filter(x => st.includes(x.status)).reduce((s, x) => s + (x[campo] || 0), 0);
  const kmTotal = soma(['pendente', 'fechada', 'paga'], 'km_rodado');
  const pendenteValor = ativas.filter(x => x.status === 'pendente').reduce((s, x) => s + (x.km_rodado || 0) * (x.valor_km_atual || 0), 0);
  const marcavel = x => pode.fechar() && x.status === 'pendente' && !x.excluida;
  lista.innerHTML = `
  <div class="cartao">
    <div class="resumo">
      <div><small>Km rodados</small><b>${km(kmTotal)}</b></div>
      <div><small>Pagamento pendente</small><b>${reais(pendenteValor)}</b></div>
      <div><small>Fechado (a pagar)</small><b>${reais(soma(['fechada'], 'valor'))}</b></div>
      <div><small>Pago</small><b>${reais(soma(['paga'], 'valor'))}</b></div>
    </div>
    ${v.length ? `<div class="rolar"><table class="tabela">
      <thead><tr>
        ${pode.fechar() ? `<th><input type="checkbox" id="marcarTodas" title="Marcar todas pendentes"></th>` : ''}
        <th>Usuário</th><th>Veículo</th><th>Saída</th><th>Chegada</th><th>Local</th><th>Motivo</th><th class="num">Km inicial</th><th class="num">Km final</th><th class="num">Km total</th><th class="num">Valor</th><th>Observação / justificativa</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>${v.map(x => `
        <tr data-id="${x.id}">
          ${pode.fechar() ? `<td>${marcavel(x) ? `<input type="checkbox" data-marcar="${x.id}">` : ''}</td>` : ''}
          <td><b>${esc(x.colaborador)}</b></td>
          <td>${x.placa ? `<b>${esc(x.placa)}</b><br><small style="color:var(--suave)">${esc(x.veiculo)}</small>` : '—'}</td>
          <td>${dataHora(x.inicio)}</td>
          <td>${x.fim ? dataHora(x.fim) : '—'}</td>
          <td>${esc(x.destino || '—')}</td>
          <td>${esc(x.motivo || x.finalidade || '—')}</td>
          <td class="num">${km(x.km_inicial)}</td>
          <td class="num">${km(x.km_final)}</td>
          <td class="num"><b>${km(x.km_rodado)}</b>${fotoLinks(x) ? `<br><small>${fotoLinks(x)}</small>` : ''}</td>
          <td class="num">${x.valor != null ? reais(x.valor) : (x.status === 'pendente' && x.valor_km_atual ? `<span style="color:var(--suave)">≈ ${reais(x.km_rodado * x.valor_km_atual)}</span>` : '—')}</td>
          <td class="obs">${x.observacao ? esc(x.observacao) : '<span style="color:var(--suave)">—</span>'}</td>
          <td>${x.excluida ? '<span class="selo off" style="background:#fde8e6;color:#c0392b">Excluída</span><br>' : ''}${selo(STATUS, x.status)}${x.fechamento_numero ? `<br><small>Fech. nº ${x.fechamento_numero}</small>` : ''}</td>
          <td><div class="acoes">${!x.excluida && pode.cancelarViagem() && ['andamento', 'pendente'].includes(x.status) ? `<button class="btn cinza peq" data-cancelar="${x.id}">Cancelar</button>` : ''}
            ${!x.excluida && pode.cancelarViagem() && !['fechada', 'paga'].includes(x.status) ? `<button class="btn vermelho peq" data-excluirvi="${x.id}">Excluir</button>` : ''}</div></td>
        </tr>`).join('')}
      </tbody></table></div>` : '<div class="vazio">Nenhuma viagem neste filtro.</div>'}
  </div>`;
  lista.querySelectorAll('[data-marcar]').forEach(cb => cb.onchange = () => {
    cb.checked ? selecionadas.add(Number(cb.dataset.marcar)) : selecionadas.delete(Number(cb.dataset.marcar));
    cb.closest('tr').classList.toggle('marcada', cb.checked);
    atualizarBarra();
  });
  const todas = document.getElementById('marcarTodas');
  if (todas) todas.onchange = () => lista.querySelectorAll('[data-marcar]').forEach(cb => { cb.checked = todas.checked; cb.onchange(); });
  lista.querySelectorAll('[data-excluirvi]').forEach(b => b.onclick = async () => {
    if (!confirm('Excluir esta viagem? Ela some das listas e dos relatórios.')) return;
    try { await api(`/viagens/${b.dataset.excluirvi}`, { method: 'DELETE' }); aviso('Viagem excluída.'); carregarViagensPainel(); }
    catch (e) { aviso(e.message, true); }
  });
  lista.querySelectorAll('[data-cancelar]').forEach(b => b.onclick = async () => {
    if (!confirm('Cancelar esta viagem? Ela não entra em fechamento.')) return;
    try { await api(`/viagens/${b.dataset.cancelar}/cancelar`, { method: 'POST' }); aviso('Viagem cancelada.'); carregarViagensPainel(); }
    catch (e) { aviso(e.message, true); }
  });
}

function atualizarBarra() {
  let barra = document.querySelector('.barra-selecao');
  if (!selecionadas.size) { barra?.remove(); return; }
  if (!barra) { barra = document.createElement('div'); barra.className = 'barra-selecao'; document.body.appendChild(barra); }
  const sel = viagensPainel.filter(v => selecionadas.has(v.id));
  const totalKm = sel.reduce((s, v) => s + (v.km_rodado || 0), 0);
  const totalValor = sel.reduce((s, v) => s + (v.km_rodado || 0) * (v.valor_km_atual || 0), 0);
  const motoristas = new Set(sel.map(v => v.usuario_id)).size;
  barra.innerHTML = `<span><b>${sel.length}</b> viage${sel.length > 1 ? 'ns' : 'm'} · <b>${km(totalKm)} km</b>${totalValor ? ` · ≈ <b>${reais(totalValor)}</b>` : ''}${motoristas > 1 ? ` · ${motoristas} pessoas` : ''}</span>
    <button class="btn verde" id="btnGerar">Gerar fechamento</button>`;
  document.getElementById('btnGerar').onclick = gerarFechamento;
}

async function gerarFechamento() {
  const sel = viagensPainel.filter(v => selecionadas.has(v.id));
  let padrao = 0;
  try { padrao = (await api('/config')).empresa.custo_km || 0; } catch {}
  const porPessoa = {};
  sel.forEach(v => { (porPessoa[v.colaborador] ||= { n: 0, km: 0 }); porPessoa[v.colaborador].n++; porPessoa[v.colaborador].km += v.km_rodado || 0; });
  const linhas = Object.entries(porPessoa);
  const { fundo } = modal(`
    <h2>Gerar fechamento</h2>
    <p class="sub">Um fechamento para cada pessoa. O valor do km fica gravado no fechamento.</p>
    <label>Valor do km rodado (R$)</label>
    <input name="valor_km" id="vkFech" inputmode="decimal" required value="${padrao ? String(padrao).replace('.', ',') : ''}" placeholder="ex.: 1,20">
    <div class="dica">Vem preenchido com o valor padrão (menu "Valor do km"). Pode alterar só para este fechamento.</div>
    <div class="rolar" style="margin-top:12px"><table class="tabela"><thead><tr><th>Usuário</th><th class="num">Viagens</th><th class="num">Km</th><th class="num">Total</th></tr></thead>
    <tbody>${linhas.map(([n, d], i) => `<tr><td>${esc(n)}</td><td class="num">${d.n}</td><td class="num">${km(d.km)}</td><td class="num"><b data-tot="${i}">—</b></td></tr>`).join('')}</tbody></table></div>
    <div class="total" style="text-align:right;margin-top:10px">Total geral: <b id="totGeral">—</b></div>`,
    { botao: 'Confirmar fechamento', acao: async d => {
      const vk = numBR(d.valor_km);
      if (!(vk > 0)) throw new Error('Informe o valor do km rodado.');
      const r = await api('/fechamentos', { body: { viagens: [...selecionadas], valor_km: d.valor_km } });
      aviso(`Fechamento${r.fechamentos.length > 1 ? 's' : ''} nº ${r.fechamentos.map(f => f.numero).join(', ')} gerado${r.fechamentos.length > 1 ? 's' : ''}.`);
      selecionadas.clear(); atualizarBarra(); carregarViagensPainel();
    } });
  const campo = fundo.querySelector('#vkFech');
  const recalc = () => {
    const vk = numBR(campo.value);
    let geral = 0;
    linhas.forEach(([, d], i) => {
      const t = Number.isFinite(vk) ? Math.round(d.km * vk * 100) / 100 : NaN;
      fundo.querySelector(`[data-tot="${i}"]`).textContent = Number.isFinite(t) ? reais(t) : '—';
      if (Number.isFinite(t)) geral += t;
    });
    fundo.querySelector('#totGeral').textContent = Number.isFinite(vk) && vk > 0 ? reais(geral) : '—';
  };
  campo.oninput = recalc; recalc();
}

// ---------- fechamentos ----------
async function abaFechamentos() {
  const alvo = document.getElementById('conteudo');
  const motoristas = await listaMotoristas();
  alvo.innerHTML = `
  <div class="cartao">
    <div class="grade">
      <div><label>Status</label><select id="fsStatus">
        <option value="">Ativos (a pagar e pagos)</option><option value="fechado">Aguardando pagamento</option><option value="pago">Pagos</option><option value="cancelado">Cancelados</option></select></div>
      <div><label>Quem viajou</label><select id="fsUsuario"><option value="">Todos</option>
        ${motoristas.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}</select></div>
    </div>
  </div>
  <div id="listaFech"></div>`;
  document.getElementById('fsStatus').onchange = carregarFechamentos;
  document.getElementById('fsUsuario').onchange = carregarFechamentos;
  carregarFechamentos();
}

async function carregarFechamentos() {
  const lista = document.getElementById('listaFech');
  lista.innerHTML = '<div class="carregando">Carregando…</div>';
  let fs;
  try {
    const q = new URLSearchParams({ status: document.getElementById('fsStatus').value, usuario: document.getElementById('fsUsuario').value });
    fs = (await api('/fechamentos?' + q)).fechamentos;
  } catch (e) { lista.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  const aPagar = fs.filter(f => f.status === 'fechado').reduce((s, f) => s + f.total_valor, 0);
  const pago = fs.filter(f => f.status === 'pago').reduce((s, f) => s + f.total_valor, 0);
  lista.innerHTML = `
  <div class="cartao">
    <div class="resumo">
      <div><small>A pagar</small><b>${reais(aPagar)}</b></div>
      <div><small>Pago</small><b>${reais(pago)}</b></div>
      <div><small>Fechamentos</small><b>${fs.length}</b></div>
    </div>
    ${fs.length ? `<div class="rolar"><table class="tabela">
      <thead><tr><th>Nº</th><th>Usuário</th><th>Período</th><th class="num">Viagens</th><th class="num">Km</th><th class="num">Valor</th><th>Status</th><th></th></tr></thead>
      <tbody>${fs.map(f => `
        <tr>
          <td><b>${f.numero}</b></td>
          <td>${esc(f.colaborador)}</td>
          <td>${soData(f.periodo_ini)} a ${soData(f.periodo_fim)}</td>
          <td class="num">${f.qtd_viagens}</td>
          <td class="num">${km(f.total_km)}</td>
          <td class="num"><b>${reais(f.total_valor)}</b></td>
          <td>${selo(STATUS_FECH, f.status)}${f.pago_em ? `<br><small>${soData(f.pago_em)}</small>` : ''}</td>
          <td><div class="acoes">
            <button class="btn cinza peq" data-ver="${f.id}">Ver</button>
            ${pode.pagar() && f.status === 'fechado' ? `<button class="btn verde peq" data-pagar="${f.id}">Marcar pago</button>` : ''}
            ${pode.pagar() && f.status === 'pago' ? `<button class="btn cinza peq" data-desfazer="${f.id}">Desfazer pgto</button>` : ''}
            ${pode.fechar() && f.status === 'fechado' ? `<button class="btn cinza peq" data-cancelarf="${f.id}">Cancelar</button>` : ''}
          </div></td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Nenhum fechamento.</div>'}
  </div>`;
  const porId = id => fs.find(f => f.id === Number(id));
  lista.querySelectorAll('[data-ver]').forEach(b => b.onclick = () => verFechamento(b.dataset.ver));
  lista.querySelectorAll('[data-pagar]').forEach(b => b.onclick = () => {
    const f = porId(b.dataset.pagar);
    modal(`<h2>Marcar como pago</h2>
      <p class="sub">Fechamento nº ${f.numero} · ${esc(f.colaborador)} · <b>${reais(f.total_valor)}</b></p>
      <label>Data do pagamento</label><input type="date" name="pago_em" value="${agoraBrasilia().data}" required>`,
      { botao: 'Confirmar pagamento', acao: async d => { await api(`/fechamentos/${f.id}/pagar`, { body: d }); aviso('Pagamento registrado.'); carregarFechamentos(); } });
  });
  lista.querySelectorAll('[data-desfazer]').forEach(b => b.onclick = async () => {
    if (!confirm('Desfazer o pagamento deste fechamento?')) return;
    try { await api(`/fechamentos/${b.dataset.desfazer}/desfazer-pagamento`, { method: 'POST' }); aviso('Pagamento desfeito.'); carregarFechamentos(); }
    catch (e) { aviso(e.message, true); }
  });
  lista.querySelectorAll('[data-cancelarf]').forEach(b => b.onclick = async () => {
    if (!confirm('Cancelar este fechamento? As viagens voltam para "pagamento pendente".')) return;
    try { await api(`/fechamentos/${b.dataset.cancelarf}/cancelar`, { method: 'POST' }); aviso('Fechamento cancelado.'); carregarFechamentos(); }
    catch (e) { aviso(e.message, true); }
  });
}

async function verFechamento(id) {
  let d;
  try { d = await api(`/fechamentos/${id}`); } catch (e) { aviso(e.message, true); return; }
  const f = d.fechamento;
  const texto = `*LogKm · Fechamento nº ${f.numero}*\n${f.empresa}\nMotorista: ${f.colaborador}\nPeríodo: ${soData(f.periodo_ini)} a ${soData(f.periodo_fim)}\nViagens: ${f.qtd_viagens}\nKm rodados: ${km(f.total_km)}\nValor: ${reais(f.total_valor)}\nStatus: ${STATUS_FECH[f.status][0]}${f.pago_em ? ' em ' + soData(f.pago_em) : ''}`;
  const { fundo } = modal(`
    <div class="comprovante">
      <div class="cab">
        <div style="display:flex;gap:10px;align-items:center"><img src="/logo.svg" alt=""><div><h3>Fechamento nº ${f.numero}</h3><small>${esc(f.empresa)}</small></div></div>
        <div style="text-align:right">${selo(STATUS_FECH, f.status)}<br><small>Gerado em ${dataHora(f.criado_em)}${f.criado_por_nome ? ' por ' + esc(f.criado_por_nome) : ''}</small>
          ${f.pago_em ? `<br><small>Pago em ${soData(f.pago_em)}${f.pago_por_nome ? ' por ' + esc(f.pago_por_nome) : ''}</small>` : ''}</div>
      </div>
      <p><b>Quem viajou:</b> ${esc(f.colaborador)}${f.cargo ? ' · ' + esc(f.cargo) : ''}<br>
         <b>Período:</b> ${soData(f.periodo_ini)} a ${soData(f.periodo_fim)}</p>
      <div class="rolar"><table class="tabela">
        <thead><tr><th>Saída</th><th>Chegada</th><th>Veículo</th><th>Local</th><th class="num">Km ini.</th><th class="num">Km fim</th><th class="num">Km</th><th class="num">R$/km</th><th class="num">Valor</th></tr></thead>
        <tbody>${d.viagens.map(v => `<tr><td>${dataHora(v.inicio)}</td><td>${dataHora(v.fim)}</td><td>${esc(v.placa || '—')}</td><td>${esc(v.destino || '—')}${v.motivo ? `<br><small><b>${esc(v.motivo)}</b></small>` : ''}${v.observacao ? `<br><small>📝 ${esc(v.observacao)}</small>` : ''}</td>
          <td class="num">${km(v.km_inicial)}</td><td class="num">${km(v.km_final)}</td><td class="num">${km(v.km_rodado)}</td><td class="num">${reais(v.valor_km)}</td><td class="num">${reais(v.valor)}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="total">${f.qtd_viagens} viage${f.qtd_viagens > 1 ? 'ns' : 'm'} · <b>${km(f.total_km)} km</b> · Total <b>${reais(f.total_valor)}</b></div>
    </div>
    <div class="acoes nao-imprimir" style="margin-top:14px">
      <button type="button" class="btn" data-imprimir>🖨️ Imprimir / PDF</button>
      <button type="button" class="btn cinza" data-copiar>📋 Copiar para WhatsApp</button>
    </div>`, { largo: true, semBotoes: true });
  fundo.querySelector('[data-imprimir]').onclick = () => { document.body.classList.add('imprimindo'); window.print(); setTimeout(() => document.body.classList.remove('imprimindo'), 500); };
  fundo.querySelector('[data-copiar]').onclick = async () => {
    try { await navigator.clipboard.writeText(texto); aviso('Resumo copiado. É só colar no WhatsApp.'); }
    catch { prompt('Copie o texto:', texto); }
  };
}

// ---------- usuários ----------
async function abaUsuarios() {
  const alvo = document.getElementById('conteudo');
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';
  let dados;
  try { dados = await api('/usuarios'); } catch (e) { alvo.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  const gerencia = dados.podeGerenciar;
  const ativosMot = dados.usuarios.filter(u => u.perfil === 'colaborador' && u.ativo).length;
  const ativosGes = dados.usuarios.filter(u => u.perfil === 'gestor' && u.ativo).length;

  alvo.innerHTML = `
  ${gerencia.length ? `
  <form class="cartao" id="fNovo">
    <h2>${gerencia.length > 1 ? 'Novo usuário' : 'Novo prestador'}</h2>
    <p class="sub">Ele entra com este login e esta senha provisória e, no primeiro acesso, cria a própria senha.</p>
    <div class="grade">
      ${gerencia.length > 1 ? `<div><label>Perfil</label><select name="perfil" id="selPerfil">
        ${gerencia.map(p => `<option value="${p}">${PERFIS[p]}</option>`).join('')}</select></div>` : '<input type="hidden" name="perfil" value="colaborador">'}
      <div><label>Nome completo</label><input name="nome" required></div>
      <div><label>Login</label><input name="login" required autocapitalize="off" placeholder="ex.: joao.silva"></div>
      <div><label>Senha provisória</label><input name="senha" required minlength="6" autocomplete="off"></div>
      <div><label>Cargo / função (opcional)</label><input name="cargo"></div>
      <div><label>Telefone (opcional)</label><input name="telefone" inputmode="tel"></div>
      <div class="grade" style="grid-template-columns:110px 1fr">
        <div><label>UF</label><select name="uf" required>${opcoesUF('PR')}</select></div>
        <div><label>Cidade</label><input name="cidade" required placeholder="ex.: Ponta Grossa"></div>
      </div>
    </div>
    <button class="btn verde" type="submit" style="margin-top:16px">Cadastrar</button>
    <div class="erro-form"></div>
  </form>` : ''}

  <div class="cartao">
    <div class="linha-topo">
      <h2>Usuários</h2>
      <div class="contador"><b>${ativosMot}</b> de <b>${dados.limites.colaboradores}</b> prestadores ativos${eu.perfil !== 'gestor' ? ` · <b>${ativosGes}</b> de <b>${dados.limites.gestores}</b> gestores` : ''}</div>
    </div>
    ${dados.usuarios.length ? `<div class="rolar"><table class="tabela">
      <thead><tr><th>Nome</th><th>Login</th><th>Perfil</th><th>Cidade</th><th>Situação</th><th>Último acesso</th><th></th></tr></thead>
      <tbody>${dados.usuarios.map(c => `
        <tr class="${c.ativo ? '' : 'inativo'}">
          <td><b>${esc(c.nome)}</b>${c.cargo ? `<br><small>${esc(c.cargo)}</small>` : ''}${c.telefone ? `<br><small>${esc(c.telefone)}</small>` : ''}</td>
          <td>${esc(c.login)}</td>
          <td>${PERFIS[c.perfil]}</td>
          <td>${c.cidade ? `${esc(c.cidade)}/${esc(c.uf)}` : '—'}</td>
          <td>${c.excluido ? '<span class="selo off" style="background:#fde8e6;color:#c0392b">Excluído</span>' : c.ativo ? '<span class="selo ok">Ativo</span>' : '<span class="selo off">Inativo</span>'}
            ${c.personalizado ? '<br><span class="selo roxo">Permissões personalizadas</span>' : ''}
            ${c.ativo && c.trocar_senha ? '<br><span class="selo alerta">Senha provisória</span>' : ''}
            ${c.em_viagem ? '<br><span class="selo info">Em viagem</span>' : ''}
            ${c.pendentes ? `<br><small>${c.pendentes} pendente${c.pendentes > 1 ? 's' : ''}</small>` : ''}</td>
          <td>${c.ultimo_acesso ? dataHora(c.ultimo_acesso) : 'Nunca entrou'}</td>
          <td>${!c.excluido && gerencia.includes(c.perfil) ? `<div class="acoes">
            ${dados.podePermissoes && c.perfil !== 'master' ? `<button class="btn peq" data-perm="${c.id}">Editar permissões</button>` : ''}
            <button class="btn cinza peq" data-editar="${c.id}">Editar</button>
            <button class="btn cinza peq" data-senha="${c.id}">Nova senha</button>
            ${c.id !== eu.id ? `<button class="btn ${c.ativo ? 'cinza' : 'verde'} peq" data-ativo="${c.id}" data-valor="${c.ativo ? 0 : 1}">${c.ativo ? 'Desativar' : 'Ativar'}</button>
            <button class="btn vermelho peq" data-excluir="${c.id}">Excluir</button>` : ''}
          </div>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Ninguém cadastrado ainda.</div>'}
  </div>`;

  const f = document.getElementById('fNovo');
  if (f) {
    f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
      await api('/usuarios', { body: d });
      aviso(`${d.nome} cadastrado. Passe o login "${d.login}" e a senha provisória para ele.`);
      abaUsuarios();
    }); };
  }
  const porId = id => dados.usuarios.find(c => c.id === Number(id));
  alvo.querySelectorAll('[data-ativo]').forEach(b => b.onclick = async () => {
    const c = porId(b.dataset.ativo), ativar = b.dataset.valor === '1';
    if (!ativar && !confirm(`Desativar ${c.nome}? Ele não vai conseguir mais entrar no sistema.`)) return;
    try { await api(`/usuarios/${c.id}`, { method: 'PUT', body: { ativo: ativar } }); aviso(ativar ? 'Ativado.' : 'Desativado.'); abaUsuarios(); }
    catch (e) { aviso(e.message, true); }
  });
  alvo.querySelectorAll('[data-perm]').forEach(b => b.onclick = () => {
    const c = porId(b.dataset.perm);
    const cat = dados.catalogo, padrao = dados.padroes[c.perfil];
    const { fundo } = modal(`<h2>Permissões de ${esc(c.nome)}</h2>
      <p class="sub">Perfil <b>${PERFIS[c.perfil]}</b>. Marque o que esta pessoa pode fazer. O que estiver diferente do padrão do perfil fica marcado como <i>personalizado</i>.</p>
      <div class="lista-perm">${Object.entries(cat).map(([k, t]) => `
        <label class="perm"><input type="checkbox" name="${k}" ${c.permissoes[k] ? 'checked' : ''}>
          <span>${esc(t)}${padrao[k] ? ' <small>(padrão do perfil)</small>' : ''}</span></label>`).join('')}
      </div>
      <button type="button" class="btn cinza peq" data-padrao style="margin-top:10px">Voltar ao padrão do perfil</button>`,
      { botao: 'Salvar permissões', acao: async () => {
        const perms = {};
        fundo.querySelectorAll('.perm input').forEach(i => perms[i.name] = i.checked);
        await api(`/usuarios/${c.id}/permissoes`, { method: 'PUT', body: { permissoes: perms } });
        aviso('Permissões salvas. Valem no próximo acesso dessa pessoa.'); abaUsuarios();
      } });
    fundo.querySelector('[data-padrao]').onclick = () => fundo.querySelectorAll('.perm input').forEach(i => i.checked = !!padrao[i.name]);
  });
  alvo.querySelectorAll('[data-excluir]').forEach(b => b.onclick = async () => {
    const c = porId(b.dataset.excluir);
    if (!confirm(`Excluir ${c.nome} (${c.login})?\n\nEle some da lista e não consegue mais entrar. O histórico de viagens e os fechamentos ficam guardados.`)) return;
    try { await api(`/usuarios/${c.id}`, { method: 'DELETE' }); aviso('Usuário excluído.'); abaUsuarios(); }
    catch (e) { aviso(e.message, true); }
  });
  alvo.querySelectorAll('[data-senha]').forEach(b => b.onclick = () => {
    const c = porId(b.dataset.senha);
    modal(`<h2>Nova senha provisória</h2>
      <p class="sub">${esc(c.nome)} (${esc(c.login)}) vai criar uma senha nova no próximo acesso.</p>
      <label>Senha provisória</label><input name="senha" required minlength="6" autocomplete="off">`,
      { acao: async d => { await api(`/usuarios/${c.id}/senha`, { body: d }); aviso('Senha redefinida.'); } });
  });
  alvo.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => {
    const c = porId(b.dataset.editar);
    modal(`<h2>Editar ${PERFIS[c.perfil].toLowerCase()}</h2>
      <p class="sub">Login: <b>${esc(c.login)}</b> (não muda)</p>
      ${pode.mudarPerfil() && c.id !== eu.id ? `<label>Perfil</label><select name="perfil">${gerencia.map(p => `<option value="${p}" ${p === c.perfil ? 'selected' : ''}>${PERFIS[p]}</option>`).join('')}</select>` : ''}
      <label>Nome completo</label><input name="nome" required value="${esc(c.nome)}">
      <label>Cargo / função</label><input name="cargo" value="${esc(c.cargo || '')}">
      <label>Telefone</label><input name="telefone" value="${esc(c.telefone || '')}">
      <div class="grade" style="grid-template-columns:110px 1fr">
        <div><label>UF</label><select name="uf" required>${opcoesUF(c.uf)}</select></div>
        <div><label>Cidade</label><input name="cidade" required value="${esc(c.cidade || '')}"></div>
      </div>`,
      { acao: async d => { await api(`/usuarios/${c.id}`, { method: 'PUT', body: d }); aviso('Dados salvos.'); if (c.id === eu.id) { eu.uf = d.uf; eu.cidade = d.cidade; } abaUsuarios(); } });
  });
}

// ---------- valor do km ----------
async function abaValorKm() {
  const alvo = document.getElementById('conteudo');
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';
  let e;
  try { e = (await api('/config')).empresa; } catch (err) { alvo.innerHTML = `<div class="vazio">${esc(err.message)}</div>`; return; }
  alvo.innerHTML = `
  <form class="cartao medio" id="fVk">
    <h2>Definir valor do km rodado</h2>
    <p class="sub">Valor padrão usado nos fechamentos de ${esc(e.nome)}. Na hora de cada fechamento ainda dá para alterar. Fechamentos já gerados não mudam.</p>
    <label>Valor do km rodado (R$)</label>
    <input name="valor_km" inputmode="decimal" required value="${e.custo_km ? String(e.custo_km).replace('.', ',') : ''}" placeholder="ex.: 1,20" style="font-size:24px;font-weight:800">
    <div class="calc-km" id="exVk"></div>
    <button class="btn verde cheio" type="submit">Salvar valor</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fVk'), campo = f.querySelector('[name=valor_km]');
  const ex = () => { const v = numBR(campo.value); document.getElementById('exVk').innerHTML = v > 0 ? `<small>Exemplo: viagem de 100 km</small><b>${reais(v * 100)}</b>` : '<small>Informe o valor</small>'; };
  campo.oninput = ex; ex();
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => { await api('/config', { method: 'PUT', body: d }); aviso('Valor do km salvo.'); }); };
}

// ---------- motivos ----------
async function abaMotivos() {
  const alvo = document.getElementById('conteudo');
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';
  let ms;
  try { ms = (await api('/motivos?todos=1')).motivos; } catch (err) { alvo.innerHTML = `<div class="vazio">${esc(err.message)}</div>`; return; }
  alvo.innerHTML = `
  <form class="cartao" id="fMot">
    <h2>Novo motivo</h2>
    <div class="grade">
      <div><label>Nome do motivo</label><input name="nome" required maxlength="60" placeholder="ex.: MANUTENÇÃO DE EQUIPAMENTOS"></div>
      <div><label>Observação</label><select name="exige_obs"><option value="">Opcional</option><option value="1">Obrigatória (mín. 5 caracteres)</option></select></div>
    </div>
    <button class="btn verde" type="submit" style="margin-top:14px">Adicionar motivo</button>
    <div class="erro-form"></div>
  </form>
  <div class="cartao">
    <h2>Motivos de viagem</h2>
    <p class="sub">Os motivos inativos não aparecem para quem vai iniciar uma viagem, mas continuam nas viagens antigas.</p>
    <div class="rolar"><table class="tabela">
      <thead><tr><th>Motivo</th><th>Observação</th><th>Situação</th><th></th></tr></thead>
      <tbody>${ms.map(m => `<tr class="${m.ativo ? '' : 'inativo'}">
        <td><b>${esc(m.nome)}</b></td>
        <td>${m.exige_obs ? '<span class="selo alerta">Obrigatória</span>' : 'Opcional'}</td>
        <td>${m.ativo ? '<span class="selo ok">Ativo</span>' : '<span class="selo off">Inativo</span>'}</td>
        <td><div class="acoes">
          <button class="btn cinza peq" data-editar="${m.id}">Editar</button>
          <button class="btn ${m.ativo ? 'vermelho' : 'verde'} peq" data-ativo="${m.id}" data-valor="${m.ativo ? 0 : 1}">${m.ativo ? 'Desativar' : 'Ativar'}</button>
        </div></td></tr>`).join('')}</tbody></table></div>
  </div>`;
  const f = document.getElementById('fMot');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => { await api('/motivos', { body: { nome: d.nome, exige_obs: !!d.exige_obs } }); aviso('Motivo adicionado.'); abaMotivos(); }); };
  alvo.querySelectorAll('[data-ativo]').forEach(b => b.onclick = async () => {
    try { await api(`/motivos/${b.dataset.ativo}`, { method: 'PUT', body: { ativo: b.dataset.valor === '1' } }); abaMotivos(); }
    catch (e) { aviso(e.message, true); }
  });
  alvo.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => {
    const m = ms.find(x => x.id === Number(b.dataset.editar));
    modal(`<h2>Editar motivo</h2>
      <label>Nome</label><input name="nome" required maxlength="60" value="${esc(m.nome)}">
      <label>Observação</label><select name="exige_obs"><option value="">Opcional</option><option value="1" ${m.exige_obs ? 'selected' : ''}>Obrigatória (mín. 5 caracteres)</option></select>`,
      { acao: async d => { await api(`/motivos/${m.id}`, { method: 'PUT', body: { nome: d.nome, exige_obs: !!d.exige_obs } }); aviso('Motivo salvo.'); abaMotivos(); } });
  });
}

// ---------- empresas (ADM) ----------
async function abaEmpresas() {
  const alvo = document.getElementById('conteudo');
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';
  let dados;
  try { dados = await api('/empresas'); } catch (e) { alvo.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  const opPlano = sel => ['basico', 'pro', 'ultimate'].map(p => `<option value="${p}" ${p === sel ? 'selected' : ''}>${{ basico: 'Básico', pro: 'Pro', ultimate: 'Ultimate' }[p]}</option>`).join('');
  alvo.innerHTML = `
  <form class="cartao" id="fEmp">
    <h2>Nova empresa</h2>
    <div class="grade">
      <div><label>Nome</label><input name="nome" required></div>
      <div><label>Plano</label><select name="plano">${opPlano('basico')}</select></div>
    </div>
    <button class="btn verde" type="submit" style="margin-top:14px">Cadastrar empresa</button>
    <div class="erro-form"></div>
  </form>
  <div class="cartao">
    <h2>Empresas</h2>
    <div class="rolar"><table class="tabela">
      <thead><tr><th>Empresa</th><th>Plano</th><th class="num">Gestores</th><th class="num">Motoristas</th><th class="num">Viagens</th><th>Desde</th><th></th></tr></thead>
      <tbody>${dados.empresas.map(e => `<tr>
        <td><b>${esc(e.nome)}</b></td><td>${esc(e.plano)}</td>
        <td class="num">${e.gestores}</td><td class="num">${e.colaboradores}</td><td class="num">${e.viagens}</td>
        <td>${soData(e.criado_em)}</td>
        <td><div class="acoes"><button class="btn cinza peq" data-abrir="${e.id}">Abrir</button><button class="btn cinza peq" data-editar="${e.id}">Editar</button></div></td>
      </tr>`).join('')}</tbody></table></div>
  </div>`;
  const f = document.getElementById('fEmp');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    const r = await api('/empresas', { body: d });
    empresaSel = r.id; try { localStorage.setItem('logkm:empresa', r.id); } catch {}
    await prepararSeletorEmpresa();
    aviso('Empresa cadastrada. Agora cadastre o gestor dela em Usuários.');
    abaPainel = 'usuarios'; telaPainel();
  }); };
  alvo.querySelectorAll('[data-abrir]').forEach(b => b.onclick = () => {
    empresaSel = Number(b.dataset.abrir); try { localStorage.setItem('logkm:empresa', empresaSel); } catch {}
    document.getElementById('seletorEmpresa').value = empresaSel;
    abaPainel = 'viagens'; telaPainel();
  });
  alvo.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => {
    const e = dados.empresas.find(x => x.id === Number(b.dataset.editar));
    modal(`<h2>Editar empresa</h2>
      <label>Nome</label><input name="nome" required value="${esc(e.nome)}">
      <label>Plano</label><select name="plano">${opPlano(e.plano)}</select>`,
      { acao: async d => { await api(`/empresas/${e.id}`, { method: 'PUT', body: d }); await prepararSeletorEmpresa(); aviso('Empresa salva.'); abaEmpresas(); } });
  });
}

function abaConta() {
  document.getElementById('conteudo').innerHTML = `
  <div class="cartao">
    <h2>${esc(eu.nome)}</h2>
    <p class="sub">${PERFIS[eu.perfil]} · login <b>${esc(eu.login)}</b>${eu.empresa ? ' · ' + esc(eu.empresa) : ''}${eu.cidade ? ` · ${esc(eu.cidade)}/${esc(eu.uf)}` : ''}</p>
    <button class="btn cinza" onclick="telaTrocarSenha(false)">Trocar minha senha</button>
  </div>`;
}

iniciar();
