/* ------------------------------------------------------------------
   Omega Launcher — runtime próprio.
   Não depende de mcpelauncher-ui-qt, Horizon, Prism nem do .deb.
   ------------------------------------------------------------------ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { EventEmitter } = require('events');

const events = new EventEmitter();

const HOME = os.homedir();
const DATA = path.join(HOME, '.local/share/omega-launcher');
const P = {
  data: DATA,
  store: path.join(DATA, 'instances.json'),
  cache: path.join(DATA, 'cache'),
  versions: path.join(DATA, 'versions'),
  libraries: path.join(DATA, 'libraries'),
  assets: path.join(DATA, 'assets'),
  bedrock: path.join(DATA, 'bedrock'),
  bedrockGame: path.join(DATA, 'bedrock', 'game'),
  bedrockData: path.join(DATA, 'bedrock', 'data'),
  bedrockCache: path.join(DATA, 'bedrock', 'cache'),
  apks: path.join(DATA, 'bedrock', 'apks'),
  logs: path.join(DATA, 'logs'),
  forge: path.join(DATA, 'forge'),
  runtimes: path.join(DATA, 'runtimes'),
};
const LOG_FILE = path.join(P.logs, 'launcher.log');

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function fileExists(f) {
  try { return fs.statSync(f).isFile(); } catch { return false; }
}

function dirExists(f) {
  try { return fs.statSync(f).isDirectory(); } catch { return false; }
}

/* ---------------- logs ---------------- */

function log(level, msg) {
  const line = `[${new Date().toISOString()}] [${String(level).toUpperCase()}] ${msg}`;
  try {
    ensureDir(P.logs);
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch { /* nunca deixa o log derrubar o launcher */ }
  events.emit('log', { level, msg: String(msg), line });
}

function getLogs(limit = 500) {
  try {
    const text = fs.readFileSync(LOG_FILE, 'utf8').replace(/\n$/, '');
    if (!text) return [];
    return text.split('\n').slice(-limit);
  } catch { return []; }
}

function clearLogs() {
  try { ensureDir(P.logs); fs.writeFileSync(LOG_FILE, ''); } catch { /* ignore */ }
}

function pipeToLog(stream, level) {
  if (!stream) return;
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) if (line.trim()) log(level, line);
  });
  stream.on('end', () => { if (buf.trim()) log(level, buf); });
}

function init() {
  for (const d of [P.data, P.cache, P.versions, P.libraries, P.assets, P.apks, P.logs, P.forge, P.runtimes,
    path.join(P.assets, 'indexes'), path.join(P.assets, 'objects'),
    P.bedrockGame, P.bedrockData, P.bedrockCache]) ensureDir(d);
  if (!fileExists(P.store)) writeJson(P.store, { instances: defaultInstances() });
}

function defaultInstances() {
  return [
    {
      id: 'omega-java', name: 'Overworld', subtitle: 'Minecraft Java · gerenciado pelo Omega',
      edition: 'Java', family: 'java', cover: 'overworld', badge: 'JAVA',
      version: '26.3', player: 'Omega',
    },
    {
      id: 'omega-bedrock', name: 'Bedrock Edition', subtitle: 'Minecraft Bedrock · runtime embutido',
      edition: 'Bedrock', family: 'bedrock', cover: 'bedrock', badge: 'BEDROCK',
      apk: null, imported: false,
    },
  ];
}

/* ---------------- download / http ---------------- */

function download(url, dest, onProgress, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 6) return reject(new Error('Muitos redirecionamentos'));
    ensureDir(path.dirname(dest));
    const req = https.get(url, { headers: { 'User-Agent': 'OmegaLauncher/0.2' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(res.headers.location, dest, onProgress, depth + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} em ${url}`));
      }
      const total = Number(res.headers['content-length'] || 0);
      const tmp = dest + '.part';
      const out = fs.createWriteStream(tmp);
      let got = 0;
      res.on('data', (chunk) => {
        got += chunk.length;
        if (onProgress) onProgress(got, total);
      });
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => { fs.renameSync(tmp, dest); resolve(dest); });
      });
      out.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}

function fetchJson(url, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 6) return reject(new Error('Muitos redirecionamentos'));
    const lib = url.startsWith('http:') ? http : https;
    const req = lib.get(url, {
      headers: { 'User-Agent': 'OmegaLauncher/0.2 (launcher Minecraft independente)' },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchJson(res.headers.location, depth + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} em ${url}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (err) { reject(new Error(`Resposta inválida de ${url}: ${err.message}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}

async function parallel(items, limit, fn) {
  const results = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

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

function launchJava(inst) {
  const id = inst.version || '26.3';
  const metaFile = path.join(P.versions, id, 'installed.json');
  if (!fileExists(metaFile)) {
    log('error', `Java ${id}: versão não instalada`);
    throw new Error(`A versão ${id} ainda não foi instalada. Use "Instalar versão".`);
  }
  const meta = readJson(metaFile, {});
  const memory = inst.memory || meta.memory || '2G';
  const gameDir = ensureDir(path.join(P.data, 'instances', inst.id, 'game'));
  const natives = path.join(P.versions, id, 'natives');
  const args = [
    `-Xmx${memory}`,
    ...(meta.jvmArgs || []),
    `-Djava.library.path=${natives}`,
    '-cp', javaClasspath(id, meta),
    meta.mainClass || 'net.minecraft.client.main.Main',
    '--username', inst.player || 'Omega',
    '--version', id,
    '--gameDir', gameDir,
    '--assetsDir', P.assets,
    '--assetIndex', meta.assetIndex || id,
    '--uuid', '3f36e1a0-4a2b-4f7c-9b1e-omega000001',
    '--accessToken', '0',
    '--userType', 'legacy',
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

function launchJavaServer(address) {
  const store = readJson(P.store, { instances: [] });
  const inst = (store.instances || []).find((i) => i.edition === 'Java') || {
    id: 'omega-server', version: '26.3', player: 'Omega',
  };
  return launchJava({ ...inst, server: address });
}

/* ---------------- Bedrock ---------------- */

function runtimeRoot() {
  const candidates = [
    process.env.MCPELAUNCHER_RUNTIME,
    process.resourcesPath ? path.join(process.resourcesPath, 'runtime') : null,
    path.join(__dirname, '..', 'assets', 'runtime'),
    path.join(HOME, '.local/opt/appimages/mcpelauncher/usr'),
  ].filter(Boolean);
  return candidates.find((d) => fileExists(path.join(d, 'mcpelauncher-client')) || fileExists(path.join(d, 'bin', 'mcpelauncher-client'))) || null;
}

function runtimePaths(root) {
  const atRoot = fileExists(path.join(root, 'mcpelauncher-client'));
  return {
    bin: atRoot ? path.join(root, 'mcpelauncher-client') : path.join(root, 'bin', 'mcpelauncher-client'),
    lib: dirExists(path.join(root, 'lib')) ? path.join(root, 'lib') : path.join(root, 'usr', 'lib'),
    root,
  };
}

function listApks() {
  return fs.readdirSync(P.apks).filter((f) => /\.apk$/i.test(f)).map((f) => ({
    name: f, path: path.join(P.apks, f), size: fs.statSync(path.join(P.apks, f)).size,
  }));
}

function importApk(src) {
  if (!src || !fileExists(src)) throw new Error('APK não encontrado');
  const dest = path.join(P.apks, path.basename(src));
  if (!fileExists(dest)) fs.copyFileSync(src, dest);
  log('info', `APK importado: ${dest}`);
  return dest;
}

function createGenericApk() {
  const name = 'Minecraft-generic.apk';
  const dest = path.join(P.apks, name);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-apk-'));
  try {
    fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AndroidManifest.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.mojang.minecraftpe" android:versionName="generic-test" android:versionCode="1">\n  <application android:label="Minecraft Generic (teste)" />\n</manifest>\n');
    fs.writeFileSync(path.join(tmp, 'classes.dex'), 'dex\n035\0omega-generic-apk-placeholder');
    fs.writeFileSync(path.join(tmp, 'assets', 'omega-generic.txt'), 'APK genérico criado pelo Omega Launcher apenas para testar o fluxo de importação.\nUm APK real do Minecraft Bedrock é necessário para jogar.\n');
    execFileSync('zip', ['-qr', dest, '.'], { cwd: tmp });
    log('warn', `APK genérico criado em ${dest} (só para teste do fluxo; não é o jogo).`);
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function listBedrockVersions(dataDir) {
  const vdir = path.join(dataDir, 'versions');
  if (!dirExists(vdir)) return [];
  const num = (s) => (String(s).match(/\d+/g) || []).map(Number);
  const cmp = (a, b) => {
    const x = num(a); const y = num(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (y[i] || 0) - (x[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  return fs.readdirSync(vdir)
    .filter((f) => dirExists(path.join(vdir, f)) && fileExists(path.join(vdir, f, 'AndroidManifest.xml')))
    .sort(cmp);
}

// Instalações do mcpelauncher já existentes na máquina (odd local e flatpak)
function externalBedrockDirs() {
  return [
    process.env.MCPE_DATA_DIR,
    path.join(HOME, '.local/share/mcpelauncher'),
    path.join(HOME, '.var/app/io.mrarm.mcpelauncher/data/mcpelauncher'),
  ].filter((d) => d && dirExists(d));
}

function resolveBedrockData(inst) {
  const candidates = [inst && inst.dataDir, P.bedrockData, ...externalBedrockDirs()].filter(Boolean);
  for (const dir of candidates) {
    const versions = listBedrockVersions(dir);
    if (versions.length) {
      const version = inst && inst.bedrockVersion && versions.includes(inst.bedrockVersion) ? inst.bedrockVersion : versions[0];
      return { dataDir: dir, version, gameDir: path.join(dir, 'versions', version) };
    }
  }
  return null;
}

function launchBedrock(inst) {
  const root = runtimeRoot();
  if (!root) {
    log('error', 'Runtime Bedrock não encontrado');
    throw new Error('Runtime Bedrock não está embutido neste build');
  }
  const { bin, lib } = runtimePaths(root);

  // 1) onde ficam as versões: Omega, instância, ou uma instalação mcpelauncher existente
  const ownData = P.bedrockData;
  let dataDir = null;
  let version = null;
  const resolved = resolveBedrockData(inst);
  if (resolved) ({ dataDir, version } = resolved);

  // 2) sem versão: extrai o APK importado com o extrator oficial
  if (!version) {
    const apk = inst.apk && fileExists(inst.apk) ? inst.apk : (listApks()[0] || {}).path;
    if (!apk) {
      log('error', 'Bedrock: nenhum APK importado');
      throw new Error('Importe um APK do Minecraft Bedrock primeiro');
    }
    dataDir = ownData;
    const name = path.basename(apk, path.extname(apk)).replace(/[^\w.\-]+/g, '_');
    const dest = path.join(dataDir, 'versions', name);
    const extractor = path.join(path.dirname(bin), 'mcpelauncher-extract');
    log('info', `Extraindo ${path.basename(apk)} para ${dest}`);
    const r = spawnSync(fileExists(extractor) ? extractor : bin, fileExists(extractor) ? [apk, dest] : ['--import-file-path', apk], {
      env: { ...process.env, APPDIR: root, LD_LIBRARY_PATH: [lib, process.env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':') },
      cwd: root, encoding: 'utf8', timeout: 10 * 60 * 1000,
    });
    if (r.stdout) r.stdout.split('\n').filter(Boolean).forEach((l) => log('game', l));
    if (r.stderr) r.stderr.split('\n').filter(Boolean).forEach((l) => log('game-err', l));
    const extracted = listBedrockVersions(dataDir);
    if (!extracted.length) throw new Error('Não foi possível extrair o APK (veja os logs)');
    version = inst.bedrockVersion && extracted.includes(inst.bedrockVersion) ? inst.bedrockVersion : extracted[0];
  }

  const gameDir = path.join(dataDir, 'versions', version);
  const cacheDir = ensureDir(path.join(dataDir, 'cache'));
  const env = { ...process.env };
  env.APPDIR = root;
  env.LD_LIBRARY_PATH = [lib, env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':');
  const args = ['--game-dir', gameDir, '--data-dir', dataDir, '--cache-dir', cacheDir];
  log('info', `Iniciando Bedrock ${version} (${dataDir})`);
  const child = spawn(bin, args, { env, cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  pipeToLog(child.stdout, 'game');
  pipeToLog(child.stderr, 'game-err');
  child.once('error', (err) => log('error', `bedrock: ${err.message}`));
  child.on('exit', (code, signal) => {
    log(code ? 'error' : 'info', `Bedrock terminou (código ${code}${signal ? `, sinal ${signal}` : ''})`);
  });
  child.unref();
  return { cmd: 'mcpelauncher-client', version, args: args.length };
}

/* ---------------- Modrinth: mods e modpacks ---------------- */

function instanceInfo(instanceId) {
  const store = readJson(P.store, { instances: [] });
  return (store.instances || []).find((i) => i.id === instanceId) || null;
}

function instanceGameDir(instanceId) {
  return ensureDir(path.join(P.data, 'instances', instanceId, 'game'));
}

function instanceLoader(inst) {
  if (!inst) return null;
  const meta = readJson(path.join(P.versions, inst.version || '26.3', 'installed.json'), {});
  return meta.loader || 'vanilla';
}

async function searchMods(opts = {}) {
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
    hits: (data.hits || []).map((h) => ({
      id: h.project_id, slug: h.slug, title: h.title, description: h.description,
      icon: h.icon_url, downloads: h.downloads, projectType: h.project_type,
      categories: h.categories || [],
    })),
    total: data.total_hits || 0,
    offset: data.offset || 0,
  };
}

async function modVersion(projectId, { loader, version } = {}) {
  const q = new URLSearchParams();
  if (loader && loader !== 'vanilla') q.set('loaders', JSON.stringify([loader]));
  if (version) q.set('game_versions', JSON.stringify([version]));
  const qs = q.toString();
  const versions = await fetchJson(`https://api.modrinth.com/v2/project/${projectId}/version${qs ? `?${qs}` : ''}`);
  return (versions || [])[0] || null;
}

async function installMod(instanceId, projectId) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');
  const loader = instanceLoader(inst);
  if (!loader || loader === 'vanilla') {
    throw new Error('A instância não tem loader. Instale a versão com Fabric ou Forge para usar mods.');
  }
  const version = await modVersion(projectId, { loader, version: inst.version });
  if (!version) throw new Error(`Nenhuma versão compatível (${loader} ${inst.version || ''})`);
  const file = (version.files || []).find((f) => f.primary) || (version.files || [])[0];
  if (!file || !file.url) throw new Error('Mod sem arquivo para baixar');
  const modsDir = ensureDir(path.join(instanceGameDir(instanceId), 'mods'));
  const dest = path.join(modsDir, file.filename);
  log('info', `Baixando mod ${file.filename} (${version.version_number})`);
  await download(file.url, dest);
  log('info', `Mod instalado: ${file.filename}`);
  return { file: file.filename, version: version.version_number, path: dest };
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

/* ---------------- propriedades e packs do Bedrock ---------------- */

function dirSize(dir) {
  if (!dirExists(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += dirSize(p);
      else if (entry.isFile()) total += fs.statSync(p).size;
    } catch { /* arquivo sumiu no meio: ignora */ }
  }
  return total;
}

function instanceDetails(instanceId) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');

  if (inst.edition === 'Bedrock') {
    const resolved = resolveBedrockData(inst);
    const apk = listApks()[0] || null;
    return {
      id: inst.id, name: inst.name, edition: 'Bedrock',
      version: resolved ? resolved.version : null,
      dataDir: resolved ? resolved.dataDir : null,
      gameDir: resolved ? resolved.gameDir : null,
      apk: apk ? { name: apk.name, size: apk.size } : null,
    };
  }

  const id = inst.version || '26.3';
  const meta = readJson(path.join(P.versions, id, 'installed.json'), {});
  const gameDir = path.join(P.data, 'instances', inst.id, 'game');
  const mods = listMods(instanceId);
  return {
    id: inst.id, name: inst.name, edition: inst.edition || 'Java',
    version: id,
    loader: meta.loader || 'vanilla',
    loaderVersion: meta.loaderVersion || null,
    javaMajor: meta.javaMajor || null,
    javaComponent: meta.javaComponent || null,
    mods: mods.length,
    sizeBytes: dirSize(gameDir) + dirSize(path.join(P.versions, id)),
    gameDir,
  };
}

function uploadBedrockFiles(instanceId, kind, files) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');
  const resolved = resolveBedrockData(inst);
  const dataDir = resolved ? resolved.dataDir : P.bedrockData;
  const mojang = path.join(dataDir, 'games', 'com.mojang');
  const roots = {
    resource: path.join(mojang, 'resource_packs'),
    addon: path.join(mojang, 'behavior_packs'),
  };

  const installed = [];
  for (const file of files || []) {
    if (!fileExists(file)) continue;
    const base = path.basename(file, path.extname(file)).replace(/[^\w.\- ]+/g, '_');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-pack-'));
    try {
      if (/\.(zip|mcpack|mcaddon)$/i.test(file)) execFileSync('unzip', ['-qo', file, '-d', tmp]);
      else fs.copyFileSync(file, path.join(tmp, path.basename(file)));

      for (const entry of fs.readdirSync(tmp)) {
        const src = path.join(tmp, entry);
        // classifica pelo manifest do pack (resources = resource pack, data = behavior/addon)
        let target = kind;
        const manifest = readJson(path.join(src, 'manifest.json'), null);
        if (manifest && Array.isArray(manifest.modules)) {
          const types = manifest.modules.map((m) => m.type).filter(Boolean);
          if (types.includes('resources')) target = 'resource';
          else if (types.includes('data')) target = 'addon';
        }
        const destRoot = ensureDir(roots[target] || roots.addon);
        const dest = path.join(destRoot, entry);
        fs.rmSync(dest, { recursive: true, force: true });
        fs.cpSync(src, dest, { recursive: true });
        installed.push(dest);
      }
      log('info', `Pacote Bedrock instalado: ${path.basename(file)} (${installed.length})`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return installed;
}

/* ---------------- biblioteca ---------------- */

function getLibrary() {
  init();
  const store = readJson(P.store, { instances: defaultInstances() });
  const bedrockVersions = [P.bedrockData, ...externalBedrockDirs()]
    .flatMap((d) => listBedrockVersions(d).map((v) => ({ dir: d, version: v })));
  const instances = (store.instances || []).map((i) => {
    const meta = i.edition === 'Java'
      ? readJson(path.join(P.versions, i.version || '26.3', 'installed.json'), null)
      : null;
    const loader = meta && meta.loader && meta.loader !== 'vanilla' ? ` · ${meta.loader}` : '';
    const bedVer = i.bedrockVersion && bedrockVersions.some((b) => b.version === i.bedrockVersion)
      ? i.bedrockVersion
      : (bedrockVersions[0] || {}).version;
    return {
      ...i,
      loader: meta ? (meta.loader || 'vanilla') : null,
      loaderVersion: meta ? (meta.loaderVersion || null) : null,
      bedrockVersion: bedVer || i.bedrockVersion || null,
      subtitle: i.edition === 'Java'
        ? `Java ${i.version || '26.3'}${loader} · motor próprio`
        : (bedVer ? `Bedrock ${bedVer} · runtime embutido` : 'Bedrock · importe um APK'),
      badge: i.edition === 'Java' ? 'JAVA' : 'BEDROCK',
      installed: i.edition !== 'Java' || !!meta,
    };
  });
  const apks = listApks();
  return {
    instances,
    worlds: [],
    servers: require('./servers.js'),
    apks,
    bedrockVersions,
    versions: listVersions(40),
    counts: { bedrock: instances.filter((i) => i.edition === 'Bedrock').length, java: instances.filter((i) => i.edition === 'Java').length, worlds: 0 },
  };
}

module.exports = {
  P, events, init, log, getLogs, clearLogs,
  getLibrary, getManifest, listVersions, installJava, launchJava, launchJavaServer,
  launchBedrock, listApks, importApk, createGenericApk, download,
  ensureJavaRuntime, runtimeJavaExe, listBedrockVersions, externalBedrockDirs,
  searchMods, installMod, installModpack, listMods,
  instanceDetails, uploadBedrockFiles,
};
