// Mods: catálogo roteado por loader (Modrinth para Fabric, CurseForge para Forge),
// resolução de dependências, download e modpacks.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { P, ensureDir, readJson, fileExists, dirExists } = require('./paths');
const { log } = require('./logs');
const { download, fetchJson } = require('./http');
const { instanceInfo, instanceGameDir, instanceLoader } = require('./store');
const {
  MODRINTH, CURSEFORGE, providerForLoader, configApiKey, curseforgeHeaders,
  buildCurseforgeSearchUrl, buildCurseforgeFilesUrl,
  normalizeModrinthHit, normalizeCurseforgeMod, pickCurseforgeFile, normalizeCurseforgeFile,
} = require('./providers');

/* ---------------- Busca ---------------- */

function searchProvider(opts = {}) {
  return opts.provider || providerForLoader(opts.loader) || MODRINTH;
}

async function searchModrinth(opts = {}) {
  const params = new URLSearchParams();
  params.set('query', opts.query || '');
  params.set('limit', String(opts.limit || 20));
  params.set('offset', String(opts.offset || 0));
  const facets = [[`project_type:${opts.type === 'modpack' ? 'modpack' : 'mod'}`]];
  if (opts.loader) facets.push([`categories:${opts.loader}`]);
  if (opts.version) facets.push([`versions:${opts.version}`]);
  params.set('facets', JSON.stringify(facets));
  const data = await fetchJson(`https://api.modrinth.com/v2/search?${params.toString()}`);
  return {
    provider: MODRINTH,
    hits: (data.hits || []).map(normalizeModrinthHit),
    total: data.total_hits || 0,
    offset: data.offset || 0,
  };
}

async function searchCurseforge(opts = {}) {
  const headers = curseforgeHeaders(configApiKey(readJson(P.config, {})));
  const url = buildCurseforgeSearchUrl(opts);
  const data = await fetchJson(url, { headers });
  return {
    provider: CURSEFORGE,
    hits: (data.data || []).map(normalizeCurseforgeMod),
    total: (data.pagination && data.pagination.totalCount) || 0,
    offset: (data.pagination && data.pagination.index) || 0,
  };
}

async function searchMods(opts = {}) {
  return searchProvider(opts) === CURSEFORGE ? searchCurseforge(opts) : searchModrinth(opts);
}

/* ---------------- Versões ---------------- */

async function modrinthVersion(projectId, { loader, version } = {}) {
  const q = new URLSearchParams();
  if (loader && loader !== 'vanilla') q.set('loaders', JSON.stringify([loader]));
  if (version) q.set('game_versions', JSON.stringify([version]));
  const qs = q.toString();
  const versions = await fetchJson(`https://api.modrinth.com/v2/project/${projectId}/version${qs ? `?${qs}` : ''}`);
  return (versions || [])[0] || null;
}

async function curseforgeVersion(projectId, { loader, version } = {}) {
  const headers = curseforgeHeaders(configApiKey(readJson(P.config, {})));
  const data = await fetchJson(buildCurseforgeFilesUrl(projectId, { gameVersion: version, loader }), { headers });
  const file = pickCurseforgeFile(data.data || [], { gameVersion: version });
  if (!file) throw new Error(`CurseForge: nenhum arquivo compatível para ${projectId} (${loader || '?'} ${version || '?'}).`);
  if (!file.downloadUrl) throw new Error(`CurseForge: o autor de ${projectId} desativou o download de terceiros.`);
  return normalizeCurseforgeFile(file, projectId);
}

async function modVersion(projectId, { loader, version, provider } = {}) {
  const source = provider || providerForLoader(loader) || MODRINTH;
  return source === CURSEFORGE
    ? curseforgeVersion(projectId, { loader, version })
    : modrinthVersion(projectId, { loader, version });
}

// Resolve dependências obrigatórias antes do mod raiz (ordem de instalação).
async function resolveModDependencies(projectId, {
  loader, version, resolve = modVersion, warn = (msg) => log('warn', msg),
} = {}) {
  const visited = new Set();
  const resolved = [];
  const MAX_DEPTH = 8;
  const MAX_VERSIONS = 30;
  let rootVersion = null;

  async function visit(id, depth) {
    if (!id || visited.has(id) || resolved.length >= MAX_VERSIONS) return;
    visited.add(id);
    const current = await resolve(id, { loader, version });
    if (!current) {
      warn(`Dependência incompatível: ${id} (${loader || '?'} ${version || '?'}); seguindo sem ela.`);
      return;
    }
    if (depth === 0) rootVersion = current;
    if (depth < MAX_DEPTH) {
      for (const dep of current.dependencies || []) {
        if (!dep || dep.dependency_type !== 'required' || !dep.project_id) continue;
        if (resolved.length >= MAX_VERSIONS) break;
        await visit(dep.project_id, depth + 1);
      }
    }
    if (resolved.length < MAX_VERSIONS) resolved.push(current);
  }

  await visit(projectId, 0);
  // O mod raiz sempre entra na lista, mesmo que o teto tenha sido atingido.
  if (rootVersion && !resolved.includes(rootVersion)) {
    if (resolved.length >= MAX_VERSIONS) resolved.pop();
    resolved.push(rootVersion);
  }
  return resolved;
}

/* ---------------- Instalação ---------------- */

function installedModsFile(instanceId) {
  return path.join(P.data, 'instances', instanceId, 'mods-installed.json');
}

function modsDirFor(instanceId) {
  return ensureDir(path.join(instanceGameDir(instanceId), 'mods'));
}

async function installMod(instanceId, projectId, { provider } = {}) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');
  const loader = instanceLoader(inst);
  if (!loader || loader === 'vanilla') {
    throw new Error('A instância não tem loader. Use uma instância Fabric ou Forge para instalar mods.');
  }
  const source = provider || providerForLoader(loader) || MODRINTH;
  const resolved = await resolveModDependencies(projectId, {
    loader,
    version: inst.version,
    resolve: (id, opts) => modVersion(id, { ...opts, provider: source }),
  });
  const rootVersion = resolved[resolved.length - 1];
  if (!rootVersion) throw new Error(`Nenhuma versão compatível (${loader} ${inst.version || ''})`);

  const modsDir = modsDirFor(instanceId);
  const installedFile = installedModsFile(instanceId);
  const installed = readJson(installedFile, {});
  const entries = [];
  for (const version of resolved) {
    const versionProject = version.project_id || (version === rootVersion ? projectId : null);
    const file = (version.files || []).find((f) => f.primary) || (version.files || [])[0];
    if (!file || !file.url) {
      if (version === rootVersion) throw new Error('Mod sem arquivo para baixar');
      log('warn', `Dependência ${versionProject || version.id || '?'} sem arquivo; ignorando.`);
      continue;
    }
    const dest = path.join(modsDir, file.filename);
    const known = versionProject ? installed[versionProject] : null;
    const cached = !!(known && known.versionId === version.id && fileExists(dest));
    if (!cached && !fileExists(dest)) {
      log('info', `Baixando mod ${file.filename} (${version.version_number})`);
      await download(file.url, dest);
    }
    if (versionProject) {
      installed[versionProject] = {
        versionId: version.id,
        filename: file.filename,
        versionNumber: version.version_number,
        provider: source,
      };
    }
    entries.push({
      projectId: versionProject,
      file: file.filename,
      version: version.version_number,
      path: dest,
      skipped: cached,
    });
  }
  writeJsonSafe(installedFile, installed);

  const root = entries.find((entry) => entry.projectId === projectId)
    || entries[entries.length - 1];
  if (!root) throw new Error('Mod sem arquivo para baixar');
  log('info', `Mod instalado: ${root.file} (${source})`);
  return {
    file: root.file,
    version: root.version,
    path: root.path,
    provider: source,
    dependencies: entries.filter((entry) => entry !== root),
  };
}

function writeJsonSafe(file, data) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

async function installModpack(instanceId, projectId) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');
  const versions = await fetchJson(`https://api.modrinth.com/v2/project/${projectId}/version`);
  const candidates = (versions || []).filter((v) => (v.files || []).some((f) => /\.mrpack$/i.test(f.filename)));
  const version = candidates[0] || (versions || [])[0];
  if (!version) throw new Error('Modpack sem versões');
  const file = (version.files || []).find((f) => /\.mrpack$/i.test(f.filename)) || (version.files || [])[0];
  if (!file || !file.url) throw new Error('Modpack sem arquivo para baixar');

  const zip = path.join(P.cache, file.filename);
  log('info', `Baixando modpack ${file.filename}`);
  await download(file.url, zip);
  const tmp = fs.mkdtempSync(path.join(P.cache, 'mrpack-'));
  try {
    execFileSync('unzip', ['-qo', zip, '-d', tmp]);
    const index = readJson(path.join(tmp, 'modrinth.index.json'), null);
    if (!index) throw new Error('Modpack inválido (sem modrinth.index.json)');
    const gameDir = instanceGameDir(instanceId);
    const files = index.files || [];
    let done = 0;
    for (const f of files) {
      const url = (f.downloads || [])[0];
      if (!url || !f.path) continue;
      const dest = path.join(gameDir, f.path);
      if (!fileExists(dest)) await download(url, dest);
      done++;
      if (done % 10 === 0 || done === files.length) log('info', `Modpack: ${done}/${files.length} arquivos`);
    }
    const overrides = path.join(tmp, 'overrides');
    if (dirExists(overrides)) execFileSync('cp', ['-a', `${overrides}/.`, gameDir]);
    log('info', `Modpack ${index.name || file.filename} instalado em ${instanceId} (${done} arquivos)`);
    return { name: index.name || file.filename, files: done };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function listMods(instanceId) {
  const modsDir = path.join(instanceGameDir(instanceId), 'mods');
  if (!dirExists(modsDir)) return [];
  return fs.readdirSync(modsDir).filter((f) => /\.(jar|zip)$/i.test(f)).map((f) => ({
    name: f, size: fs.statSync(path.join(modsDir, f)).size,
  }));
}

module.exports = {
  searchMods, searchModrinth, searchCurseforge, modVersion, modrinthVersion, curseforgeVersion,
  resolveModDependencies, installMod, installModpack, listMods,
};
