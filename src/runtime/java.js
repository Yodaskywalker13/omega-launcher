// Java: manifesto da Mojang, loaders, runtime embutido e launch.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { P, ensureDir, readJson, writeJson, fileExists, dirExists } = require('./paths');
const { log, pipeToLog } = require('./logs');
const { download, fetchJson, parallel } = require('./http');
const { getLaunchAuth } = require('./auth');

/* ---------------- Java runtime oficial (por versão do jogo) ---------------- */

const JAVA_ALL_URL = 'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';

function runtimeJavaExe(component) {
  if (!component) return null;
  const exe = path.join(P.runtimes, component, 'bin', 'java');
  return fileExists(exe) ? exe : null;
}

async function ensureJavaRuntime(component, send = () => {}) {
  if (!component) return null;
  const existing = runtimeJavaExe(component);
  if (existing) return existing;

  const root = path.join(P.runtimes, component);
  send({ phase: 'java', text: `Baixando Java (${component})...`, got: 0, total: 0 });
  log('info', `Baixando runtime Java oficial: ${component}`);

  const allFile = path.join(P.cache, 'java-runtimes.json');
  if (!fileExists(allFile)) await download(JAVA_ALL_URL, allFile);
  const all = readJson(allFile, {});
  const entries = ((all.linux || {})[component]) || [];
  const entry = entries.find((e) => e.manifest && e.manifest.url);
  if (!entry) throw new Error(`Runtime Java ${component} não disponível para linux`);
  const version = (entry.version && entry.version.name) || component;

  const manifestFile = path.join(P.cache, `java-manifest-${component}.json`);
  await download(entry.manifest.url, manifestFile);
  const manifest = readJson(manifestFile, { files: {} });

  // diretórios e links primeiro
  for (const [rel, e] of Object.entries(manifest.files || {})) {
    const dest = path.join(root, rel);
    if (e.type === 'directory') ensureDir(dest);
    else if (e.type === 'link') {
      ensureDir(path.dirname(dest));
      if (!fileExists(dest) && !dirExists(dest)) {
        try { fs.symlinkSync(path.resolve(path.dirname(dest), e.target), dest); } catch { /* link quebrado é tolerável */ }
      }
    }
  }

  const files = Object.entries(manifest.files || {}).filter(([, e]) => e.type === 'file' && e.downloads && e.downloads.raw);
  let done = 0;
  send({ phase: 'java', text: `Java ${version} (0/${files.length})`, got: 0, total: files.length });
  await parallel(files, 8, async ([rel, e]) => {
    const dest = path.join(root, rel);
    if (!fileExists(dest)) await download(e.downloads.raw.url, dest);
    if (e.executable) fs.chmodSync(dest, 0o755);
    done++;
    if (done % 10 === 0 || done === files.length) {
      send({ phase: 'java', text: `Java ${version} (${done}/${files.length})`, got: done, total: files.length });
    }
  });

  if (!runtimeJavaExe(component)) throw new Error(`bin/java não veio no runtime ${component}`);
  log('info', `Java ${version} instalado em ${root}`);
  return runtimeJavaExe(component);
}

function versionJavaComponent(id, meta) {
  if (meta && meta.javaComponent) return meta.javaComponent;
  const v = readJson(path.join(P.versions, id, 'version.json'), {});
  return (v.javaVersion && v.javaVersion.component) || null;
}

function isJavaInstalled(id) {
  return !!id && fileExists(path.join(P.versions, id, 'installed.json'));
}

/* ---------------- Java ---------------- */

async function getManifest() {
  const file = path.join(P.cache, 'version_manifest.json');
  await download('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', file);
  return readJson(file, { versions: [], latest: {} });
}

function listVersions(limit = 30) {
  const m = readJson(path.join(P.cache, 'version_manifest.json'), { versions: [] });
  return (m.versions || []).filter((v) => v.type === 'release').slice(0, limit).map((v) => {
    const meta = readJson(path.join(P.versions, v.id, 'installed.json'), null);
    return {
      id: v.id, type: v.type,
      installed: !!meta,
      loader: meta ? (meta.loader || 'vanilla') : null,
      loaderVersion: meta ? (meta.loaderVersion || null) : null,
    };
  });
}

function rulesAllow(rules) {
  if (!rules) return true;
  let allow = false;
  for (const r of rules) {
    const osOk = !r.os || r.os.name === 'linux';
    const archOk = !r.arch || r.arch === 'x64';
    if (osOk && archOk) allow = r.action === 'allow';
  }
  return allow;
}

function nativeClassifier(lib) {
  const c = lib.downloads && lib.downloads.classifiers;
  if (!c) return null;
  return c['natives-linux-64'] || c['natives-linux'] || null;
}

function mavenPath(name) {
  const [group, artifact, version, classifier] = String(name).split(':');
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.jar`;
  return path.join(...group.split('.'), artifact, version, file);
}

// group:artifact:classifier (classifier vazio quando não houver) — usado para deduplicar
function mavenKey(name) {
  const [group, artifact, , classifier] = String(name).split(':');
  if (!group || !artifact) return null;
  return `${group}:${artifact}:${classifier || ''}`;
}

// Deriva group:artifact: do caminho relativo maven (compatibilidade com metadados antigos)
function mavenKeyFromPath(rel) {
  const parts = String(rel).split('/');
  if (parts.length < 4) return null;
  const artifact = parts[parts.length - 3];
  const group = parts.slice(0, parts.length - 3).join('.');
  return `${group}:${artifact}:`;
}

function cleanArgs(list, vars = {}) {
  if (!Array.isArray(list)) return [];
  const subst = (s) => {
    let out = String(s);
    for (const [k, v] of Object.entries(vars)) out = out.split('${' + k + '}').join(String(v));
    return out;
  };
  const out = [];
  for (const entry of list) {
    if (typeof entry === 'string') {
      const s = subst(entry);
      if (!s.includes('${')) out.push(s);
    } else if (entry && Array.isArray(entry.value) && rulesAllow(entry.rules)) {
      for (const v of entry.value) {
        if (typeof v !== 'string') continue;
        const s = subst(v);
        if (!s.includes('${')) out.push(s);
      }
    }
  }
  return out;
}

function systemJavaMajor() {
  try {
    const r = spawnSync('java', ['-version'], { encoding: 'utf8', timeout: 15000 });
    const text = `${r.stderr || ''}${r.stdout || ''}`;
    const m = text.match(/version "(\d+)(?:\.(\d+))?/);
    if (!m) return null;
    const first = Number(m[1]);
    return first === 1 ? Number(m[2]) : first;
  } catch { return null; }
}

async function installJava(id, opts = {}, send = () => {}) {
  if (typeof opts === 'function') { send = opts; opts = {}; }
  const loader = opts.loader || 'vanilla';
  const memory = opts.memory || '2G';
  if (!['vanilla', 'fabric', 'forge'].includes(loader)) {
    throw new Error(`Loader ${loader} não é suportado pelo motor próprio; jogue essa instância pelo Prism.`);
  }

  const manifest = await getManifest();
  const entry = (manifest.versions || []).find((v) => v.id === id);
  if (!entry) throw new Error(`Versão ${id} não encontrada no manifesto`);

  const vdir = path.join(P.versions, id);
  ensureDir(vdir);
  send({ phase: 'metadados', text: `Buscando ${id}...`, got: 0, total: 0 });
  log('info', `Instalando Java ${id} (loader: ${loader}, memória: ${memory})`);

  const vfile = path.join(vdir, 'version.json');
  await download(entry.url, vfile);
  const v = readJson(vfile, {});

  if (v.downloads && v.downloads.client && v.downloads.client.url) {
    send({ phase: 'client', text: 'Baixando client.jar', got: 0, total: v.downloads.client.size || 0 });
    await download(v.downloads.client.url, path.join(vdir, 'client.jar'), (got, total) => {
      send({ phase: 'client', text: 'Baixando client.jar', got, total });
    });
  }

  // bibliotecas + natives
  const libs = (v.libraries || []).filter((lib) => rulesAllow(lib.rules));
  const jobs = [];
  for (const lib of libs) {
    const art = lib.downloads && lib.downloads.artifact;
    if (art && art.url) jobs.push({ url: art.url, dest: path.join(P.libraries, art.path), size: art.size || 0 });
    const nat = nativeClassifier(lib);
    if (nat && nat.url) jobs.push({ url: nat.url, dest: path.join(P.libraries, nat.path), size: nat.size || 0, native: true });
  }
  let done = 0;
  send({ phase: 'bibliotecas', text: `Bibliotecas (0/${jobs.length})`, got: 0, total: jobs.length });
  await parallel(jobs, 8, async (job) => {
    if (!fileExists(job.dest)) await download(job.url, job.dest);
    done++;
    if (done % 5 === 0 || done === jobs.length) {
      send({ phase: 'bibliotecas', text: `Bibliotecas (${done}/${jobs.length})`, got: done, total: jobs.length });
    }
  });

  // extrai natives
  const nativeDir = path.join(vdir, 'natives');
  ensureDir(nativeDir);
  for (const job of jobs.filter((j) => j.native && fileExists(j.dest))) {
    try {
      execFileSync('unzip', ['-o', '-j', job.dest, '*.so', '-d', nativeDir], { stdio: 'ignore' });
    } catch { /* jar sem .so é normal */ }
  }

  // assets
  if (v.assetIndex && v.assetIndex.url) {
    const idxFile = path.join(P.assets, 'indexes', `${v.assetIndex.id}.json`);
    await download(v.assetIndex.url, idxFile);
    const idx = readJson(idxFile, {});
    const objects = Object.entries(idx.objects || {}).map(([name, obj]) => ({
      name, hash: obj.hash,
    }));
    let odone = 0;
    send({ phase: 'assets', text: `Assets (0/${objects.length})`, got: 0, total: objects.length });
    await parallel(objects, 10, async (obj) => {
      const dest = path.join(P.assets, 'objects', obj.hash.slice(0, 2), obj.hash);
      if (!fileExists(dest)) {
        await download(`https://resources.download.minecraft.net/${obj.hash.slice(0, 2)}/${obj.hash}`, dest);
      }
      odone++;
      if (odone % 25 === 0 || odone === objects.length) {
        send({ phase: 'assets', text: `Assets (${odone}/${objects.length})`, got: odone, total: objects.length });
      }
    });
  }

  const meta = {
    id, installedAt: new Date().toISOString(),
    mainClass: v.mainClass || 'net.minecraft.client.main.Main',
    assetIndex: v.assetIndex ? v.assetIndex.id : id,
    javaMajor: (v.javaVersion && v.javaVersion.majorVersion) || null,
    javaComponent: (v.javaVersion && v.javaVersion.component) || null,
    loader: 'vanilla', loaderVersion: null, memory,
    libraries: [], jvmArgs: [], gameArgs: [],
  };
  writeJson(path.join(vdir, 'installed.json'), meta);
  log('info', `${id} (vanilla) instalada`);

  if (loader !== 'vanilla') {
    try {
      const extra = loader === 'fabric'
        ? await installFabric(id, vdir, send)
        : await installForge(id, vdir, send);
      Object.assign(meta, extra, { installedAt: new Date().toISOString() });
      writeJson(path.join(vdir, 'installed.json'), meta);
    } catch (err) {
      log('error', `Falha ao instalar ${loader} em ${id}: ${err.message}`);
      send({ phase: 'erro', text: `${loader}: ${err.message}`, got: 0, total: 1 });
      throw err;
    }
  }

  // Java exigido pela versão (runtime oficial da Mojang)
  let javaNote = '';
  if (opts.javaRuntime !== false && meta.javaComponent) {
    try {
      await ensureJavaRuntime(meta.javaComponent, send);
    } catch (err) {
      javaNote = ` · Java runtime falhou: ${err.message}`;
      log('error', `Java runtime ${meta.javaComponent}: ${err.message}`);
    }
  }

  send({ phase: 'pronto', text: `${id}${loader !== 'vanilla' ? ` + ${loader}` : ''} instalada${javaNote}`, got: 1, total: 1 });
  return { id, loader, javaComponent: meta.javaComponent };
}

async function installFabric(id, vdir, send) {
  send({ phase: 'loader', text: `Consultando Fabric para ${id}...`, got: 0, total: 1 });
  const loaders = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${id}`);
  const entry = (loaders || []).find((l) => l.loader && l.loader.stable) || (loaders || [])[0];
  if (!entry) throw new Error(`Fabric não tem loader para ${id}`);
  const loaderVersion = entry.loader.version;
  const profile = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${id}/${loaderVersion}/profile/json`);
  log('info', `Fabric loader ${loaderVersion} para ${id}`);

  const rels = [];
  const libraries = profile.libraries || [];
  let done = 0;
  for (const lib of libraries) {
    if (!lib.url || !lib.name) continue;
    const rel = mavenPath(lib.name);
    const dest = path.join(P.libraries, rel);
    if (!fileExists(dest)) {
      const base = lib.url.endsWith('/') ? lib.url : `${lib.url}/`;
      await download(base + rel.split(path.sep).join('/'), dest);
    }
    rels.push({ name: lib.name, path: rel });
    done++;
    send({ phase: 'loader', text: `Fabric (${done}/${libraries.length})`, got: done, total: libraries.length });
  }
  writeJson(path.join(vdir, 'loader.json'), profile);
  return {
    loader: 'fabric',
    loaderVersion,
    mainClass: profile.mainClass || 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries: rels,
    jvmArgs: cleanArgs(profile.arguments && profile.arguments.jvm),
    gameArgs: cleanArgs(profile.arguments && profile.arguments.game),
  };
}

async function installForge(id, vdir, send) {
  const promos = (await fetchJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json')).promos || {};
  const forgeVer = promos[`${id}-recommended`] || promos[`${id}-latest`];
  if (!forgeVer) throw new Error(`Forge não tem versão para ${id}`);
  const full = `${id}-${forgeVer}`;
  const installer = path.join(P.cache, `forge-${full}-installer.jar`);
  if (!fileExists(installer)) {
    send({ phase: 'loader', text: `Baixando instalador do Forge ${forgeVer}...`, got: 0, total: 0 });
    await download(`https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/forge-${full}-installer.jar`, installer);
  }

  // O instalador oficial exige uma "instalação Minecraft" no destino.
  const mcDir = ensureDir(path.join(P.forge, full, 'minecraft'));
  const target = ensureDir(path.join(mcDir, 'versions', id));
  if (!fileExists(path.join(target, `${id}.json`))) fs.copyFileSync(path.join(vdir, 'version.json'), path.join(target, `${id}.json`));
  if (!fileExists(path.join(target, `${id}.jar`))) fs.copyFileSync(path.join(vdir, 'client.jar'), path.join(target, `${id}.jar`));
  if (!fileExists(path.join(mcDir, 'launcher_profiles.json'))) writeJson(path.join(mcDir, 'launcher_profiles.json'), { profiles: {}, version: 2 });

  send({ phase: 'loader', text: `Instalando Forge ${forgeVer} (pode demorar)...`, got: 0, total: 1 });
  log('info', `Forge ${full}: rodando instalador oficial`);
  const r = spawnSync('java', ['-jar', installer, '--installClient', mcDir], {
    encoding: 'utf8', timeout: 15 * 60 * 1000, maxBuffer: 20 * 1024 * 1024,
  });
  const tail = `${r.stdout || ''}\n${r.stderr || ''}`.trim().split('\n').slice(-12).join('\n');
  if (tail) log('info', tail);
  if (r.status !== 0) throw new Error(`Instalador do Forge falhou (código ${r.status}). Veja os logs.`);

  const forgeId = fs.readdirSync(path.join(mcDir, 'versions')).find((d) => d !== id);
  if (!forgeId) throw new Error('Forge não gerou a versão instalada');
  const profile = readJson(path.join(mcDir, 'versions', forgeId, `${forgeId}.json`), {});
  const libRoot = path.join(mcDir, 'libraries');
  const libs = [];
  for (const lib of profile.libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    const art = lib.downloads && lib.downloads.artifact;
    if (!art || !art.path) continue;
    const abs = path.join(libRoot, art.path);
    if (fileExists(abs)) libs.push({ name: lib.name, path: abs });
    else if (art.url) {
      const dest = path.join(P.libraries, art.path);
      if (!fileExists(dest)) await download(art.url, dest);
      libs.push({ name: lib.name, path: dest });
    }
  }
  writeJson(path.join(vdir, 'loader.json'), profile);
  log('info', `Forge ${forgeVer} instalado (${libs.length} bibliotecas)`);
  return {
    loader: 'forge',
    loaderVersion: forgeVer,
    mainClass: profile.mainClass || 'net.minecraftforge.bootstrap.ForgeBootstrap',
    libraries: libs,
    jvmArgs: cleanArgs(profile.arguments && profile.arguments.jvm, {
      library_directory: libRoot, classpath_separator: path.delimiter, version_name: forgeId,
    }),
    gameArgs: cleanArgs(profile.arguments && profile.arguments.game),
  };
}

function javaClasspath(id, meta) {
  const v = readJson(path.join(P.versions, id, 'version.json'), {});
  const loaderLibs = ((meta && meta.libraries) || []).map((lib) => (
    typeof lib === 'string' ? { name: null, path: lib } : lib
  ));
  const keyOf = (lib) => mavenKey(lib.name || '') || mavenKeyFromPath(lib.path);
  const overridden = new Set(loaderLibs.map(keyOf).filter(Boolean));
  const cp = [path.join(P.versions, id, 'client.jar')];
  for (const lib of v.libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    if (lib.name && overridden.has(mavenKey(lib.name))) continue;
    const art = lib.downloads && lib.downloads.artifact;
    if (art && art.path) cp.push(path.join(P.libraries, art.path));
    const nat = nativeClassifier(lib);
    if (nat && nat.path) cp.push(path.join(P.libraries, nat.path));
  }
  // loader por último: se ele repete uma coordenada, vence a última versão
  const byKey = new Map();
  for (const lib of loaderLibs) {
    byKey.set(keyOf(lib) || lib.path, lib.path);
  }
  for (const p of byKey.values()) cp.push(path.isAbsolute(p) ? p : path.join(P.libraries, p));
  return cp.filter((p) => fileExists(p)).join(path.delimiter);
}

async function launchJava(inst) {
  const id = inst.version || '26.3';
  const metaFile = path.join(P.versions, id, 'installed.json');
  if (!fileExists(metaFile)) {
    log('error', `Java ${id}: versão não instalada`);
    throw new Error(`A versão ${id} ainda não foi instalada. Use "Instalar versão".`);
  }
  const meta = readJson(metaFile, {});
  const memory = inst.memory || meta.memory || '2G';
  const gameDir = ensureDir(inst.gameDir || path.join(P.data, 'instances', inst.id, 'game'));
  const natives = path.join(P.versions, id, 'natives');
  const auth = await getLaunchAuth();
  const args = [
    `-Xmx${memory}`,
    ...(meta.jvmArgs || []),
    `-Djava.library.path=${natives}`,
    '-cp', javaClasspath(id, meta),
    meta.mainClass || 'net.minecraft.client.main.Main',
    '--username', auth ? auth.name : inst.player || 'Omega',
    '--version', id,
    '--gameDir', gameDir,
    '--assetsDir', P.assets,
    '--assetIndex', meta.assetIndex || id,
    '--uuid', auth ? auth.uuid : '3f36e1a0-4a2b-4f7c-9b1e-omega000001',
    '--accessToken', auth ? auth.accessToken : '0',
    '--userType', auth ? 'msa' : 'legacy',
    '--versionType', 'release',
    ...(meta.gameArgs || []),
  ];
  if (inst.server) args.push('--server', inst.server);

  const javaMajor = systemJavaMajor();
  const component = versionJavaComponent(id, meta);
  const runtimeJava = runtimeJavaExe(component);
  const javaExe = process.env.OMEGA_JAVA || runtimeJava || 'java';
  if (!runtimeJava && meta.javaMajor && javaMajor && javaMajor < meta.javaMajor) {
    log('warn', `Java ${id} pede Java ${meta.javaMajor}, mas o sistema tem Java ${javaMajor}. Reinstale com "Baixar o Java exigido" ou o jogo pode falhar.`);
  }

  if (auth) log('info', `Conta Microsoft: ${auth.name}`);
  log('info', `Iniciando Java ${id}${meta.loader && meta.loader !== 'vanilla' ? ` + ${meta.loader}` : ''} com ${memory} (${runtimeJava ? `Java embutido ${component}` : 'Java do sistema'})`);
  const child = spawn(javaExe, args, { cwd: gameDir, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  pipeToLog(child.stdout, 'game');
  pipeToLog(child.stderr, 'game-err');
  child.once('error', (err) => log('error', `java: ${err.message}`));
  child.on('exit', (code, signal) => {
    log(code ? 'error' : 'info', `Java terminou (código ${code}${signal ? `, sinal ${signal}` : ''})`);
  });
  child.unref();
  return { cmd: 'java', args: args.length };
}

async function launchJavaServer(address) {
  const store = readJson(P.store, { instances: [] });
  const inst = (store.instances || []).find((i) => i.edition === 'Java') || {
    id: 'omega-server', version: '26.3', player: 'Omega',
  };
  return launchJava({ ...inst, server: address });
}

module.exports = {
  runtimeJavaExe, ensureJavaRuntime, versionJavaComponent, isJavaInstalled, getManifest, listVersions,
  rulesAllow, nativeClassifier, mavenPath, mavenKey, mavenKeyFromPath, cleanArgs,
  systemJavaMajor, installJava, installFabric, installForge, javaClasspath,
  launchJava, launchJavaServer,
};
