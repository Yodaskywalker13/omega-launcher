const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  library: null,
  tab: 'java',
  theme: localStorage.getItem('omega-theme') || 'overworld',
  logs: [],
  catalog: { fabric: [], forge: [] },
  modQuery: '',
  selectedJava: null,
  selectedApk: null,
  auth: { status: 'offline', profile: null },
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

function apkVersion(name) {
  const m = String(name || '').match(/\d+\.\d+(?:\.\d+)+/);
  return m ? m[0] : 'genérica';
}

function toast(msg, kind = 'ok') {
  const el = $('#toast');
  el.textContent = msg;
  el.dataset.kind = kind;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 3200);
}

function setTheme(theme) {
  state.theme = theme;
  $('#app').dataset.theme = theme;
  localStorage.setItem('omega-theme', theme);
  $$('.theme-dot').forEach((b) => b.classList.toggle('active', b.dataset.themeSet === theme));
}

const TAB_TITLES = {
  java: 'JAVA · INSTÂNCIAS E MODS',
  bedrock: 'BEDROCK · APKS E INSTÂNCIAS',
  install: 'INSTALAR · VERSÕES DO MINECRAFT',
  logs: 'LOGS · LAUNCHER E JOGO',
};

function setTab(tab) {
  state.tab = tab;
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${tab}`));
  $('#topbar-title').textContent = TAB_TITLES[tab] || '';
  if (tab === 'logs') loadLogs();
  if (tab === 'java' && !state.catalog.fabric.length && !state.catalog.forge.length) loadCatalog();
}

/* ---------------- biblioteca ---------------- */

const javaInstances = () => (state.library?.instances || []).filter((i) => i.edition === 'Java');
const bedrockInstances = () => (state.library?.instances || []).filter((i) => i.edition === 'Bedrock');
const findItem = (id) => (state.library?.instances || []).find((i) => i.id === id) || null;
const selectedJavaInstance = () => javaInstances().find((i) => i.id === state.selectedJava) || null;

function instanceRow(it, kind) {
  const selected = kind === 'java' && state.selectedJava === it.id;
  return `<div class="inst-row ${selected ? 'selected' : ''}" data-ctx="${kind}" data-id="${esc(it.id)}">
    <div class="inst-badge">${esc(it.badge || (kind === 'java' ? 'JAVA' : 'BEDROCK'))}</div>
    <div class="inst-main">
      <strong>${esc(it.name)}</strong>
      <span>${esc(it.subtitle || '')}</span>
    </div>
    <div class="inst-actions">
      ${kind === 'java' ? `<button class="btn ghost" data-action="open-folder" data-id="${esc(it.id)}">Pasta</button>` : ''}
      <button class="btn primary" data-action="launch" data-id="${esc(it.id)}">Jogar</button>
    </div>
  </div>`;
}

function renderInstances() {
  const java = javaInstances();
  const bed = bedrockInstances();
  $('#count-java').textContent = String(java.length);
  $('#count-bedrock').textContent = String(bed.length);
  $('#java-instances').innerHTML = java.length
    ? java.map((it) => instanceRow(it, 'java')).join('')
    : '<div class="empty small">Nenhuma instância Java. Instale uma versão na aba Instalar.</div>';
  $('#bedrock-instances').innerHTML = bed.length
    ? bed.map((it) => instanceRow(it, 'bedrock')).join('')
    : '<div class="empty small">Nenhuma instância Bedrock.</div>';
  $('#stat-bedrock').textContent = bed.length;
  $('#stat-java').textContent = java.length;
  $('#stat-worlds').textContent = String(state.library?.counts?.worlds || 0);
}

/* ---------------- conta Microsoft ---------------- */

function renderAuth() {
  const statusEl = $('#account-status');
  const btn = $('#account-btn');
  if (!statusEl || !btn) return;
  const auth = state.auth || { status: 'offline' };
  const online = auth.status === 'online' && auth.profile;
  statusEl.textContent = online
    ? auth.profile.name
    : (auth.status === 'pending' ? 'Aguardando login...' : 'Offline');
  statusEl.classList.toggle('online', !!online);
  btn.textContent = online ? 'Sair' : 'Entrar';
}

async function refreshAuth() {
  try {
    state.auth = await window.omega.authStatus();
    renderAuth();
  } catch { /* sem conta configurada: segue offline */ }
}

window.omega.onAuth((payload) => {
  if (!payload) return;
  if (payload.status === 'online') {
    state.auth = { status: 'online', profile: payload.profile };
    renderAuth();
    toast(`Conectado como ${payload.profile.name}.`);
    return;
  }
  if (payload.status === 'pending') {
    state.auth = { ...(state.auth || {}), status: 'pending' };
    renderAuth();
    return;
  }
  if (payload.status === 'error') {
    toast(payload.error || 'Falha no login Microsoft.', 'err');
    return;
  }
  if (payload.status === 'offline') {
    state.auth = { status: 'offline', profile: null };
    renderAuth();
    if (payload.error) toast(payload.error, 'err');
  }
});

/* ---------------- catálogo de mods (Java) ---------------- */

async function loadCatalog() {
  const inst = selectedJavaInstance();
  const version = inst ? inst.version : undefined;
  const q = state.modQuery;
  for (const loader of ['fabric', 'forge']) {
    try {
      const data = await window.omega.searchMods({ query: q, type: 'mod', loader, version, limit: 12 });
      state.catalog[loader] = data.hits;
    } catch (err) {
      state.catalog[loader] = [];
      toast(`Modrinth (${loader}): ${err.message}`, 'err');
    }
  }
  renderCatalog();
}

function renderCatalog() {
  const inst = selectedJavaInstance();
  $('#mod-catalog').innerHTML = ['fabric', 'forge'].map((loader) => {
    const hits = state.catalog[loader] || [];
    const active = inst && inst.loader === loader;
    return `<section class="loader-col ${active ? 'active' : ''}">
      <header>
        <h3>${loader.toUpperCase()}</h3>
        <span class="count">${hits.length}</span>
      </header>
      <div class="mod-list">
        ${hits.map((hit) => `<article class="mod-row">
          <div class="mod-body">
            <h4>${esc(hit.title)}</h4>
            <p>${esc(hit.description || '')}</p>
            <span class="mod-meta">${fmtNum(hit.downloads)} downloads</span>
          </div>
          <button class="btn primary" data-action="install-mod" data-loader="${loader}" data-id="${esc(hit.id)}">Instalar</button>
        </article>`).join('') || '<div class="empty small">Nada encontrado.</div>'}
      </div>
    </section>`;
  }).join('');
}

/* ---------------- bedrock ---------------- */

function renderBedrock() {
  const lib = state.library;
  if (!lib) return;
  const apks = lib.apks || [];
  const apk = apks.find((a) => a.path === state.selectedApk) || apks[0] || null;
  state.selectedApk = apk ? apk.path : null;

  $('#apk-box').innerHTML = apk
    ? `<strong>${esc(apk.name)}</strong>
       <span>${fmtBytes(apk.size)} · versão ${esc(apkVersion(apk.name))}</span>
       <button class="btn ghost" data-action="open" data-path="${esc(apk.path)}">Abrir pasta</button>`
    : 'Nenhum APK importado. Use "Importar APK" ou gere um APK de teste.';

  const cards = [];
  for (const a of apks) {
    cards.push({
      title: a.name,
      desc: `APK importado · ${fmtBytes(a.size)} · versão ${apkVersion(a.name)}`,
      action: '<button class="btn ghost" data-action="open" data-path="' + esc(a.path) + '">Abrir pasta</button>',
    });
  }
  for (const v of lib.bedrockVersions || []) {
    cards.push({
      title: `Bedrock ${v.version}`,
      desc: `Versão encontrada em ${v.dir}`,
      action: `<button class="btn ghost" data-action="open" data-path="${esc(v.dir)}">Abrir pasta</button>`,
    });
  }
  const sites = [
    { title: 'Google Play · Minecraft', desc: 'Compre/instale o Bedrock oficial no Android', url: 'https://play.google.com/store/apps/details?id=com.mojang.minecraftpe' },
    { title: 'Minecraft oficial', desc: 'Site oficial do Minecraft', url: 'https://www.minecraft.net/' },
    { title: 'mcpelauncher docs', desc: 'Documentação do runtime usado pelo Omega', url: 'https://mcpelauncher.readthedocs.io/' },
  ];
  for (const s of sites) {
    cards.push({ title: s.title, desc: s.desc, action: `<button class="btn ghost" data-action="open-url" data-url="${esc(s.url)}">Abrir site</button>` });
  }

  $('#bedrock-catalog').innerHTML = cards.length
    ? cards.map((c) => `<article class="cat-card">
        <div class="cat-main"><h4>${esc(c.title)}</h4><p>${esc(c.desc)}</p></div>
        ${c.action}
      </article>`).join('')
    : '<div class="empty small">Nada por aqui.</div>';
}

/* ---------------- instalar versões (Java) ---------------- */

function versionCard(v) {
  const done = v.installed;
  const loader = done && v.loader && v.loader !== 'vanilla'
    ? `<span class="played loader-tag">${esc(v.loader.toUpperCase())}${v.loaderVersion ? ` ${esc(v.loaderVersion)}` : ''}</span>`
    : '';
  return `<article class="card"><div class="cover cover-${v.type === 'release' ? 'overworld' : 'end'}">
    <span class="cover-badge">${v.type === 'release' ? 'RELEASE' : 'SNAPSHOT'}</span><div class="cover-grid"></div><div class="cover-shine"></div>
  </div><div class="card-body">
    <div class="card-titles"><h3>${esc(v.id)}</h3>${done ? '<span class="played">INSTALADA</span>' : ''}${loader}</div>
    <p>${v.type === 'release' ? 'Release estável' : esc(v.type)} · Mojang</p>
    <div class="card-foot">
      <button class="btn ${done ? 'ghost' : 'primary'}" data-action="${done ? 'noop' : 'install'}" data-id="${esc(v.id)}">
        ${done ? '✔ Pronta' : 'Instalar'} <span>${done ? '' : '⇩'}</span>
      </button>
    </div>
  </div></article>`;
}

function renderVersions() {
  const versions = state.library?.versions || [];
  $('#count-versions').textContent = String(versions.length);
  $('#grid-versions').innerHTML = versions.length
    ? versions.map(versionCard).join('')
    : '<div class="empty">Nada por aqui. Tenta outra busca.</div>';
}

async function load(quiet = false) {
  try {
    state.library = await window.omega.getLibrary();
    state.library.versions = await window.omega.listVersions();
    if (!state.selectedJava && javaInstances().length) state.selectedJava = javaInstances()[0].id;
    render();
    if (!quiet) toast('Biblioteca atualizada.');
  } catch (err) {
    toast(`Erro ao ler biblioteca: ${err.message}`, 'err');
  }
}

function render() {
  if (!state.library) return;
  renderInstances();
  renderBedrock();
  renderVersions();
  renderCatalog();
}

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

window.addEventListener('error', (e) => {
  window.omega.logClient('error', `${e.message} (${e.filename}:${e.lineno})`);
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason && e.reason.message ? e.reason.message : String(e.reason);
  window.omega.logClient('error', `Promise rejeitada: ${reason}`);
});

/* ---------------- menu de contexto ---------------- */

let ctx = null;

function hideCtx() {
  $('#ctx-menu').classList.add('hidden');
  ctx = null;
}

function showCtx(x, y, items) {
  const menu = $('#ctx-menu');
  menu.innerHTML = items.map((it) => `<button data-ctx-action="${it.action}">${esc(it.label)}</button>`).join('');
  menu.classList.remove('hidden');
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.min(x, window.innerWidth - w - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - h - 8)}px`;
}

document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-ctx]');
  if (!row) return;
  e.preventDefault();
  ctx = { kind: row.dataset.ctx, id: row.dataset.id };
  const items = ctx.kind === 'bedrock'
    ? [
      { action: 'props', label: 'Propriedades' },
      { action: 'upload-resource', label: 'Enviar resource pack' },
      { action: 'upload-addon', label: 'Enviar complemento' },
      { action: 'open-folder', label: 'Abrir pasta' },
    ]
    : [
      { action: 'props', label: 'Propriedades' },
      { action: 'launch', label: 'Jogar' },
      { action: 'open-folder', label: 'Abrir pasta' },
    ];
  showCtx(e.clientX, e.clientY, items);
});

$('#ctx-menu').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-ctx-action]');
  if (!btn || !ctx) return;
  const { action } = btn.dataset;
  const target = ctx;
  hideCtx();
  try {
    if (action === 'props') await showProperties(target.id);
    else if (action === 'launch') await launchItem(target.id);
    else if (action === 'open-folder') {
      const d = await window.omega.instanceDetails(target.id);
      await window.omega.openPath(d.gameDir || d.dataDir);
    } else if (action === 'upload-resource' || action === 'upload-addon') {
      const kind = action === 'upload-resource' ? 'resource' : 'addon';
      const res = await window.omega.uploadBedrock(target.id, kind);
      if (res && res.length) toast(`${res.length} pacote(s) enviado(s).`);
    }
  } catch (err) {
    toast(`Não deu: ${err.message}`, 'err');
  }
});

async function showProperties(id) {
  const d = await window.omega.instanceDetails(id);
  const rows = d.edition === 'Bedrock'
    ? [
      ['Nome', d.name],
      ['Edição', 'Bedrock'],
      ['Versão', d.version || '—'],
      ['APK', d.apk ? `${d.apk.name} · ${fmtBytes(d.apk.size)}` : 'nenhum'],
      ['Dados', d.dataDir || '—'],
    ]
    : [
      ['Nome', d.name],
      ['Edição', 'Java'],
      ['Loader', `${d.loader}${d.loaderVersion ? ` ${d.loaderVersion}` : ''}`],
      ['Versão', d.version],
      ['Mods', String(d.mods)],
      ['Tamanho', fmtBytes(d.sizeBytes)],
      ['Java', d.javaComponent ? `${d.javaComponent} (${d.javaMajor || '?'})` : 'do sistema'],
      ['Pasta', d.gameDir],
    ];
  const worlds = d.worlds || [];
  const worldsHtml = worlds.length
    ? `<div class="world-list">${worlds.map((w) => `<div class="world-row">
        <div class="world-main">
          <strong>${esc(w.name)}</strong>
          <span>${esc(w.edition)}${w.size ? ` · ${fmtBytes(w.size)}` : ''}</span>
        </div>
        <button class="btn ghost" data-action="open" data-path="${esc(w.path)}">Abrir pasta</button>
      </div>`).join('')}</div>`
    : '<div class="empty small">Sem mundos</div>';
  $('#props-content').innerHTML = `<dl class="props-list">
    ${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd${['Pasta', 'Dados'].includes(k) ? ' class="mono"' : ''}>${esc(v)}</dd>`).join('')}
  </dl>
  <section class="props-worlds">
    <h3>Mundos</h3>
    ${worldsHtml}
  </section>`;
  $('#props-modal').classList.remove('hidden');
}

function closeProps() {
  $('#props-modal').classList.add('hidden');
}

/* ---------------- ações ---------------- */

async function launchItem(id) {
  const item = findItem(id);
  if (!item) throw new Error('Instância não encontrada.');
  await window.omega.launch(item);
  toast(`Iniciando ${item.name}...`);
}

document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#ctx-menu')) hideCtx();
});

document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) { setTab(tabBtn.dataset.tab); return; }

  const themeBtn = e.target.closest('[data-theme-set]');
  if (themeBtn) { setTheme(themeBtn.dataset.themeSet); return; }

  const row = e.target.closest('.inst-row');
  if (row && !e.target.closest('[data-action]')) {
    if (row.dataset.ctx === 'java') {
      state.selectedJava = row.dataset.id;
      renderInstances();
      loadCatalog();
    }
    return;
  }

  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const act = btn.dataset.action;
  if (act === 'noop') return;

  if (act === 'close-props') { closeProps(); return; }

  if (act === 'open-url') {
    await window.omega.openExternal(btn.dataset.url);
    return;
  }

  if (act === 'open') {
    await window.omega.openPath(btn.dataset.path);
    toast('Pasta aberta.');
    return;
  }

  if (act === 'open-folder') {
    const d = await window.omega.instanceDetails(btn.dataset.id);
    await window.omega.openPath(d.gameDir || d.dataDir);
    toast('Pasta aberta.');
    return;
  }

  if (act === 'import-apk') {
    try {
      const r = await window.omega.importApk();
      if (r) { toast(`APK importado: ${r.name}`); await load(true); }
    } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    return;
  }

  if (act === 'generic-apk') {
    try {
      const r = await window.omega.genericApk();
      toast(`APK de teste gerado: ${r.name}`);
      await load(true);
    } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    return;
  }

  if (act === 'install') {
    const loader = $('#loader-select').value;
    if (!loader) {
      toast('Escolha um loader antes de instalar.', 'err');
      setTab('install');
      return;
    }
    btn.disabled = true;
    btn.innerHTML = 'Baixando...';
    try {
      await window.omega.installJava(btn.dataset.id, {
        loader,
        memory: $('#memory-select').value,
        javaRuntime: $('#java-runtime-check').checked,
      });
      toast('Versão instalada!');
      await load(true);
    } catch (err) { toast(`Não deu: ${err.message}`, 'err'); }
    finally { btn.disabled = false; btn.innerHTML = 'Instalar <span>⇩</span>'; }
    return;
  }

  if (act === 'install-mod') {
    const inst = selectedJavaInstance();
    if (!inst) { toast('Selecione uma instância Java abaixo.', 'err'); return; }
    if (!inst.loader || inst.loader === 'vanilla') { toast('A instância não tem loader (Fabric/Forge).', 'err'); return; }
    if (inst.loader !== btn.dataset.loader) { toast(`Essa instância usa ${inst.loader}; o mod é ${btn.dataset.loader}.`, 'err'); return; }
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = 'Baixando...';
    try {
      const r = await window.omega.installMod(inst.id, btn.dataset.id);
      toast(`Mod instalado: ${r.file}`);
    } catch (err) {
      toast(`Não deu: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
    return;
  }

  if (act === 'launch') {
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '...';
    try {
      await launchItem(btn.dataset.id);
    } catch (err) {
      toast(`Não deu: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }
});

$('#account-btn').addEventListener('click', async () => {
  const btn = $('#account-btn');
  const original = btn.textContent;
  btn.disabled = true;
  try {
    if (state.auth?.status === 'online') {
      await window.omega.authLogout();
      state.auth = { status: 'offline', profile: null };
      renderAuth();
      toast('Conta desconectada. O Java volta ao modo offline.');
    } else {
      const result = await window.omega.authLogin();
      if (result) {
        state.auth = { status: 'pending' };
        renderAuth();
        toast(`Código Microsoft: ${result.userCode} — abrimos a página de login.`);
        await window.omega.openExternal(result.verificationUri);
      }
    }
  } catch (err) {
    toast(`Login: ${err.message}`, 'err');
  } finally {
    btn.disabled = false;
    if (!state.auth || state.auth.status !== 'online') btn.textContent = original;
  }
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

$('#btn-refresh').addEventListener('click', () => load(true));

$('#btn-logs-clear').addEventListener('click', async () => {
  await window.omega.clearLogs();
  state.logs = [];
  $('#log-view').innerHTML = '';
  $('#count-logs').textContent = '0';
  toast('Logs limpos.');
});

$('#btn-logs-open').addEventListener('click', () => window.omega.openLogs());

$('#mod-search-go').addEventListener('click', () => {
  state.modQuery = $('#mod-search').value.trim();
  loadCatalog();
});
$('#mod-search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    state.modQuery = e.target.value.trim();
    loadCatalog();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { hideCtx(); closeProps(); }
});

function tickClock() {
  $('#clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

setTheme(state.theme);
tickClock();
setInterval(tickClock, 30_000);
refreshAuth();
load(true).then(() => { if (state.tab === 'java') loadCatalog(); });
