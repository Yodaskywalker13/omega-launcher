const $ = (sel) => document.querySelector(sel);

const state = {
  library: null,
  tab: 'jogar',
  logs: [],
  mods: { instanceId: null, query: '', hits: [], provider: 'modrinth', loading: false },
  auth: { status: 'offline', profile: null },
  google: { status: 'offline', profile: null },
  login: {
    microsoft: { status: 'idle', code: null, uri: null, error: null },
    google: { status: 'idle', code: null, uri: null, error: null },
  },
  profile: null,
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function fmtBytes(n) {
  if (!n) return '0 B';
  if (n > 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n > 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

function fmtNum(n) {
  if (!n) return '0';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

function toast(msg, kind = 'ok') {
  const el = $('#toast');
  el.textContent = msg;
  el.dataset.kind = kind;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 3600);
}

const TAB_TITLES = {
  jogar: 'JOGAR · SESSÕES JAVA E BEDROCK',
  mods: 'MODS · CATÁLOGO POR LOADER',
  contas: 'CONTAS · PERFIL DO JOGADOR',
  instalar: 'INSTALAR · VERSÕES DO MINECRAFT',
  logs: 'LOGS · LAUNCHER E JOGO',
};

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${tab}`));
  $('#topbar-title').textContent = TAB_TITLES[tab] || '';
  if (tab === 'logs') loadLogs();
  if (tab === 'mods') renderMods();
  if (tab === 'instalar') ensureVersions();
  if (tab === 'contas') { loadProfile(); loadAccountConfig(); }
}

/* ---------------- biblioteca ---------------- */

const javaInstances = () => (state.library?.instances || []).filter((i) => i.edition === 'Java');
const findItem = (id) => (state.library?.instances || []).find((i) => i.id === id) || null;

function loaderTag(it) {
  if (!it.loader || it.loader === 'vanilla') return '<span class="tag">VANILLA</span>';
  return `<span class="tag">${esc(it.loader.toUpperCase())}${it.loaderVersion ? ` ${esc(it.loaderVersion)}` : ''}</span>`;
}

function javaRow(it) {
  const source = it.source === 'prism' ? 'PRISM' : 'OMEGA';
  return `<div class="inst-row">
    <div class="inst-badge">${source}</div>
    <div class="inst-main">
      <strong>${esc(it.name)}</strong>
      <span>${esc(it.subtitle || '')}</span>
      <div class="tag-row">${loaderTag(it)}${it.needsInstall ? '<span class="tag">INSTALA AO JOGAR</span>' : ''}</div>
    </div>
    <div class="inst-actions">
      ${it.source === 'prism' ? `<button class="btn ghost small" data-action="adopt" data-id="${esc(it.id)}">Adotar</button>` : ''}
      <button class="btn ghost small" data-action="mods" data-id="${esc(it.id)}">Mods</button>
      <button class="btn ghost small" data-action="folder" data-id="${esc(it.id)}">Pasta</button>
      <button class="btn primary" data-action="launch" data-id="${esc(it.id)}">Jogar</button>
    </div>
  </div>`;
}

function bedrockRows() {
  const versions = state.library?.bedrockVersions || [];
  if (versions.length) {
    return versions.map((v) => `<div class="inst-row">
      <div class="inst-badge">BEDROCK</div>
      <div class="inst-main">
        <strong>Bedrock ${esc(v.version)}</strong>
        <span class="mono">${esc(v.dir)}</span>
      </div>
      <div class="inst-actions">
        <button class="btn primary" data-action="launch-bedrock" data-version="${esc(v.version)}" data-dir="${esc(v.dir)}">Jogar</button>
      </div>
    </div>`).join('');
  }
  const inst = (state.library?.instances || []).find((i) => i.edition === 'Bedrock');
  if (!inst) return '<div class="empty small">Nenhuma instalação Bedrock encontrada.</div>';
  return `<div class="inst-row">
    <div class="inst-badge">BEDROCK</div>
    <div class="inst-main"><strong>${esc(inst.name)}</strong><span>Importe um APK para começar.</span></div>
    <div class="inst-actions"><button class="btn primary" data-action="launch" data-id="${esc(inst.id)}">Jogar</button></div>
  </div>`;
}

function renderInstances() {
  const java = javaInstances();
  const bedrock = state.library?.bedrockVersions || [];
  $('#count-java').textContent = String(java.length);
  $('#count-bedrock').textContent = String(bedrock.length);
  $('#stat-java').textContent = String(java.length);
  $('#stat-bedrock').textContent = String(bedrock.length);
  $('#stat-worlds').textContent = String(state.library?.counts?.worlds || 0);
  $('#java-instances').innerHTML = java.length
    ? java.map(javaRow).join('')
    : '<div class="empty small">Nenhuma instância Java. Instale uma versão ou use o Prism.</div>';
  $('#bedrock-instances').innerHTML = bedrockRows();

  const prism = state.library?.prism;
  const runtime = state.library?.bedrockRuntime;
  const bits = [];
  bits.push(prism?.available ? `Prism: ${prism.root}` : 'Prism não encontrado');
  bits.push(runtime?.kind === 'flatpak' ? 'Bedrock: mcpelauncher Flatpak' : runtime?.kind === 'local' ? 'Bedrock: mcpelauncher local' : 'Bedrock: mcpelauncher ausente');
  $('#foot-runtime').textContent = bits.join(' · ');
  $('#bedrock-hint').textContent = runtime?.kind === 'flatpak'
    ? 'Runtime Bedrock via mcpelauncher (Flatpak).'
    : runtime?.kind === 'local' ? 'Runtime Bedrock local do mcpelauncher.' : 'mcpelauncher não encontrado. Instale o Flatpak io.mrarm.mcpelauncher.';
}

/* ---------------- versões (instalar) ---------------- */

function versionCard(v) {
  const done = v.installed;
  const loader = done && v.loader && v.loader !== 'vanilla'
    ? `<span class="tag">${esc(v.loader.toUpperCase())}${v.loaderVersion ? ` ${esc(v.loaderVersion)}` : ''}</span>`
    : '';
  return `<article class="card">
    <div class="card-body">
      <div class="card-titles"><h3>${esc(v.id)}</h3>${done ? '<span class="tag ok">INSTALADA</span>' : ''}${loader}</div>
      <p>${v.type === 'release' ? 'Release estável' : esc(v.type)} · Mojang</p>
      <div class="card-foot">
        <button class="btn ${done ? 'ghost' : 'primary'}" data-action="${done ? 'noop' : 'install'}" data-id="${esc(v.id)}">
          ${done ? '✔ Pronta' : 'Instalar ⇩'}
        </button>
      </div>
    </div>
  </article>`;
}

function renderVersions() {
  const versions = state.library?.versions || [];
  $('#count-versions').textContent = String(versions.length);
  $('#grid-versions').innerHTML = versions.length
    ? versions.map(versionCard).join('')
    : '<div class="empty">Nada por aqui. Tenta outra busca.</div>';
}

async function ensureVersions() {
  if (!state.library) return;
  if (!state.library.versions.length) {
    try {
      state.library.versions = await window.omega.listVersions();
      renderVersions();
    } catch (err) {
      toast(`Manifesto da Mojang: ${err.message}`, 'err');
    }
  }
}

/* ---------------- mods ---------------- */

function providerFor(loader) {
  const l = String(loader || '').toLowerCase();
  if (l === 'fabric' || l === 'quilt') return 'modrinth';
  if (l === 'forge' || l === 'neoforge') return 'curseforge';
  return null;
}

function selectedModInstance() {
  const java = javaInstances();
  return java.find((i) => i.id === state.mods.instanceId) || java[0] || null;
}

function renderModSelect() {
  const java = javaInstances();
  const selected = selectedModInstance();
  if (selected && !state.mods.instanceId) state.mods.instanceId = selected.id;
  $('#mod-instance').innerHTML = java.length
    ? java.map((i) => `<option value="${esc(i.id)}" ${i.id === state.mods.instanceId ? 'selected' : ''}>${esc(i.name)} · ${esc(i.loader || 'vanilla')}</option>`).join('')
    : '<option value="">Nenhuma instância Java</option>';
  $('#mod-instance').disabled = !java.length;
  updateModProvider();
}

function updateModProvider() {
  const inst = selectedModInstance();
  const provider = inst ? providerFor(inst.loader) : null;
  state.mods.provider = provider || 'modrinth';
  $('#mod-provider').textContent = provider ? provider.toUpperCase() : 'SEM LOADER';
  $('#mod-provider').dataset.provider = provider || 'none';
  $('#mods-hint').textContent = !inst
    ? 'Crie uma instância Java para instalar mods.'
    : provider === 'curseforge'
      ? `Forge/NeoForge → catálogo do CurseForge (exige CURSEFORGE_API_KEY).`
      : provider === 'modrinth'
        ? `Fabric/Quilt → catálogo do Modrinth.`
        : 'A instância é vanilla: instale Fabric ou Forge para usar mods.';
}

function renderMods() {
  renderModSelect();
  const hits = state.mods.hits || [];
  if (!hits.length) {
    $('#mod-results').innerHTML = '<div class="empty">Escolha uma instância Java e busque um mod.</div>';
    return;
  }
  $('#mod-results').innerHTML = hits.map((hit) => `<article class="mod-row">
    <div class="mod-icon">${hit.icon ? `<img src="${esc(hit.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '▦'}</div>
    <div class="mod-body">
      <h4>${esc(hit.title)} <span class="tag">${esc((hit.provider || '').toUpperCase())}</span></h4>
      <p>${esc(hit.description || '')}</p>
      <span class="mod-meta">${fmtNum(hit.downloads)} downloads</span>
    </div>
    <button class="btn primary" data-action="install-mod" data-id="${esc(hit.id)}">Instalar</button>
  </article>`).join('');
}

async function searchMods() {
  const inst = selectedModInstance();
  if (!inst) { toast('Escolha uma instância Java primeiro.', 'err'); return; }
  if (!providerFor(inst.loader)) { toast('A instância não tem loader (Fabric/Forge).', 'err'); return; }
  state.mods.query = $('#mod-search').value.trim();
  state.mods.instanceId = inst.id;
  state.mods.loading = true;
  $('#mod-results').innerHTML = '<div class="empty">Buscando...</div>';
  try {
    const data = await window.omega.searchMods({
      query: state.mods.query,
      type: 'mod',
      loader: inst.loader,
      version: inst.version || undefined,
      limit: 24,
    });
    state.mods.hits = data.hits || [];
    state.mods.provider = data.provider || 'modrinth';
    renderMods();
  } catch (err) {
    state.mods.hits = [];
    renderMods();
    toast(`Catálogo: ${err.message}`, 'err');
  } finally {
    state.mods.loading = false;
  }
}

/* ---------------- contas ---------------- */

function setAccountCard(prefix, account) {
  const online = account?.status === 'online' && account.profile;
  const provider = prefix === 'ms' ? 'microsoft' : 'google';
  const pending = state.login[provider].status === 'pending';
  const configured = account?.configured !== false;
  const badge = $(`#${prefix}-badge`);
  const status = $(`#${prefix}-status`);
  const btn = $(`#${prefix}-btn`);
  badge.textContent = online ? 'ONLINE' : pending ? 'AGUARDANDO' : 'OFFLINE';
  badge.classList.toggle('ok', !!online);
  if (prefix === 'ms') {
    status.textContent = online ? `${account.profile.name} · ${account.profile.id || ''}` : 'Nenhuma conta conectada.';
  } else {
    status.textContent = online ? `${account.profile.name}${account.profile.email ? ` · ${account.profile.email}` : ''}` : 'Nenhuma conta conectada.';
  }
  btn.textContent = online ? 'Sair' : pending ? 'Aguardando...' : configured ? 'Entrar' : 'Configurar';
}

function renderLoginPanel(provider) {
  const prefix = provider === 'microsoft' ? 'ms' : 'google';
  const login = state.login[provider];
  const panel = $(`#${prefix}-code-panel`);
  if (!panel) return;
  if (!login.code) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  $(`#${prefix}-code`).textContent = login.code;
  const hint = $(`#${prefix}-code-hint`);
  if (login.status === 'pending') hint.textContent = 'Aguardando autorização... Cole o código na página aberta (não use autofill de e-mail).';
  else if (login.status === 'online') hint.textContent = 'Conectado.';
  else hint.textContent = login.error || 'Código expirado. Tente entrar de novo.';
  hint.dataset.kind = login.status;
}

function renderAccounts() {
  setAccountCard('ms', state.auth);
  setAccountCard('google', state.google);
  const profile = state.profile;
  if (!profile) return;
  $('#profile-name').textContent = profile.player?.name || 'Jogador';
  const linked = profile.linked || [];
  $('#profile-linked').textContent = linked.length ? linked.map((l) => l.toUpperCase()).join(' + ') : 'NENHUMA CONTA';
  $('#profile-note').textContent = linked.length
    ? `Perfil montado com ${linked.join(' e ')}.`
    : 'Entre com Microsoft e Google para montar seu perfil.';
}

async function loadProfile() {
  try {
    const [profile, auth, google] = await Promise.all([
      window.omega.getProfile(), window.omega.authStatus(), window.omega.googleStatus(),
    ]);
    state.profile = profile;
    state.auth = auth;
    state.google = google;
    renderAccounts();
  } catch (err) {
    toast(`Perfil: ${err.message}`, 'err');
  }
}

async function loadAccountConfig() {
  try {
    const cfg = await window.omega.accountConfig();
    $('#ms-client-id').value = cfg.microsoft || '';
    $('#google-client-id').value = (cfg.google && cfg.google.clientId) || '';
    $('#google-client-secret').value = (cfg.google && cfg.google.clientSecret) || '';
  } catch (err) {
    toast(`Configuração de login: ${err.message}`, 'err');
  }
}

window.omega.onAuth(async (payload) => {
  if (!payload) return;
  const login = state.login.microsoft;
  if (payload.status === 'pending') {
    Object.assign(login, { status: 'pending', code: payload.userCode, uri: payload.verificationUri, error: null });
    toast('Código Microsoft gerado. Copie e cole na página aberta.');
  } else if (payload.status === 'online') {
    Object.assign(login, { status: 'online', error: null });
    toast(`Microsoft conectada como ${payload.profile.name}.`);
  } else {
    Object.assign(login, { status: 'error', error: payload.error || 'Login não concluído.' });
    toast(payload.error || 'Falha no login Microsoft.', 'err');
  }
  renderLoginPanel('microsoft');
  await loadProfile();
});

window.omega.onGoogle(async (payload) => {
  if (!payload) return;
  const login = state.login.google;
  if (payload.status === 'pending') {
    Object.assign(login, { status: 'pending', code: payload.userCode, uri: payload.verificationUri, error: null });
    toast('Código Google gerado. Copie e cole na página aberta.');
  } else if (payload.status === 'online') {
    Object.assign(login, { status: 'online', error: null });
    toast(`Google conectado como ${payload.profile.name}.`);
  } else {
    Object.assign(login, { status: 'error', error: payload.error || 'Login não concluído.' });
    toast(payload.error || 'Falha no login Google.', 'err');
  }
  renderLoginPanel('google');
  await loadProfile();
});

/* ---------------- progresso e logs ---------------- */

window.omega.onProgress((p) => {
  const panel = $('#progress-panel');
  panel.classList.remove('hidden');
  const pct = p.total ? Math.min(100, Math.round((p.got / p.total) * 100)) : 0;
  $('#progress-fill').style.width = `${pct}%`;
  $('#progress-pct').textContent = `${pct}%`;
  $('#progress-phase').textContent = String(p.phase || '').toUpperCase();
  $('#progress-text').textContent = p.text || '';
  if (p.phase === 'pronto') setTimeout(() => load(true), 500);
  if (p.phase === 'erro') toast(p.text || 'Falha na instalação', 'err');
});

function logLevelOf(line) {
  const m = String(line).match(/\] \[([A-Z-]+)\] /);
  if (!m) return 'info';
  const lvl = m[1].toLowerCase();
  if (lvl === 'warn' || lvl === 'error' || lvl === 'game' || lvl === 'game-err') return lvl;
  return 'info';
}

function appendLog(entry) {
  const line = typeof entry === 'string' ? entry : entry.line;
  const level = typeof entry === 'string' ? logLevelOf(entry) : (entry.level || 'info');
  state.logs.push(line);
  if (state.logs.length > 2000) state.logs.shift();

  const view = $('#log-view');
  if (!view) return;
  const el = document.createElement('div');
  el.className = `log-line ${level}`;
  el.textContent = line;
  view.appendChild(el);
  while (view.children.length > 2000) view.removeChild(view.firstChild);
  $('#count-logs').textContent = String(view.children.length);
  if ($('#logs-autoscroll').checked) view.scrollTop = view.scrollHeight;
}

async function loadLogs() {
  try {
    const lines = await window.omega.getLogs(2000);
    state.logs = [];
    const view = $('#log-view');
    if (!view) return;
    view.innerHTML = '';
    for (const line of lines) appendLog(line);
    view.scrollTop = view.scrollHeight;
  } catch (err) {
    toast(`Erro ao ler logs: ${err.message}`, 'err');
  }
}

window.omega.onLog((entry) => appendLog(entry));

// Ícone remoto quebrado/bloqueado vira placeholder.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  if (img.parentElement) img.parentElement.textContent = '▦';
}, true);

window.addEventListener('error', (e) => {
  window.omega.logClient('error', `${e.message} (${e.filename}:${e.lineno})`);
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason && e.reason.message ? e.reason.message : String(e.reason);
  window.omega.logClient('error', `Promise rejeitada: ${reason}`);
});

/* ---------------- carregar ---------------- */

async function load(quiet = false) {
  try {
    state.library = await window.omega.getLibrary();
    renderInstances();
    renderVersions();
    renderMods();
    if (!quiet) toast('Biblioteca atualizada.');
  } catch (err) {
    toast(`Erro ao ler biblioteca: ${err.message}`, 'err');
  }
}

/* ---------------- ações ---------------- */

async function launchItem(item) {
  if (!item) throw new Error('Instância não encontrada.');
  await window.omega.launch(item);
  toast(`Iniciando ${item.name || `Bedrock ${item.bedrockVersion || ''}`}...`);
}

document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) { setTab(tabBtn.dataset.tab); return; }

  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const act = btn.dataset.action;
  if (act === 'noop') return;

  if (act === 'launch') {
    const item = findItem(btn.dataset.id);
    btn.disabled = true;
    try { await launchItem(item); } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    finally { btn.disabled = false; }
    return;
  }

  if (act === 'launch-bedrock') {
    btn.disabled = true;
    try {
      await launchItem({
        edition: 'Bedrock', family: 'bedrock',
        bedrockVersion: btn.dataset.version, dataDir: btn.dataset.dir,
        name: `Bedrock ${btn.dataset.version}`,
      });
    } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    finally { btn.disabled = false; }
    return;
  }

  if (act === 'adopt') {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Adotando...';
    try {
      const inst = await window.omega.adoptInstance(btn.dataset.id);
      toast(inst.already ? `Já adotada: ${inst.name}` : `Adotada: ${inst.name}`);
      await load(true);
    } catch (err) {
      toast(`Não deu: ${err.message}`, 'err');
      btn.disabled = false;
      btn.textContent = label;
    }
    return;
  }

  if (act === 'folder') {
    try {
      const d = await window.omega.instanceDetails(btn.dataset.id);
      await window.omega.openPath(d.gameDir || d.dataDir);
      toast('Pasta aberta.');
    } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    return;
  }

  if (act === 'mods') {
    state.mods.instanceId = btn.dataset.id;
    setTab('mods');
    renderMods();
    return;
  }

  if (act === 'install') {
    const loader = $('#loader-select').value;
    if (!loader) { toast('Escolha um loader antes de instalar.', 'err'); return; }
    btn.disabled = true;
    btn.textContent = 'Baixando...';
    try {
      await window.omega.installJava(btn.dataset.id, {
        loader,
        memory: $('#memory-select').value,
        javaRuntime: $('#java-runtime-check').checked,
      });
      toast('Versão instalada!');
      await load(true);
    } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    finally { btn.disabled = false; }
    return;
  }

  if (act === 'install-mod') {
    const inst = selectedModInstance();
    if (!inst) { toast('Selecione uma instância Java.', 'err'); return; }
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Baixando...';
    try {
      const r = await window.omega.installMod(inst.id, btn.dataset.id);
      toast(`Mod instalado: ${r.file} (${r.provider})`);
    } catch (err) {
      toast(`Não deu: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }
});

/* ---------------- botões fixos ---------------- */

$('#btn-refresh').addEventListener('click', () => load(true));

$('#open-prism').addEventListener('click', () => {
  window.omega.openPrism().then(() => toast('Abrindo Prism...')).catch((err) => toast(`Prism: ${err.message}`, 'err'));
});

$('#bedrock-open').addEventListener('click', () => {
  window.omega.openMcpelauncher().then(() => toast('Abrindo mcpelauncher...')).catch((err) => toast(`mcpelauncher: ${err.message}`, 'err'));
});

$('#bedrock-import').addEventListener('click', () => {
  window.omega.importApk().then((r) => {
    if (r) { toast(`APK importado: ${r.name}`); load(true); }
  }).catch((err) => toast(`Não deu: ${err.message}`, 'err'));
});

$('#bedrock-generic').addEventListener('click', () => {
  window.omega.genericApk().then((r) => {
    toast(`APK de teste gerado: ${r.name}`);
    load(true);
  }).catch((err) => toast(`Não deu: ${err.message}`, 'err'));
});

$('#mod-instance').addEventListener('change', (e) => {
  state.mods.instanceId = e.target.value;
  state.mods.hits = [];
  renderMods();
});

$('#mod-search-go').addEventListener('click', () => searchMods());
$('#mod-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchMods(); });

$('#save-client-ids').addEventListener('click', async () => {
  try {
    const cfg = await window.omega.saveAccountConfig({
      microsoft: $('#ms-client-id').value.trim(),
      google: {
        clientId: $('#google-client-id').value.trim(),
        clientSecret: $('#google-client-secret').value.trim(),
      },
    });
    $('#ms-client-id').value = cfg.microsoft || '';
    toast('Configuração de login salva.');
    await loadProfile();
  } catch (err) {
    toast(`Configuração: ${err.message}`, 'err');
  }
});

$('#import-prism-account').addEventListener('click', async () => {
  try {
    const cfg = await window.omega.importPrismAccount();
    $('#ms-client-id').value = cfg.microsoft || '';
    const account = (cfg.prism && cfg.prism.accounts || [])[0];
    toast(account ? `Client ID importado do Prism (${account.name}).` : 'Client ID importado do Prism.');
    await loadProfile();
  } catch (err) {
    toast(`Prism: ${err.message}`, 'err');
  }
});

$('#ms-btn').addEventListener('click', async () => {
  const btn = $('#ms-btn');
  if (state.auth?.status !== 'online' && state.auth?.configured === false) {
    $('#ms-client-id').focus();
    toast('Configure um Microsoft Client ID (ou importe do Prism) antes de entrar.', 'err');
    return;
  }
  btn.disabled = true;
  try {
    if (state.auth?.status === 'online') {
      await window.omega.authLogout();
      state.login.microsoft = { status: 'idle', code: null, uri: null, error: null };
      renderLoginPanel('microsoft');
      toast('Conta Microsoft desconectada.');
    } else {
      const result = await window.omega.authLogin();
      if (result) {
        Object.assign(state.login.microsoft, { status: 'pending', code: result.userCode, uri: result.verificationUri, error: null });
        renderLoginPanel('microsoft');
        await window.omega.copy(result.userCode);
        toast('Código Microsoft copiado. Cole na página de login.');
        await window.omega.openExternal(result.verificationUri);
      }
    }
  } catch (err) {
    toast(`Microsoft: ${err.message}`, 'err');
  } finally {
    btn.disabled = false;
    await loadProfile();
  }
});

$('#google-btn').addEventListener('click', async () => {
  const btn = $('#google-btn');
  if (state.google?.status !== 'online' && state.google?.configured === false) {
    $('#google-client-id').focus();
    toast('Configure um Google Client ID antes de entrar.', 'err');
    return;
  }
  btn.disabled = true;
  try {
    if (state.google?.status === 'online') {
      await window.omega.googleLogout();
      state.login.google = { status: 'idle', code: null, uri: null, error: null };
      renderLoginPanel('google');
      toast('Conta Google desconectada.');
    } else {
      const result = await window.omega.googleLogin();
      if (result) {
        Object.assign(state.login.google, { status: 'pending', code: result.userCode, uri: result.verificationUri, error: null });
        renderLoginPanel('google');
        await window.omega.copy(result.userCode);
        toast('Código Google copiado. Cole na página de login.');
        await window.omega.openExternal(result.verificationUri);
      }
    }
  } catch (err) {
    toast(`Google: ${err.message}`, 'err');
  } finally {
    btn.disabled = false;
    await loadProfile();
  }
});

$('#bedrock-login').addEventListener('click', () => {
  window.omega.openMcpelauncher()
    .then(() => toast('Abrindo o autenticador do Bedrock (mcpelauncher)...'))
    .catch((err) => toast(`mcpelauncher: ${err.message}`, 'err'));
});

document.addEventListener('click', async (e) => {
  const copyBtn = e.target.closest('[data-copy]');
  if (copyBtn) {
    const text = $(`#${copyBtn.dataset.copy}`)?.textContent || '';
    await window.omega.copy(text);
    toast('Código copiado.');
    return;
  }
  const openBtn = e.target.closest('[data-open-login]');
  if (openBtn) {
    const uri = state.login[openBtn.dataset.openLogin]?.uri;
    if (uri) await window.omega.openExternal(uri);
    else toast('Página de login indisponível. Gere um código primeiro.', 'err');
  }
});

$('#btn-logs-clear').addEventListener('click', async () => {
  await window.omega.clearLogs();
  state.logs = [];
  $('#log-view').innerHTML = '';
  $('#count-logs').textContent = '0';
  toast('Logs limpos.');
});

$('#btn-logs-open').addEventListener('click', () => window.omega.openLogs());

/* ---------------- relógio e boot ---------------- */

function tickClock() {
  $('#clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

tickClock();
setInterval(tickClock, 30_000);
load(true).then(() => { loadProfile(); loadAccountConfig(); });
