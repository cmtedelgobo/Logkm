// LogKm - front-end
const app = document.getElementById('app');
let eu = null;

const DESTINOS = { proprio: 'LogKm', agrovelix: 'AgroVelix', logbio: 'LogBio+' };

// ---------- utilidades ----------
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function km(v) {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}
function dataHora(s) {
  if (!s) return '—';
  const d = new Date(s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function mesAtual() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function aviso(msg, erro = false) {
  const a = document.getElementById('aviso');
  a.textContent = msg;
  a.className = 'aviso' + (erro ? ' erro' : '');
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => a.classList.add('oculto'), 3500);
}

async function api(caminho, opcoes = {}) {
  const r = await fetch('/api' + caminho, {
    method: opcoes.method || (opcoes.body ? 'POST' : 'GET'),
    headers: opcoes.body ? { 'content-type': 'application/json' } : {},
    body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
    credentials: 'same-origin',
  });
  let dados = {};
  try { dados = await r.json(); } catch {}
  if (r.status === 401 && caminho !== '/login' && caminho !== '/senha') { iniciar(); throw new Error(dados.erro || 'Sessão expirada.'); }
  if (!r.ok) throw new Error(dados.erro || 'Erro ao comunicar com o servidor.');
  return dados;
}

// envia um formulário, travando o botão e mostrando o erro
async function enviarForm(form, acao) {
  const btn = form.querySelector('button[type=submit]');
  const erro = form.querySelector('.erro-form');
  if (erro) erro.textContent = '';
  btn.disabled = true;
  try { await acao(Object.fromEntries(new FormData(form))); }
  catch (e) { if (erro) erro.textContent = e.message; else aviso(e.message, true); }
  finally { btn.disabled = false; }
}

function pegarGPS() {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve({ erro: 'Este aparelho não tem GPS disponível.' });
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precisao: Math.round(p.coords.accuracy) }),
      e => resolve({ erro: e.code === 1 ? 'Permissão de localização negada.' : 'Não foi possível obter a localização.' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

// ---------- início ----------
async function iniciar() {
  document.getElementById('topoUsuario').classList.add('oculto');
  try {
    const { usuario } = await api('/me');
    eu = usuario;
    if (!eu) {
      const { configurado } = await api('/status');
      return configurado ? telaLogin() : telaSetup();
    }
    document.getElementById('topoNome').textContent = `${eu.nome} · ${eu.empresa}`;
    document.getElementById('topoUsuario').classList.remove('oculto');
    if (eu.trocar_senha) return telaTrocarSenha(true);
    return eu.perfil === 'gestor' ? telaGestor() : telaColaborador();
  } catch (e) {
    app.innerHTML = `<div class="cartao estreito"><h2>Não foi possível abrir</h2><p class="sub">${esc(e.message)}</p>
      <button class="btn" onclick="iniciar()">Tentar de novo</button></div>`;
  }
}

document.getElementById('btnSair').onclick = async () => {
  try { await api('/logout', { method: 'POST' }); } catch {}
  eu = null; iniciar();
};

// ---------- primeiro acesso ----------
function telaSetup() {
  app.innerHTML = `
  <form class="cartao estreito" id="fSetup">
    <h2>Primeiro acesso</h2>
    <p class="sub">Cadastre a empresa e o gestor responsável. Depois o gestor cadastra os colaboradores.</p>
    <label>Nome da empresa</label><input name="empresa" required>
    <label>Plano</label>
    <select name="plano">
      <option value="basico">Básico · 1 gestor + 5 colaboradores</option>
      <option value="pro">Pro · 2 gestores + 15 colaboradores</option>
      <option value="ultimate">Ultimate · 5 gestores + 100 colaboradores</option>
    </select>
    <label>Seu nome (gestor)</label><input name="nome" required>
    <label>Login</label><input name="login" required autocapitalize="off" autocomplete="username" placeholder="ex.: eric.gestor">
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

// ---------- login ----------
function telaLogin() {
  app.innerHTML = `
  <form class="cartao estreito" id="fLogin">
    <h2>Entrar</h2>
    <p class="sub">Use o login e a senha fornecidos pelo seu gestor.</p>
    <label>Login</label><input name="login" required autocapitalize="off" autocomplete="username">
    <label>Senha</label><input name="senha" type="password" required autocomplete="current-password">
    <button class="btn cheio" type="submit">Entrar</button>
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fLogin');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => { await api('/login', { body: d }); iniciar(); }); };
}

// ---------- trocar senha ----------
function telaTrocarSenha(obrigatorio) {
  app.innerHTML = `
  <form class="cartao estreito" id="fSenha">
    <h2>${obrigatorio ? 'Crie a sua senha' : 'Trocar senha'}</h2>
    <p class="sub">${obrigatorio ? 'Por segurança, troque a senha provisória que o gestor te passou.' : ''}</p>
    <label>Senha atual${obrigatorio ? ' (provisória)' : ''}</label><input name="atual" type="password" required autocomplete="current-password">
    <label>Nova senha</label><input name="nova" type="password" required minlength="6" autocomplete="new-password">
    <label>Repita a nova senha</label><input name="nova2" type="password" required minlength="6" autocomplete="new-password">
    <button class="btn cheio" type="submit">Salvar senha</button>
    ${obrigatorio ? '' : '<button class="btn cinza cheio" type="button" onclick="iniciar()">Cancelar</button>'}
    <div class="erro-form"></div>
  </form>`;
  const f = document.getElementById('fSenha');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    if (d.nova !== d.nova2) throw new Error('As senhas não conferem.');
    await api('/senha', { body: d }); aviso('Senha alterada.'); iniciar();
  }); };
}

// =====================================================
// GESTOR
// =====================================================
let abaGestor = 'colaboradores';

function telaGestor() {
  app.innerHTML = `
  <div class="abas">
    <button class="aba" data-aba="colaboradores">Colaboradores</button>
    <button class="aba" data-aba="viagens">Viagens</button>
    <button class="aba" data-aba="conta">Minha conta</button>
  </div>
  <div id="conteudo"></div>`;
  app.querySelectorAll('.aba').forEach(b => b.onclick = () => { abaGestor = b.dataset.aba; mostrarAba(); });
  mostrarAba();
}

function mostrarAba() {
  app.querySelectorAll('.aba').forEach(b => b.classList.toggle('ativa', b.dataset.aba === abaGestor));
  if (abaGestor === 'colaboradores') return abaColaboradores();
  if (abaGestor === 'viagens') return abaViagens();
  return abaConta();
}

async function abaColaboradores() {
  const alvo = document.getElementById('conteudo');
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';
  let dados;
  try { dados = await api('/colaboradores'); } catch (e) { alvo.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
  const ativos = dados.colaboradores.filter(c => c.ativo).length;

  alvo.innerHTML = `
  <form class="cartao" id="fNovo">
    <h2>Novo colaborador</h2>
    <p class="sub">O colaborador entra com este login e esta senha provisória e, no primeiro acesso, cria a própria senha.</p>
    <div class="grade">
      <div><label>Nome completo</label><input name="nome" required></div>
      <div><label>Login</label><input name="login" required autocapitalize="off" placeholder="ex.: joao.silva"></div>
      <div><label>Senha provisória</label><input name="senha" required minlength="6" autocomplete="off"></div>
      <div><label>Cargo / função (opcional)</label><input name="cargo" placeholder="ex.: Motorista"></div>
      <div><label>Telefone (opcional)</label><input name="telefone" inputmode="tel"></div>
    </div>
    <button class="btn verde" type="submit" style="margin-top:16px">Cadastrar colaborador</button>
    <div class="erro-form"></div>
  </form>

  <div class="cartao">
    <div class="linha-topo">
      <h2>Colaboradores</h2>
      <div class="contador"><b>${ativos}</b> de <b>${dados.limite}</b> ativos no plano</div>
    </div>
    ${dados.colaboradores.length ? `
    <div class="rolar"><table class="tabela">
      <thead><tr><th>Nome</th><th>Login</th><th>Cargo</th><th>Situação</th><th>Último acesso</th><th></th></tr></thead>
      <tbody>${dados.colaboradores.map(c => `
        <tr class="${c.ativo ? '' : 'inativo'}">
          <td><b>${esc(c.nome)}</b>${c.telefone ? `<br><small>${esc(c.telefone)}</small>` : ''}</td>
          <td>${esc(c.login)}</td>
          <td>${esc(c.cargo || '—')}</td>
          <td>${c.ativo ? '<span class="selo ok">Ativo</span>' : '<span class="selo off">Inativo</span>'}
              ${c.ativo && c.trocar_senha ? '<br><span class="selo alerta">Senha provisória</span>' : ''}
              ${c.viagem_aberta ? '<br><span class="selo info">Em viagem</span>' : ''}</td>
          <td>${c.ultimo_acesso ? dataHora(c.ultimo_acesso) : 'Nunca entrou'}</td>
          <td><div class="acoes">
            <button class="btn cinza peq" data-editar="${c.id}">Editar</button>
            <button class="btn cinza peq" data-senha="${c.id}">Nova senha</button>
            <button class="btn ${c.ativo ? 'vermelho' : 'verde'} peq" data-ativo="${c.id}" data-valor="${c.ativo ? 0 : 1}">${c.ativo ? 'Desativar' : 'Ativar'}</button>
          </div></td>
        </tr>`).join('')}
      </tbody></table></div>` : '<div class="vazio">Nenhum colaborador cadastrado ainda.</div>'}
  </div>`;

  const f = document.getElementById('fNovo');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    await api('/colaboradores', { body: d });
    aviso(`${d.nome} cadastrado. Passe o login "${d.login}" e a senha provisória para ele.`);
    abaColaboradores();
  }); };

  const porId = id => dados.colaboradores.find(c => c.id === Number(id));

  alvo.querySelectorAll('[data-ativo]').forEach(b => b.onclick = async () => {
    const c = porId(b.dataset.ativo);
    const ativar = b.dataset.valor === '1';
    if (!ativar && !confirmar(`Desativar ${c.nome}? Ele não vai conseguir mais entrar no sistema.`)) return;
    try { await api(`/colaboradores/${c.id}`, { method: 'PUT', body: { ativo: ativar } }); aviso(ativar ? 'Colaborador ativado.' : 'Colaborador desativado.'); abaColaboradores(); }
    catch (e) { aviso(e.message, true); }
  });

  alvo.querySelectorAll('[data-senha]').forEach(b => b.onclick = () => {
    const c = porId(b.dataset.senha);
    modal(`
      <h2>Nova senha provisória</h2>
      <p class="sub">${esc(c.nome)} (${esc(c.login)}) vai ter que criar uma senha nova no próximo acesso.</p>
      <label>Senha provisória</label><input name="senha" required minlength="6" autocomplete="off">`,
      'Salvar', async d => { await api(`/colaboradores/${c.id}/senha`, { body: d }); aviso('Senha redefinida.'); });
  });

  alvo.querySelectorAll('[data-editar]').forEach(b => b.onclick = () => {
    const c = porId(b.dataset.editar);
    modal(`
      <h2>Editar colaborador</h2>
      <p class="sub">Login: <b>${esc(c.login)}</b> (o login não muda)</p>
      <label>Nome completo</label><input name="nome" required value="${esc(c.nome)}">
      <label>Cargo / função</label><input name="cargo" value="${esc(c.cargo || '')}">
      <label>Telefone</label><input name="telefone" value="${esc(c.telefone || '')}">`,
      'Salvar', async d => { await api(`/colaboradores/${c.id}`, { method: 'PUT', body: d }); aviso('Dados salvos.'); abaColaboradores(); });
  });
}

function confirmar(msg) { return window.confirm(msg); }

function modal(html, textoBotao, acao) {
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `<form class="cartao">${html}
    <button class="btn cheio" type="submit">${esc(textoBotao)}</button>
    <button class="btn cinza cheio" type="button" data-fechar>Cancelar</button>
    <div class="erro-form"></div></form>`;
  document.body.appendChild(fundo);
  const f = fundo.querySelector('form');
  const fechar = () => fundo.remove();
  fundo.querySelector('[data-fechar]').onclick = fechar;
  fundo.onclick = ev => { if (ev.target === fundo) fechar(); };
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => { await acao(d); fechar(); }); };
  f.querySelector('input')?.focus();
}

async function abaViagens() {
  const alvo = document.getElementById('conteudo');
  let colab = [];
  try { colab = (await api('/colaboradores')).colaboradores; } catch {}
  alvo.innerHTML = `
  <div class="cartao">
    <div class="grade">
      <div><label>Colaborador</label>
        <select id="filtroUsuario"><option value="">Todos</option>
          ${colab.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}
        </select></div>
      <div><label>Mês</label><input type="month" id="filtroMes" value="${mesAtual()}"></div>
    </div>
  </div>
  <div id="listaViagens"></div>`;
  const carregar = async () => {
    const lista = document.getElementById('listaViagens');
    lista.innerHTML = '<div class="carregando">Carregando…</div>';
    const u = document.getElementById('filtroUsuario').value;
    const mes = document.getElementById('filtroMes').value;
    try {
      const { viagens } = await api(`/viagens?mes=${encodeURIComponent(mes)}${u ? '&usuario=' + u : ''}`);
      const fechadas = viagens.filter(v => v.status === 'fechada');
      const total = fechadas.reduce((s, v) => s + (v.km_rodado || 0), 0);
      lista.innerHTML = `
      <div class="cartao">
        <div class="resumo">
          <div><small>Km rodados</small><b>${km(total)}</b></div>
          <div><small>Viagens fechadas</small><b>${fechadas.length}</b></div>
          <div><small>Em aberto</small><b>${viagens.length - fechadas.length}</b></div>
        </div>
        ${viagens.length ? tabelaViagens(viagens, true) : '<div class="vazio">Nenhuma viagem neste período.</div>'}
      </div>`;
    } catch (e) { lista.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
  };
  document.getElementById('filtroUsuario').onchange = carregar;
  document.getElementById('filtroMes').onchange = carregar;
  carregar();
}

function linkMapa(lat, lng) {
  if (lat == null || lng == null) return '<span class="selo alerta">sem GPS</span>';
  return `<a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}" target="_blank" rel="noopener">mapa</a>`;
}

function tabelaViagens(viagens, mostrarNome) {
  return `<div class="rolar"><table class="tabela">
    <thead><tr>${mostrarNome ? '<th>Colaborador</th>' : ''}<th>Saída</th><th>Chegada</th><th>Km inicial</th><th>Km final</th><th>Rodado</th><th>Sistema</th><th>Finalidade</th><th>GPS</th></tr></thead>
    <tbody>${viagens.map(v => `
      <tr>
        ${mostrarNome ? `<td><b>${esc(v.colaborador)}</b></td>` : ''}
        <td>${dataHora(v.aberta_em)}</td>
        <td>${v.status === 'aberta' ? '<span class="selo info">Em viagem</span>' : dataHora(v.fechada_em)}</td>
        <td>${km(v.km_inicial)}</td>
        <td>${km(v.km_final)}</td>
        <td><b>${km(v.km_rodado)}</b></td>
        <td>${esc(DESTINOS[v.destino] || v.destino)}</td>
        <td>${esc(v.finalidade || '')}</td>
        <td>${linkMapa(v.lat_ini, v.lng_ini)}${v.status === 'fechada' ? ' → ' + linkMapa(v.lat_fim, v.lng_fim) : ''}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
}

function abaConta() {
  document.getElementById('conteudo').innerHTML = `
  <div class="cartao">
    <h2>${esc(eu.nome)}</h2>
    <p class="sub">Gestor · login <b>${esc(eu.login)}</b> · ${esc(eu.empresa)} · plano ${esc(eu.plano)} (até ${eu.limite} colaboradores)</p>
    <button class="btn cinza" onclick="telaTrocarSenha(false)">Trocar minha senha</button>
  </div>`;
}

// =====================================================
// COLABORADOR
// =====================================================
async function telaColaborador() {
  app.innerHTML = '<div class="carregando">Carregando…</div>';
  let aberta, viagens;
  try {
    [{ viagem: aberta }, { viagens }] = await Promise.all([api('/viagens/aberta'), api('/viagens')]);
  } catch (e) { app.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }

  const formulario = aberta ? `
    <form class="cartao viagem-aberta" id="fViagem">
      <h2>Viagem em andamento</h2>
      <p class="sub">Saída ${dataHora(aberta.aberta_em)} · ${esc(DESTINOS[aberta.destino])} · ${esc(aberta.finalidade)}</p>
      <small>Km inicial</small><div class="km-grande">${km(aberta.km_inicial)}</div>
      <label>Km final no painel</label>
      <input name="km" inputmode="decimal" required placeholder="ex.: ${Math.round(aberta.km_inicial) + 50}">
      <div class="gps" id="gps">A localização será registrada ao fechar.</div>
      <button class="btn vermelho cheio" type="submit">Fechar viagem</button>
      <div class="erro-form"></div>
    </form>` : `
    <form class="cartao" id="fViagem">
      <h2>Abrir viagem</h2>
      <p class="sub">Confira o km no painel do veículo antes de sair.</p>
      <label>Km inicial no painel</label>
      <input name="km" inputmode="decimal" required>
      <label>Sistema / serviço</label>
      <select name="destino">
        <option value="proprio">LogKm (uso geral)</option>
        <option value="agrovelix">AgroVelix</option>
        <option value="logbio">LogBio+</option>
      </select>
      <label>Finalidade da viagem</label>
      <textarea name="finalidade" rows="2" required placeholder="ex.: visita ao cliente X, entrega em Y"></textarea>
      <div class="gps" id="gps">A localização será registrada ao abrir.</div>
      <button class="btn verde cheio" type="submit">Abrir viagem</button>
      <div class="erro-form"></div>
    </form>`;

  app.innerHTML = `
    ${formulario}
    <div class="cartao">
      <div class="linha-topo"><h2>Minhas últimas viagens</h2>
        <button class="btn-link" style="color:var(--azul2)" onclick="telaTrocarSenha(false)">Trocar senha</button></div>
      ${viagens.length ? tabelaViagens(viagens, false) : '<div class="vazio">Você ainda não tem viagens.</div>'}
    </div>`;

  const f = document.getElementById('fViagem');
  f.onsubmit = ev => { ev.preventDefault(); enviarForm(f, async d => {
    const gpsEl = document.getElementById('gps');
    gpsEl.className = 'gps'; gpsEl.textContent = 'Obtendo localização…';
    const g = await pegarGPS();
    if (g.erro) {
      gpsEl.className = 'gps erro'; gpsEl.textContent = g.erro;
      if (!confirmar(g.erro + '\n\nContinuar sem localização? O gestor vai ver a viagem marcada como "sem GPS".')) return;
    } else {
      gpsEl.className = 'gps ok'; gpsEl.textContent = `Localização registrada (precisão ~${g.precisao} m).`;
    }
    if (aberta) {
      await api(`/viagens/${aberta.id}/fechar`, { body: { km_final: d.km, lat: g.lat, lng: g.lng } });
      aviso('Viagem fechada.');
    } else {
      await api('/viagens/abrir', { body: { km_inicial: d.km, destino: d.destino, finalidade: d.finalidade, lat: g.lat, lng: g.lng } });
      aviso('Viagem aberta. Boa viagem!');
    }
    telaColaborador();
  }); };
}

iniciar();
